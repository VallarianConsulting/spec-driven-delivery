import { describe, it, expect } from 'vitest';
import { FakeModel, AnthropicModel, resolveModel, NO_MODEL_MESSAGE } from '../src/discover/model.mjs';

describe('model interface (FR-615)', () => {
  // R: FR-615
  it('the fake is deterministic and routes by task', async () => {
    const m = new FakeModel({ ambition: { proposals: ['a', 'b', 'c', 'd', 'e'] }, 'evidence-answer': { q1: { answerable: true, choice: 'A', evidence: ['x'] } } });
    expect((await m.run('ambition', { idea: 'x' })).proposals).toHaveLength(5);
    expect(await m.run('evidence-answer', { question: { id: 'q1' } })).toMatchObject({ choice: 'A' });
    expect(await m.run('evidence-answer', { question: { id: 'nope' } })).toEqual({ answerable: false });
    expect(await m.run('ambition', { idea: 'x' })).toEqual(await m.run('ambition', { idea: 'x' }));
    await expect(new FakeModel({}).run('compare', {})).rejects.toThrow(/no script/i);
  });

  // R: FR-615
  it('resolves to the Anthropic provider only when ANTHROPIC_API_KEY is present', () => {
    expect(resolveModel({ env: { ANTHROPIC_API_KEY: 'k' } }).model).toBeInstanceOf(AnthropicModel);
    expect(resolveModel({ env: {} }).model).toBeNull();
  });

  // R: FR-615
  it('with no model it reports "skipped: no model configured" explicitly', () => {
    const r = resolveModel({ env: {} });
    expect(r.model).toBeNull();
    expect(r.note).toBe(NO_MODEL_MESSAGE);
    expect(NO_MODEL_MESSAGE).toBe('skipped: no model configured');
  });

  // R: FR-615
  it('SPEC_FAKE_MODEL points at a JSON script and wins over the key', () => {
    const r = resolveModel({ env: { SPEC_FAKE_MODEL: '/x.json', ANTHROPIC_API_KEY: 'k' }, readFile: () => JSON.stringify({ ambition: { proposals: [] } }) });
    expect(r.model).toBeInstanceOf(FakeModel);
  });

  // R: FR-615
  it('the Anthropic provider calls the messages API with the key and parses the JSON reply (no network in tests)', async () => {
    const calls = [];
    const fetch = async (url, init) => {
      calls.push({ url, init });
      return { ok: true, json: async () => ({ content: [{ type: 'text', text: 'Here: {"proposals":["1","2","3","4","5"]}' }] }) };
    };
    const m = new AnthropicModel({ apiKey: 'test-key', fetch });
    const out = await m.run('ambition', { idea: 'shop admin' });
    expect(out.proposals).toHaveLength(5);
    expect(calls[0].url).toMatch(/api\.anthropic\.com\/v1\/messages/);
    expect(calls[0].init.headers['x-api-key']).toBe('test-key');
    const failing = new AnthropicModel({ apiKey: 'k', fetch: async () => ({ ok: false, status: 500, text: async () => 'boom' }) });
    await expect(failing.run('ambition', {})).rejects.toThrow(/500/);
  });
});
