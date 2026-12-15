import { describe, it, expect } from 'vitest';
import { OpenAICompatibleModel, AnthropicModel, resolveModel } from '../src/discover/model.mjs';
import { metered } from '../src/discover/v2.mjs';

const hang = () => { const f = (u, init) => { f.seen.push(init.signal); return new Promise((_, rej) => init.signal.addEventListener('abort', () => rej(init.signal.reason))); }; f.seen = []; return f; };
const ok = { ok: true, status: 200, json: async () => ({ choices: [{ finish_reason: 'stop', message: { content: '{"a":1}' } }], usage: { prompt_tokens: 1, completion_tokens: 1 } }) };
const oa = (f, timeoutMs) => new OpenAICompatibleModel({ baseUrl: 'http://127.0.0.1:1/v1', name: 'm', fetch: f, timeoutMs });

describe('per-task timeouts (FR-705)', () => {
  // R: FR-705
  it('defaults: plan 300s, stack-challenge 180s, arch-draft 120s, everything else 90s', () => {
    for (const M of [oa(null), new AnthropicModel({ apiKey: 'k' })]) {
      expect(M.timeoutFor('plan')).toBe(300000);
      expect(M.timeoutFor('stack-challenge')).toBe(180000);
      expect(M.timeoutFor('arch-draft')).toBe(120000);
      for (const t of ['options', 'judgment-answer', 'evidence-answer', 'ambition', 'compare', 'x']) expect(M.timeoutFor(t), t).toBe(90000);
    }
  });

  // R: FR-705
  it('model.timeout_ms: a number is every task, an object is per task and keeps the defaults for the rest', () => {
    const num = resolveModel({ env: {}, config: { model: { provider: 'openai-compatible', base_url: 'http://127.0.0.1:1/v1', name: 'm', timeout_ms: 5000 } } }).model;
    expect(['plan', 'options'].map((t) => num.timeoutFor(t))).toEqual([5000, 5000]);
    const obj = resolveModel({ env: {}, config: { model: { provider: 'openai-compatible', base_url: 'http://127.0.0.1:1/v1', name: 'm', timeout_ms: { plan: 400000 } } } }).model;
    expect(['plan', 'options', 'stack-challenge'].map((t) => obj.timeoutFor(t))).toEqual([400000, 90000, 180000]);
    const anth = resolveModel({ env: { ANTHROPIC_API_KEY: 'k' }, config: { model: { timeout_ms: { compare: 777 } } } }).model;
    expect(anth.timeoutFor('compare')).toBe(777);
  });
});

describe('a timeout is retried once at 1.5x (FR-706)', () => {
  // R: FR-706
  it('a call that never resolves times out with a plain message', async () => {
    const f = hang();
    const e = await oa(f, 20).run('plan', {}).catch((x) => x);
    expect(e.timedOut).toBe(true);
    expect(e.message).toBe('model timed out after 0.02s (task plan)');
  });

  // R: FR-706
  it('metered retries once with 1.5x the timeout and the retry can succeed', async () => {
    let n = 0; const timeouts = [];
    const f = (u, init) => { n++; if (n === 1) return new Promise((_, rej) => init.signal.addEventListener('abort', () => rej(init.signal.reason))); return Promise.resolve(ok); };
    const model = oa(f, 40);
    const orig = model.run.bind(model);
    model.run = (task, input, opts) => { timeouts.push(opts?.timeoutMs ?? model.timeoutFor(task)); return orig(task, input, opts); };
    const m = await metered({}, model, 'options', {}, {});
    expect(m.result).toEqual({ a: 1 });
    expect(timeouts).toEqual([40, 60]);
    expect(m.state.usage.calls).toBe(2);
  });

  // R: FR-706
  it('a second timeout fails with "model timed out after Ns (task X)", after exactly two requests', async () => {
    const f = hang();
    const m = await metered({}, oa(f, 20), 'plan', {}, {});
    expect(f.seen.length).toBe(2);
    expect(m.err.message).toBe('model timed out after 0.03s (task plan)');
    expect(m.state.usage.calls).toBe(2);
  });

  // R: FR-706
  it('the retry stays under the cap: at max_model_calls the first timeout stands', async () => {
    const f = hang();
    const m = await metered({}, oa(f, 20), 'plan', {}, { maxCalls: 1 });
    expect(f.seen.length).toBe(1);
    expect(m.err.message).toMatch(/model timed out after/);
  });

  // R: FR-706
  it('seconds read plainly for the real defaults', async () => {
    const { TimeoutError } = await import('../src/discover/model.mjs');
    expect(new TimeoutError('plan', 300000).message).toBe('model timed out after 300s (task plan)');
    expect(new TimeoutError('plan', 450000).message).toBe('model timed out after 450s (task plan)');
  });
});
