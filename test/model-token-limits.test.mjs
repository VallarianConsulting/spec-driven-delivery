import { describe, it, expect } from 'vitest';
import { OpenAICompatibleModel, AnthropicModel, resolveModel } from '../src/discover/model.mjs';
import { startSpec, ensureOptions, metered, findQuestion } from '../src/discover/v2.mjs';

const idea = 'Add a refund button to the shop admin so staff can refund an order';
const good = { options: ['Full refunds', 'Line items', 'Webhook only'], recommended: 'B', reason: 'common' };
const okBody = (obj, usage = { prompt_tokens: 100, completion_tokens: 50 }) => ({ ok: true, status: 200, json: async () => ({ choices: [{ finish_reason: 'stop', message: { content: JSON.stringify(obj) } }], usage }) });
const cutBody = (content = '') => ({ ok: true, status: 200, json: async () => ({ choices: [{ finish_reason: 'length', message: { content } }], usage: { prompt_tokens: 100, completion_tokens: 800 } }) });
function fetchSeq(...replies) {
  const sent = [];
  const f = async (url, init) => { sent.push(JSON.parse(init.body)); return replies[Math.min(sent.length, replies.length) - 1]; };
  f.sent = sent;
  return f;
}
const oa = (f, extra = {}) => new OpenAICompatibleModel({ baseUrl: 'http://127.0.0.1:1/v1', name: 'm', fetch: f, ...extra });

describe('token limits per task (FR-701)', () => {
  // R: FR-701
  it('asks for the documented limit for each task', async () => {
    const want = { options: 3000, 'judgment-answer': 4000, 'evidence-answer': 3000, 'arch-draft': 16000, ambition: 3000, compare: 3000, plan: 32000, 'stack-challenge': 6000, other: 3000 };
    for (const [task, n] of Object.entries(want)) {
      const f = fetchSeq(okBody({ a: 1 }));
      await oa(f).run(task, {});
      expect(f.sent[0].max_tokens, task).toBe(n);
    }
  });

  // R: FR-701
  it('the anthropic model uses the same limits', async () => {
    const sent = [];
    const f = async (u, init) => { sent.push(JSON.parse(init.body)); return { ok: true, status: 200, json: async () => ({ stop_reason: 'end_turn', content: [{ text: '{"a":1}' }], usage: { input_tokens: 1, output_tokens: 1 } }) }; };
    await new AnthropicModel({ apiKey: 'k', fetch: f }).run('judgment-answer', {});
    expect(sent[0].max_tokens).toBe(4000);
  });

  // R: FR-701
  it('model.max_tokens in config overrides a task, and only that task', async () => {
    const f = fetchSeq(okBody({ a: 1 }));
    const { model } = resolveModel({ env: {}, config: { model: { provider: 'openai-compatible', base_url: 'http://127.0.0.1:1/v1', name: 'm', max_tokens: { options: 1234 } } }, fetch: f });
    await model.run('options', {});
    await model.run('plan', {});
    expect(f.sent.map((b) => b.max_tokens)).toEqual([1234, 32000]);
  });
});

describe('a reply cut off at the limit is retried once at double (FR-702)', () => {
  // R: FR-702
  it('retries after finish_reason length with double the limit, and the retry succeeds', async () => {
    const f = fetchSeq(cutBody(''), okBody(good));
    const r = await ensureOptions(startSpec({ idea }), oa(f), {}, 'goal');
    expect(f.sent.map((b) => b.max_tokens)).toEqual([3000, 6000]);
    expect(findQuestion(r.state, 'goal').options.map((o) => o.text)).toEqual(good.options);
    expect(r.state.optionsFailed).toBeUndefined();
    expect(r.state.usage.calls).toBe(2);
    expect(r.state.usage.usd).toBeGreaterThan(0);
  });

  // R: FR-702
  it('an anthropic stop_reason max_tokens is retried the same way', async () => {
    const sent = [];
    const replies = [{ stop_reason: 'max_tokens', content: [{ text: '{"a"' }], usage: { input_tokens: 1, output_tokens: 1 } }, { stop_reason: 'end_turn', content: [{ text: '{"a":1}' }], usage: { input_tokens: 1, output_tokens: 1 } }];
    const f = async (u, init) => { sent.push(JSON.parse(init.body)); return { ok: true, status: 200, json: async () => replies[sent.length - 1] }; };
    const m = await metered({ usage: null }, new AnthropicModel({ apiKey: 'k', fetch: f }), 'compare', {}, {});
    expect(sent.map((b) => b.max_tokens)).toEqual([3000, 6000]);
    expect(m.result).toEqual({ a: 1 });
    expect(m.state.usage.calls).toBe(2);
  });

  // R: FR-702
  it('a second cut-off fails with the plain message, not "no JSON object"', async () => {
    const f = fetchSeq(cutBody('{"options":["a"'), cutBody(''));
    const m = await metered({}, oa(f), 'judgment-answer', {}, {});
    expect(f.sent.length).toBe(2);
    expect(m.err.message).toMatch(/^reply cut off at the token limit \(task judgment-answer\)/);
    expect(m.state.usage.calls).toBe(2);
  });

  // R: FR-702
  it('the retry is counted under the same cap: at max_model_calls the cut-off stands without a second request', async () => {
    const f = fetchSeq(cutBody(''), okBody(good));
    const m = await metered({}, oa(f), 'options', {}, { maxCalls: 1 });
    expect(f.sent.length).toBe(1);
    expect(m.err.message).toMatch(/cut off at the token limit \(task options\)/);
  });

  // R: FR-702
  it('a normal reply is not retried, and a plain parse failure keeps its own message', async () => {
    const f = fetchSeq({ ok: true, status: 200, json: async () => ({ choices: [{ finish_reason: 'stop', message: { content: 'no json here' } }] }) });
    const m = await metered({}, oa(f), 'options', {}, {});
    expect(f.sent.length).toBe(1);
    expect(m.err.message).toMatch(/no JSON object/);
  });
});

describe('a cut-off is not a failed options reply (FR-703)', () => {
  // R: FR-703
  it('a double cut-off leaves optionsFailed unset so a later try can succeed', async () => {
    const f = fetchSeq(cutBody(''), cutBody(''));
    const r = await ensureOptions(startSpec({ idea }), oa(f), {}, 'goal');
    expect(r.state.optionsFailed).toBeUndefined();
    expect(r.events[0].message).toMatch(/cut off at the token limit \(task options\)/);
    const f2 = fetchSeq(okBody({ nonsense: true }));
    const bad = await ensureOptions(startSpec({ idea }), oa(f2), {}, 'goal');
    expect(bad.state.optionsFailed).toEqual({ goal: true });
  });
});
