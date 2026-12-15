import { describe, it, expect } from 'vitest';
import { OpenAICompatibleModel, AnthropicModel, resolveModel } from '../src/discover/model.mjs';
import { metered } from '../src/discover/v2.mjs';

const okBody = { ok: true, status: 200, json: async () => ({ choices: [{ finish_reason: 'stop', message: { content: '{"a":1}' } }], usage: { prompt_tokens: 1, completion_tokens: 1 } }) };
const fetchOf = (...replies) => { const sent = []; const f = async (u, init) => { sent.push(JSON.parse(init.body)); return replies[Math.min(sent.length, replies.length) - 1] ?? okBody; }; f.sent = sent; return f; };
const cfg = (m) => ({ env: {}, config: { model: { provider: 'openai-compatible', base_url: 'http://127.0.0.1:1/v1', name: 'm', ...m } } });
const build = (m, f) => resolveModel({ ...cfg(m), fetch: f }).model;
const cut = (usage, content = '') => ({ ok: true, status: 200, json: async () => ({ choices: [{ finish_reason: 'length', message: { content } }], usage }) });

describe('the cut-off error shows the usage (FR-707)', () => {
  // R: FR-707
  it('reports completion tokens, reasoning tokens and content length', async () => {
    const f = fetchOf(cut({ prompt_tokens: 500, completion_tokens: 12000, completion_tokens_details: { reasoning_tokens: 11950 } }, 'abc'));
    const e = await build({}, f).run('plan', {}).catch((x) => x);
    expect(e.truncated).toBe(true);
    expect(e.message).toMatch(/^reply cut off at the token limit \(task plan\)/);
    expect(e.message).toMatch(/completion_tokens=12000/);
    expect(e.message).toMatch(/reasoning_tokens=11950/);
    expect(e.message).toMatch(/content_chars=3/);
  });

  // R: FR-707
  it('leaves reasoning out when the provider does not report it, and reaches the caller after the retry', async () => {
    const f = fetchOf(cut({ prompt_tokens: 5, completion_tokens: 3000 }), cut({ prompt_tokens: 5, completion_tokens: 6000 }));
    const m = await metered({}, build({}, f), 'options', {}, {});
    expect(m.err.message).toMatch(/completion_tokens=6000/);
    expect(m.err.message).not.toMatch(/reasoning_tokens/);
    expect(m.err.message).toMatch(/content_chars=0/);
  });

  // R: FR-707
  it('the anthropic cut-off reports output tokens and content length', async () => {
    const f = async () => ({ ok: true, status: 200, json: async () => ({ stop_reason: 'max_tokens', content: [{ text: '{"a"' }], usage: { input_tokens: 1, output_tokens: 3000 } }) });
    const e = await new AnthropicModel({ apiKey: 'k', fetch: f }).run('plan', {}).catch((x) => x);
    expect(e.message).toMatch(/output_tokens=3000/);
    expect(e.message).toMatch(/content_chars=4/);
  });
});

describe('model.extra_body (FR-708)', () => {
  // R: FR-708
  it('is merged into the request body', async () => {
    const f = fetchOf(okBody);
    await build({ extra_body: { reasoning: { max_tokens: 8000 }, top_k: 20 } }, f).run('options', {});
    expect(f.sent[0].reasoning).toEqual({ max_tokens: 8000 });
    expect(f.sent[0].top_k).toBe(20);
    expect(f.sent[0].model).toBe('m');
    expect(f.sent[0].max_tokens).toBe(3000);
  });

  // R: FR-708
  it('refuses model, messages and max_tokens, naming the key, and a non-object', () => {
    for (const k of ['model', 'messages', 'max_tokens']) expect(() => build({ extra_body: { [k]: 1 } }, fetchOf())).toThrow(new RegExp(`extra_body.*${k}`));
    expect(() => build({ extra_body: [1] }, fetchOf())).toThrow(/extra_body must be an object/);
    expect(() => build({ extra_body: 'x' }, fetchOf())).toThrow(/extra_body must be an object/);
  });
});

describe('reasoning effort for OpenRouter (FR-709)', () => {
  // R: FR-709
  it('sends nothing without reasoning_param, even for plan', async () => {
    const f = fetchOf(okBody);
    await build({}, f).run('plan', {});
    await build({ reasoning: { plan: 'high' } }, f).run('plan', {});
    expect(f.sent.every((b) => !('reasoning' in b))).toBe(true);
  });

  // R: FR-709
  it('with reasoning_param openrouter: medium for plan and stack-challenge, nothing for other tasks', async () => {
    const f = fetchOf(okBody);
    const m = build({ reasoning_param: 'openrouter' }, f);
    for (const t of ['plan', 'stack-challenge', 'options', 'judgment-answer']) await m.run(t, {});
    expect(f.sent.map((b) => b.reasoning)).toEqual([{ effort: 'medium' }, { effort: 'medium' }, undefined, undefined]);
  });

  // R: FR-709
  it('model.reasoning sets or overrides a task; extra_body.reasoning wins over it', async () => {
    const f = fetchOf(okBody);
    const m = build({ reasoning_param: 'openrouter', reasoning: { plan: 'low', options: 'high' } }, f);
    await m.run('plan', {}); await m.run('options', {}); await m.run('stack-challenge', {});
    expect(f.sent.map((b) => b.reasoning)).toEqual([{ effort: 'low' }, { effort: 'high' }, { effort: 'medium' }]);
    const g = fetchOf(okBody);
    await build({ reasoning_param: 'openrouter', extra_body: { reasoning: { max_tokens: 8000 } } }, g).run('plan', {});
    expect(g.sent[0].reasoning).toEqual({ max_tokens: 8000 });
  });

  // R: FR-709
  it('refuses a bad effort or an unknown reasoning_param', () => {
    expect(() => build({ reasoning_param: 'openrouter', reasoning: { plan: 'max' } }, fetchOf())).toThrow(/low, medium or high/);
    expect(() => build({ reasoning_param: 'bogus' }, fetchOf())).toThrow(/reasoning_param/);
  });
});
