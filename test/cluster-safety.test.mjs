// R: FR-751 (T-1902: Speckter is safe on the shared cluster)
import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import { createServer } from "node:http";
import { mkdtempSync, rmSync, writeFileSync, realpathSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { OpenAICompatibleModel, TimeoutError } from "../src/discover/model.mjs";
import { metered, budgetOf, startSpec } from "../src/discover/v2.mjs";
import { writeRequirementSentences } from "../src/discover/plain-model.mjs";
import { FifoLimiter, gate } from "../src/discover/model-gate.mjs";
import { main } from "../src/discover/spec-cli.mjs";
import { isOwnHost, costView } from "../src/dashboard/cost.mjs";

// T-1902: Speckter on the shared cluster. Budget by where the model runs, a real abort on timeout, one retry after the
// abort is confirmed, a 429 is "wait your turn", and one process never sends more than model.max_concurrent at once.
const OKBODY = { choices: [{ finish_reason: "stop", message: { content: "{\"a\":1}" } }], usage: { prompt_tokens: 1, completion_tokens: 1 } };
const ok = () => ({ ok: true, status: 200, headers: new Headers(), json: async () => OKBODY });
const busy = (retryAfter) => ({ ok: false, status: 429, headers: new Headers(retryAfter ? { "retry-after": String(retryAfter) } : {}), body: null, json: async () => ({}) });
const hang = () => { const f = (u, init) => { f.seen.push(init.signal); return new Promise((_, rej) => init.signal.addEventListener("abort", () => rej(init.signal.reason))); }; f.seen = []; return f; };
const oa = (f, timeoutMs = null, extra = {}) => new OpenAICompatibleModel({ baseUrl: "http://127.0.0.1:1/v1", name: "m", fetch: f, timeoutMs, ...extra });
const MODEL = (base_url) => ({ model: { provider: "openai-compatible", base_url, name: "m" } });

let saved;
beforeEach(() => { saved = { sleep: gate.sleep, random: gate.random, jitterMs: gate.jitterMs }; gate.random = () => 0.5; });
afterEach(() => { Object.assign(gate, saved); vi.useRealTimers(); });

describe("call 1: the call budget follows where the model runs", () => {
  it("a self-hosted base_url (own host name, private address, .local) gets 150", () => {
    for (const u of ["http://mithra:4000/v1", "http://192.168.1.20:8000/v1", "http://gb10.local/v1", "http://localhost:8000/v1"]) expect(budgetOf(MODEL(u)).maxCalls, u).toBe(150);
  });
  it("a paid API base_url or the anthropic provider gets 200 (unchanged)", () => {
    expect(budgetOf(MODEL("https://openrouter.ai/api/v1")).maxCalls).toBe(200);
    expect(budgetOf({ model: { provider: "anthropic" } }).maxCalls).toBe(200);
    expect(budgetOf({}).maxCalls).toBe(200);
  });
  it("an explicit max_model_calls wins over both", () => {
    expect(budgetOf({ ...MODEL("http://mithra:4000/v1"), max_model_calls: 7 }).maxCalls).toBe(7);
    expect(budgetOf({ ...MODEL("https://openrouter.ai/api/v1"), max_model_calls: 500 }).maxCalls).toBe(500);
  });
  it("SPEC_BASE_URL (the environment) decides where the model runs, as it does for the connection", () => {
    expect(budgetOf(MODEL("https://openrouter.ai/api/v1"), { SPEC_BASE_URL: "http://mithra:4000/v1" }).maxCalls).toBe(150);
  });
  describe("spec config check", () => {
    let root; beforeEach(() => { root = realpathSync(mkdtempSync(join(tmpdir(), "cs-"))); }); afterEach(() => rmSync(root, { recursive: true, force: true }));
    const check = async (cfg) => { writeFileSync(join(root, "spec.config.json"), JSON.stringify(cfg)); const l = []; await main(["--root", root, "config", "check"], { cwd: root, env: {}, out: (s) => l.push(String(s)), err: (s) => l.push(String(s)) }); return l.join("\n").split("\n").find((x) => x.startsWith("max_model_calls ")); };
    it("shows the effective value and why", async () => {
      expect(await check(MODEL("http://mithra:4000/v1"))).toMatch(/150\s+\[default for a self-hosted model \(mithra\)\]/);
      expect(await check(MODEL("https://openrouter.ai/api/v1"))).toMatch(/200\s+\[default for a paid API \(openrouter\.ai\)\]/);
      expect(await check({ ...MODEL("http://mithra:4000/v1"), max_model_calls: 9 })).toMatch(/9\s+\[file\]/);
    });
  });
});

describe("call 2: timeouts, a real abort, one retry", () => {
  it("arch-draft waits 240 s before it aborts (fake timers)", async () => {
    vi.useFakeTimers();
    const f = hang(); const model = oa(f);
    expect(model.timeoutFor("arch-draft")).toBe(240000);
    let out = null; const p = model.run("arch-draft", {}).catch((e) => { out = e; });
    await vi.advanceTimersByTimeAsync(239999);
    expect(out).toBeNull(); expect(f.seen[0].aborted).toBe(false);
    await vi.advanceTimersByTimeAsync(1);
    await p;
    expect(f.seen[0].aborted).toBe(true);
    expect(out.timedOut).toBe(true);
    expect(out.message).toBe("model timed out after 240s (task arch-draft)");
  });

  describe("against a real HTTP server that never answers", () => {
    let server, port, log;
    beforeEach(async () => {
      log = { reqs: 0, closed: 0 };
      server = createServer((req) => { log.reqs++; req.on("close", () => { log.closed++; }); req.resume(); });
      await new Promise((r) => server.listen(0, "127.0.0.1", r)); port = server.address().port;
    });
    afterEach(async () => { server.closeAllConnections?.(); await new Promise((r) => server.close(r)); });
    const real = (ms) => new OpenAICompatibleModel({ baseUrl: `http://127.0.0.1:${port}/v1`, name: "m", timeoutMs: ms });

    it("on abort the upstream request is cancelled: the server sees the connection close", async () => {
      const m = await metered({}, real(300), "plan", {}, {});
      expect(m.err.timedOut).toBe(true);
      expect(m.err.message).toBe("model timed out after 0.3s (task plan)");
      await vi.waitFor(() => expect(log.closed).toBe(1));
    });
    it("a timeout is never retried (the gate may hold the request): one request, one counted call, none after it closed", async () => {
      const m = await metered({}, real(200), "plan", {}, {});
      await vi.waitFor(() => expect(log.closed).toBe(1));
      await new Promise((r) => setTimeout(r, 1800));
      expect(log.reqs).toBe(1);
      expect(m.state.usage.calls).toBe(1);
    });
  });

  it("a content retry never gets a timeout retry of its own (retry:false): one request", async () => {
    const f = hang();
    const m = await metered({}, oa(f, 30), "plan", {}, {}, { retry: false });
    expect(m.err.timedOut).toBe(true);
    expect(f.seen.length).toBe(1);
  });

  it("a content retry that follows a timed-out call is not made (requirement-sentence): one request in all", async () => {
    let runs = 0; const model = { lastUsage: null, run: async (task) => { runs++; throw new TimeoutError(task, 10); } };
    const st = { ...startSpec({ idea: "A rota tool for plumbers" }) }; st.answers = { ...st.answers, behavior: "The dispatcher publishes the weekly rota and every plumber confirms by text." };
    await writeRequirementSentences(st, model, {});
    expect(runs).toBe(1);
  });
});

describe("a queued call is waiting at the gate, not failing", () => {
  it("time queued counts toward the one timeout; when it fires the request is cancelled, with a plain message and no retry", async () => {
    vi.useFakeTimers();
    const f = hang(); const model = oa(f, 240000);
    const p = metered({}, model, "arch-draft", {}, {});
    await vi.advanceTimersByTimeAsync(239000);
    expect(f.seen.length).toBe(1); expect(f.seen[0].aborted).toBe(false);
    await vi.advanceTimersByTimeAsync(1500);
    const m = await p;
    expect(f.seen[0].aborted).toBe(true);
    await vi.advanceTimersByTimeAsync(600000);
    expect(f.seen.length).toBe(1);
    expect(m.err.message).toBe("model timed out after 240s (task arch-draft)");
  });
});

describe("an endpoint that is down is said so, and no other address is tried", () => {
  it("a closed port: the message names the host, and exactly one connection was attempted", async () => {
    const probe = createServer(); await new Promise((r) => probe.listen(0, "127.0.0.1", r)); const port = probe.address().port; await new Promise((r) => probe.close(r));
    const seen = []; const realFetch = globalThis.fetch;
    const model = new OpenAICompatibleModel({ baseUrl: `http://127.0.0.1:${port}/v1`, name: "m", timeoutMs: 5000, fetch: (u, i) => { seen.push(String(u)); return realFetch(u, i); } });
    const m = await metered({}, model, "options", {}, {});
    expect(m.err.endpointDown).toBe(true);
    expect(m.err.message).toMatch(new RegExp(`^the model endpoint 127\\.0\\.0\\.1:${port} is down \\(ECONNREFUSED\\)`));
    expect(seen).toEqual([`http://127.0.0.1:${port}/v1/chat/completions`]);
  });
  it("a name that does not resolve is the same plain message", async () => {
    const model = new OpenAICompatibleModel({ baseUrl: "http://no-such-host.invalid/v1", name: "m", timeoutMs: 5000 });
    const e = await model.run("options", {}).catch((x) => x);
    expect(e.endpointDown).toBe(true);
    expect(e.message).toMatch(/^the model endpoint no-such-host\.invalid is down/);
  });
});

describe("Tailscale addresses are our own hosts", () => {
  it("100.64.0.0/10 and *.ts.net are self-hosted; 100.128.x and 100.63.x are not", () => {
    for (const h of ["100.81.218.69", "100.64.0.1", "100.127.255.255", "foo.tail9667d2.ts.net"]) expect(isOwnHost(h), h).toBe(true);
    for (const h of ["100.128.0.1", "100.63.255.255", "100.200.1.1", "ts.net.evil.com"]) expect(isOwnHost(h), h).toBe(false);
  });
  it("a base_url of http://100.81.218.69:4120/v1 gives the 150 budget and a $0 self-hosted cost", () => {
    const cfg = MODEL("http://100.81.218.69:4120/v1");
    expect(budgetOf(cfg).maxCalls).toBe(150);
    const c = costView(cfg, { calls: 3, inTok: 100, outTok: 50 });
    expect(c.kind).toBe("self-hosted");
    expect(c.usd).toBe(0);
  });
});

describe("call 3: a 429 is wait your turn", () => {
  it("is retried after the backoff, spends no budget, and the result succeeds", async () => {
    vi.useFakeTimers();
    let n = 0; const f = vi.fn(async () => (++n <= 2 ? busy() : ok()));
    const p = metered({}, oa(f), "options", {}, {});
    await vi.advanceTimersByTimeAsync(120000);
    const m = await p;
    expect(m.result).toEqual({ a: 1 });
    expect(f).toHaveBeenCalledTimes(3);
    expect(m.state.usage.calls).toBe(1);
  });
  it("honours Retry-After (seconds)", async () => {
    vi.useFakeTimers();
    let n = 0; const f = vi.fn(async () => (++n === 1 ? busy(30) : ok()));
    const p = metered({}, oa(f), "options", {}, {});
    await vi.advanceTimersByTimeAsync(29000);
    expect(f).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(3000);
    expect((await p).result).toEqual({ a: 1 });
    expect(f).toHaveBeenCalledTimes(2);
  });
  it("a storm gives up after about 10 minutes with a plain message", async () => {
    vi.useFakeTimers();
    const f = vi.fn(async () => busy());
    const p = metered({}, oa(f), "options", {}, {});
    await vi.advanceTimersByTimeAsync(11 * 60 * 1000);
    const m = await p;
    expect(m.err.message).toBe("the model server kept answering \"too many requests\" (HTTP 429) for 10 minutes: it is busy with other work. Try again later.");
    expect(m.state.usage.calls).toBe(1);
    expect(f.mock.calls.length).toBeGreaterThan(3);
    const before = f.mock.calls.length; await vi.advanceTimersByTimeAsync(5 * 60 * 1000);
    expect(f.mock.calls.length).toBe(before);
  });
});

describe("call 3: one process, model.max_concurrent, FIFO", () => {
  it("FifoLimiter never runs more than 2, and starts in arrival order", async () => {
    const lim = new FifoLimiter(2); const started = []; let running = 0; let peak = 0; const gates = [];
    const job = (i) => lim.run(async () => { started.push(i); running++; peak = Math.max(peak, running); await new Promise((r) => gates.push(r)); running--; });
    const all = [1, 2, 3, 4, 5].map(job);
    await Promise.resolve(); await Promise.resolve();
    expect(started).toEqual([1, 2]);
    gates.shift()(); await new Promise((r) => setImmediate(r));
    expect(started).toEqual([1, 2, 3]);
    while (gates.length || running) { gates.shift()?.(); await new Promise((r) => setImmediate(r)); }
    await Promise.all(all);
    expect(started).toEqual([1, 2, 3, 4, 5]);
    expect(peak).toBe(2);
  });
  it("a failing job frees its slot", async () => {
    const lim = new FifoLimiter(1);
    await lim.run(async () => { throw new Error("x"); }).catch(() => {});
    expect(await lim.run(async () => "next")).toBe("next");
  });
  it("the models share the process limiter: 6 concurrent runs, at most 2 in flight, FIFO", async () => {
    let flight = 0; let peak = 0; const order = []; const rel = [];
    const f = (u, init) => { const id = JSON.parse(init.body).messages[1].content; order.push(id); flight++; peak = Math.max(peak, flight); return new Promise((r) => rel.push(() => { flight--; r(ok()); })); };
    const model = oa(f);
    const runs = [1, 2, 3, 4, 5, 6].map((i) => model.run("options", i));
    for (let k = 0; k < 20 && order.length < 6; k++) { await new Promise((r) => setImmediate(r)); while (rel.length) rel.shift()(); }
    await Promise.all(runs);
    expect(peak).toBe(2);
    expect(order).toEqual(["1", "2", "3", "4", "5", "6"]);
  });
});
