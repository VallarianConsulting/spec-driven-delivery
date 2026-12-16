// FR-705/FR-706 — a model call longer than undici's 300 s defaults must work.
//
// The bug (Kira-prime, 2026-12-16, recording sdd-e2e4-cluster-plan.txt): a
// `spec plan` on the cluster with model.timeout_ms 900000 died at exactly
// 5m0.8s with "fetch failed". Node's fetch (undici) carries a 300 s
// headersTimeout/bodyTimeout that the AbortSignal in model.mjs cannot lift:
// a non-streaming model call sends no bytes until the whole reply is ready,
// so undici's headersTimeout cut the call at 5 minutes no matter what
// timeout_ms said.
//
// Red first: a local server delays its headers (or stalls mid-body) past a
// TINY injected dispatcher limit. Before the fix the limit does not exist —
// undici's 300 s default applies and the call SUCCEEDS, so the expectation
// "it timed out" fails. After the fix the injected limit fires and the call
// fails as a plain retryable TimeoutError (FR-706). The limits are injectable
// so this runs in about a second, not 300.
//
// Timing note (measured, undici 7.30.5 on Node 24): the parser enforces the
// headers timeout on a ~500 ms grid with a ~1000 ms floor, so the server
// delays here are 1500 ms — long enough that the injected 100 ms limit fires
// (~1000 ms) strictly before the server answers, and short enough that the
// whole file runs in a couple of seconds.
import { createServer } from 'node:http';
import { afterEach, describe, expect, it } from 'vitest';
import { AnthropicModel, OpenAICompatibleModel } from '../src/discover/model.mjs';

let server = null;
afterEach(async () => {
  if (server) await new Promise((r) => server.close(r));
  server = null;
});

// A local model server. headerDelayMs delays the response headers; the
// chunkedBody shape sends the headers and the FIRST body byte immediately,
// then stalls mid-body (undici's bodyTimeout covers the gap between body
// chunks — the model's res.json() reads through it). The reply is a minimal
// valid answer for the provider, so a call that is NOT cut short succeeds.
async function startServer({ headerDelayMs = 0, chunkedBody = false, delayMs = 0, provider = 'openai' } = {}) {
  const srv = createServer(async (req, res) => {
    for await (const chunk of req) void chunk;
    const reply = provider === 'anthropic'
      ? { content: [{ type: 'text', text: '{"ok":true}' }], stop_reason: 'end_turn', usage: { input_tokens: 1, output_tokens: 1 } }
      : { choices: [{ message: { content: '{"ok":true}' } }], usage: { prompt_tokens: 1, completion_tokens: 1 } };
    if (headerDelayMs) await new Promise((r) => setTimeout(r, headerDelayMs));
    res.writeHead(200, { 'content-type': 'application/json' });
    if (chunkedBody) {
      res.write(JSON.stringify(reply).slice(0, 4)); // first body bytes now
      await new Promise((r) => setTimeout(r, delayMs)); // stall mid-body
      res.end(JSON.stringify(reply).slice(4));
    } else {
      if (delayMs) await new Promise((r) => setTimeout(r, delayMs));
      res.end(JSON.stringify(reply));
    }
  });
  await new Promise((r) => srv.listen(0, '127.0.0.1', r));
  server = srv;
  return `http://127.0.0.1:${srv.address().port}`;
}

// The Anthropic provider hardcodes its URL, so the test rewrites the URL to
// the local server and delegates to the REAL fetch — the dispatcher option
// (and everything else) passes through untouched. No mock: real undici, real
// timeouts, a real socket.
const localFetch = (baseUrl) => (url, opts) =>
  globalThis.fetch(String(url).replace('https://api.anthropic.com', baseUrl), opts);

const timedOut = (p) => p.then(
  () => ({ timedOut: false }),
  (e) => ({ timedOut: true, timedOutFlag: e.timedOut === true, message: String(e.message) }),
);

describe('model dispatcher timeouts (FR-705, FR-706)', () => {
  it('anthropic: an injected headersTimeout past the server header delay fails the call as a timeout', async () => {
    const url = await startServer({ headerDelayMs: 1500, provider: 'anthropic' });
    const model = new AnthropicModel({
      apiKey: 'k',
      fetch: localFetch(url),
      timeoutMs: 900000, // the cluster value: 15 minutes
      limits: { headersTimeout: 100, bodyTimeout: 100 },
    });
    const r = await timedOut(model.run('plan', {}));
    expect(r.timedOut, 'the call must fail — undici 300 s default ignored the injected limit').toBe(true);
    expect(r.timedOutFlag).toBe(true); // FR-706: one plain, retryable failure
    expect(r.message).toMatch(/model timed out/);
  });

  it('openai-compatible: the same injected headersTimeout fails the call as a timeout', async () => {
    const url = await startServer({ headerDelayMs: 1500 });
    const model = new OpenAICompatibleModel({
      baseUrl: url,
      name: 'test-model',
      timeoutMs: 900000,
      limits: { headersTimeout: 100, bodyTimeout: 100 },
    });
    const r = await timedOut(model.run('plan', {}));
    expect(r.timedOut, 'the call must fail — undici 300 s default ignored the injected limit').toBe(true);
    expect(r.timedOutFlag).toBe(true);
  });

  it('openai-compatible: an injected bodyTimeout trips on a stalled body', async () => {
    const url = await startServer({ chunkedBody: true, delayMs: 1500 });
    const model = new OpenAICompatibleModel({
      baseUrl: url,
      name: 'test-model',
      timeoutMs: 900000,
      limits: { headersTimeout: 5000, bodyTimeout: 100 },
    });
    const r = await timedOut(model.run('plan', {}));
    expect(r.timedOut, 'the stalled body must trip the injected bodyTimeout').toBe(true);
    expect(r.timedOutFlag).toBe(true);
  });

  // Guards: the fix must not break the two paths that already worked.
  it('guard: a slow-but-under-timeout call still succeeds with a long timeoutMs', async () => {
    const url = await startServer({ headerDelayMs: 150 });
    const model = new OpenAICompatibleModel({ baseUrl: url, name: 'test-model', timeoutMs: 900000 });
    const r = await timedOut(model.run('plan', {}));
    expect(r.timedOut).toBe(false);
  });

  it('guard: a call past its own timeoutMs still fails as a timeout (the AbortSignal stays exact)', async () => {
    const url = await startServer({ headerDelayMs: 400 });
    const model = new OpenAICompatibleModel({ baseUrl: url, name: 'test-model', timeoutMs: 150 });
    const r = await timedOut(model.run('plan', {}));
    expect(r.timedOut).toBe(true);
    expect(r.timedOutFlag).toBe(true);
  });
});