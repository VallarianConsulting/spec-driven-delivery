// R: FR-751 (T-1902: the max_cost_usd guard does not price a self-hosted model as if it were paid)
import { describe, it, expect, beforeEach, afterEach } from "vitest";
import { mkdtempSync, rmSync, writeFileSync, realpathSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { metered, budgetOf, BudgetError, renderV2, startSpec } from "../src/discover/v2.mjs";
import { RoleRouter } from "../src/config/roles.mjs";
import { main } from "../src/discover/spec-cli.mjs";

// A fake model that reports a fixed token use per call. 400k in + 40k out is $1.80 at the old $3/$15 price: two calls pass $2.
const sub = (inT = 400000, outT = 40000) => ({ lastUsage: null, async run() { this.lastUsage = { input_tokens: inT, output_tokens: outT }; return { ok: 1 }; } });
const MODEL = (base_url) => ({ model: { provider: "openai-compatible", base_url, name: "m" } });
const run = async (cfg, model, n, task = "options") => {
  let st = { usage: null }; const b = budgetOf(cfg);
  try { for (let i = 0; i < n; i++) st = (await metered(st, model, task, {}, b)).state; } catch (e) { return { st, err: e }; }
  return { st, err: null };
};

describe("a self-hosted model is not priced as paid", () => {
  for (const url of ["http://100.81.218.69:4120/v1", "http://127.0.0.1:4000/v1"]) {
    it(`${url}: runs past the old $2 point; only the call cap (150) stops it`, async () => {
      const cfg = { ...MODEL(url), max_cost_usd: 2 };
      expect(budgetOf(cfg).pricing).toMatchObject({ in: 0, out: 0 });
      // run through a fresh state: the cap error comes from the call that would be number 151
      let st = { usage: null }; const b = budgetOf(cfg); let err = null;
      try { for (let i = 0; i < 400; i++) st = (await metered(st, sub(), "options", {}, b)).state; } catch (e) { err = e; }
      expect(err).toBeInstanceOf(BudgetError);
      expect(err.message).toMatch(/max_model_calls \(150\)/);
      expect(err.message).not.toMatch(/max_cost_usd/);
      expect(st.usage.calls).toBe(150);
      expect(st.usage.usd).toBe(0);
    });
  }
  it("an explicit price in the settings still wins on a self-hosted model", async () => {
    const cfg = { model: { ...MODEL("http://127.0.0.1:4000/v1").model, price_in_per_mtok: 3, price_out_per_mtok: 15 }, max_cost_usd: 2 };
    const r = await run(cfg, sub(), 5);
    expect(r.err).toBeInstanceOf(BudgetError);
    expect(r.err.message).toMatch(/max_cost_usd \(2\)/);
  });
});

describe("a paid model is stopped by max_cost_usd exactly as before", () => {
  it("api.openai.com: the 2nd call would pass $2", async () => {
    const cfg = { ...MODEL("https://api.openai.com/v1"), max_cost_usd: 2 };
    expect(budgetOf(cfg).pricing).toEqual({ in: 3, out: 15 });
    const r = await run(cfg, sub(), 5);
    expect(r.err).toBeInstanceOf(BudgetError);
    expect(r.err.message).toMatch(/it would pass max_cost_usd \(2\); spent about \$1\.8000/);
    expect(r.st.usage.calls).toBe(1);
  });
  it("a config with no model at all keeps the old $3/$15", () => {
    expect(budgetOf({}).pricing).toEqual({ in: 3, out: 15 });
  });
});

describe("mixed roles: each role is judged by its own base_url", () => {
  const cfg = { max_cost_usd: 2, roles: { interviewer: { provider: "openai-compatible", base_url: "http://100.81.218.69:4120/v1", name: "i" }, writer: { provider: "openai-compatible", base_url: "https://api.openai.com/v1", name: "w" }, reviewer: { provider: "openai-compatible", base_url: "http://127.0.0.1:4000/v1", name: "r" } } };
  it("prices the interviewer at 0 and the writer at the paid price", () => {
    const rp = budgetOf(cfg).rolePricing;
    expect(rp.interviewer).toMatchObject({ in: 0, out: 0 });
    expect(rp.reviewer).toMatchObject({ in: 0, out: 0 });
    expect(rp.writer).toMatchObject({ in: 3, out: 15 });
  });
  it("only the writer's tokens count toward the cost", async () => {
    const r = new RoleRouter({ models: { interviewer: sub(), writer: sub(100000, 0), reviewer: sub() } });
    const b = budgetOf(cfg); let st = { usage: null };
    for (let i = 0; i < 20; i++) st = (await metered(st, r, "options", {}, b)).state; // interviewer: 20 big calls, $0
    expect(st.usage.usd).toBe(0);
    st = (await metered(st, r, "plan", {}, b)).state; // writer: 100k in at $3 = $0.30
    expect(st.usage.usd).toBeCloseTo(0.3, 6);
    st = (await metered(st, r, "review", {}, b)).state; // reviewer (self-hosted): still $0.30
    expect(st.usage.usd).toBeCloseTo(0.3, 6);
    expect(st.usage.byRole.interviewer.calls).toBe(20);
  });
  it("the paid writer is still stopped by max_cost_usd", async () => {
    const r = new RoleRouter({ models: { interviewer: sub(), writer: sub(), reviewer: sub() } });
    const b = budgetOf(cfg); const st = (await metered({ usage: null }, r, "plan", {}, b)).state;
    await expect(metered(st, r, "plan", {}, b)).rejects.toThrow(/max_cost_usd/);
  });
});

describe("the run report says why the spend is $0", () => {
  it("notes the self-hosted price in the Model use line", async () => {
    const cfg = MODEL("http://100.81.218.69:4120/v1");
    const st = (await metered({ usage: null }, sub(), "options", {}, budgetOf(cfg))).state;
    const md = renderV2({ ...startSpec({ idea: "a booking app" }), usage: st.usage });
    expect(md).toMatch(/about \$0\.0000 .*self-hosted \(100\.81\.218\.69\)/);
  });
});

describe("spec config check shows the price source", () => {
  let root; beforeEach(() => { root = realpathSync(mkdtempSync(join(tmpdir(), "cg-"))); }); afterEach(() => rmSync(root, { recursive: true, force: true }));
  const check = async (cfg) => { writeFileSync(join(root, "spec.config.json"), JSON.stringify(cfg)); const l = []; await main(["--root", root, "config", "check"], { cwd: root, env: {}, out: (s) => l.push(String(s)), err: (s) => l.push(String(s)) }); return l.join("\n").split("\n"); };
  const row = (lines, p) => lines.find((x) => x.startsWith(`${p} `));
  it("price 0 [self-hosted (host)] for a self-hosted model, the default for a paid one, [file] when set", async () => {
    let l = await check(MODEL("http://100.81.218.69:4120/v1"));
    expect(row(l, "price_in_per_mtok")).toMatch(/\s0\s+\[self-hosted \(100\.81\.218\.69\)\]/);
    expect(row(l, "price_out_per_mtok")).toMatch(/\s0\s+\[self-hosted \(100\.81\.218\.69\)\]/);
    l = await check(MODEL("https://api.openai.com/v1"));
    expect(row(l, "price_in_per_mtok")).toMatch(/\s3\s+\[default\]/);
    l = await check({ ...MODEL("http://127.0.0.1:1/v1"), price_in_per_mtok: 2 });
    expect(row(l, "price_in_per_mtok")).toMatch(/\s2\s+\[file\]/);
  });
});
