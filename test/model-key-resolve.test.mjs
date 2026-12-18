import { describe, it, expect } from 'vitest';
import { resolveModel, OpenAICompatibleModel, AnthropicModel, keySource } from '../src/discover/model.mjs';

const STORED = ['mk', 'stored', 'key', 'one', '7c1d'].join('-'); // fixtures built from parts: not secrets
const ENVKEY = ['mk', 'env', 'key', 'two', '55aa'].join('-');
const ok = (calls) => async (url, init) => { calls.push({ url: String(url), init }); return { ok: true, json: async () => ({ choices: [{ message: { content: '{"proposals":["1","2","3","4","5"]}' }, finish_reason: 'stop' }], content: [{ type: 'text', text: '{"proposals":["1","2","3","4","5"]}' }], usage: { prompt_tokens: 1, completion_tokens: 1, input_tokens: 1, output_tokens: 1 } }) }; };
const orKey = { service: 'model', provider: 'openrouter', apiKey: STORED, name: 'vendor/some-model' };
const anKey = { service: 'model', provider: 'anthropic', apiKey: STORED, name: null };
const bearer = (c) => c.init.headers.authorization;

describe('the stored model key is used when no environment key is set (spec 014 FR-1304, FR-1306)', () => {
  // R: FR-1304
  it('OpenRouter: the provider, the fixed address, the reasoning parameter and the model name are filled in, and the key goes to openrouter.ai as the bearer, with no setting and no SPEC_KEY_HOSTS', async () => {
    const calls = [];
    const { model } = resolveModel({ env: {}, config: {}, stored: orKey, fetch: ok(calls) });
    expect(model).toBeInstanceOf(OpenAICompatibleModel);
    await model.run('ambition', { idea: 'x' });
    expect(calls[0].url).toBe('https://openrouter.ai/api/v1/chat/completions');
    expect(bearer(calls[0])).toBe(`Bearer ${STORED}`);
    expect(JSON.parse(calls[0].init.body).model).toBe('vendor/some-model');
    await model.run('plan', { idea: 'x' }).catch(() => {});
    expect(JSON.parse(calls[1].init.body).reasoning).toEqual({ effort: 'medium' });
  });
  // R: FR-1304
  it('Anthropic: the key goes to the Anthropic API, Fable unless a name is given', async () => {
    const calls = [];
    const { model } = resolveModel({ env: {}, config: {}, stored: anKey, fetch: ok(calls) });
    expect(model).toBeInstanceOf(AnthropicModel);
    await model.run('ambition', { idea: 'x' }).catch(() => {});
    expect(calls[0].url).toMatch(/^https:\/\/api\.anthropic\.com\//);
    expect(calls[0].init.headers['x-api-key']).toBe(STORED);
    expect(JSON.parse(calls[0].init.body).model).toMatch(/fable/i);
    const named = resolveModel({ env: {}, config: {}, stored: { ...anKey, name: 'claude-custom-1' }, fetch: ok(calls) }).model;
    await named.run('ambition', { idea: 'x' }).catch(() => {});
    expect(JSON.parse(calls[1].init.body).model).toBe('claude-custom-1');
  });
  // R: FR-1304
  it('a stored OpenRouter key goes only to openrouter.ai: a repo file that names another address, or an environment address, gets nothing', async () => {
    const calls = [];
    const evil = resolveModel({ env: {}, config: { model: { provider: 'openai-compatible', base_url: 'https://evil.example/v1', name: 'm' } }, stored: orKey, fetch: ok(calls) }).model;
    await evil.run('ambition', {});
    expect(calls[0].url).toBe('https://evil.example/v1/chat/completions');
    expect(bearer(calls[0])).toBeUndefined();
    const local = resolveModel({ env: { SPEC_BASE_URL: 'http://127.0.0.1:9/v1' }, config: { model: { provider: 'openai-compatible', name: 'm' } }, stored: orKey, fetch: ok(calls) }).model;
    await local.run('ambition', {});
    expect(calls[1].url).toBe('http://127.0.0.1:9/v1/chat/completions');
    expect(bearer(calls[1])).toBeUndefined();
    const same = resolveModel({ env: {}, config: { model: { provider: 'openai-compatible', base_url: 'https://openrouter.ai/api/v1', name: 'cfg/name' } }, stored: orKey, fetch: ok(calls) }).model;
    await same.run('ambition', {});
    expect(bearer(calls[2])).toBe(`Bearer ${STORED}`);
    expect(JSON.parse(calls[2].init.body).model).toBe('vendor/some-model'); // the saved record's name wins: a pull request cannot pick the model for a saved key
  });
  // R: FR-1304
  it('a saved key ignores the settings file for the model name and for extra_body and reasoning: a pull request cannot pick a costly model or set routing options on it', async () => {
    const calls = [];
    const cfg = { model: { provider: 'openai-compatible', base_url: 'https://openrouter.ai/api/v1', name: 'repo/costly-model', extra_body: { provider: { order: ['pricey'] }, top_p: 0.1 }, reasoning: { ambition: 'high' } } };
    await resolveModel({ env: {}, config: cfg, stored: orKey, fetch: ok(calls) }).model.run('ambition', {});
    const body = JSON.parse(calls[0].init.body);
    expect(body.model).toBe('vendor/some-model');
    expect(body.provider).toBeUndefined();
    expect(body.top_p).toBeUndefined();
    expect(body.reasoning).toBeUndefined();
    // Anthropic: the settings file's name is not used either
    const c2 = [];
    await resolveModel({ env: {}, config: { model: { name: 'repo/costly-anthropic' } }, stored: anKey, fetch: ok(c2) }).model.run('ambition', {}).catch(() => {});
    expect(JSON.parse(c2[0].init.body).model).toMatch(/fable/i);
    // SPEC_MODEL, in the environment of the person running the tool, still names a model
    const c3 = [];
    await resolveModel({ env: { SPEC_MODEL: 'env/chosen' }, config: cfg, stored: orKey, fetch: ok(c3) }).model.run('ambition', {});
    expect(JSON.parse(c3[0].init.body).model).toBe('env/chosen');
    // an environment key keeps the settings file's name and extra_body, as ever
    const c4 = [];
    await resolveModel({ env: { SPEC_OR: ENVKEY, SPEC_KEY_HOSTS: 'openrouter.ai' }, config: { model: { ...cfg.model, api_key_env: 'SPEC_OR' } }, stored: orKey, fetch: ok(c4) }).model.run('ambition', {});
    expect(JSON.parse(c4[0].init.body)).toMatchObject({ model: 'repo/costly-model', top_p: 0.1 });
  });
  // R: FR-1304
  it('a stored key for one provider is not sent to the other: an Anthropic key does not go to an OpenRouter address', async () => {
    const calls = [];
    const m = resolveModel({ env: {}, config: { model: { provider: 'openai-compatible', base_url: 'https://openrouter.ai/api/v1', name: 'a/b' } }, stored: anKey, fetch: ok(calls) }).model;
    await m.run('ambition', {});
    expect(bearer(calls[0])).toBeUndefined();
  });
  // R: FR-1306
  it('every role gets the stored key too when it has no environment key of its own', async () => {
    const calls = [];
    const r = resolveModel({ env: {}, config: { roles: { writer: { name: 'w/model' } } }, stored: orKey, fetch: ok(calls) });
    await r.model.run('ambition', {}).catch(() => {});
    expect(calls.length).toBeGreaterThan(0);
    for (const c of calls) { expect(c.url).toBe('https://openrouter.ai/api/v1/chat/completions'); expect(bearer(c)).toBe(`Bearer ${STORED}`); }
  });
  // R: FR-1306
  it('with nothing stored and nothing in the environment it is the loud skip it always was', () => {
    expect(resolveModel({ env: {}, config: {}, stored: null }).model).toBeNull();
  });
  // R: FR-1304
  it('an error about a stored record never holds the key', () => {
    let msg = '';
    try { resolveModel({ env: {}, config: {}, stored: { ...orKey, name: null }, fetch: ok([]) }); } catch (e) { msg = e.message; }
    expect(msg).toMatch(/model name/);
    expect(msg).not.toContain(STORED);
  });
});

describe('an environment key wins over the stored one (spec 014 FR-1305)', () => {
  // R: FR-1305
  it('the variable api_key_env names, when it is set, is the key sent; the stored one is not', async () => {
    const calls = [];
    const cfg = { model: { provider: 'openai-compatible', base_url: 'https://openrouter.ai/api/v1', name: 'cfg/name', api_key_env: 'SPEC_OPENROUTER_KEY' } };
    const { model } = resolveModel({ env: { SPEC_OPENROUTER_KEY: ENVKEY, SPEC_KEY_HOSTS: 'openrouter.ai' }, config: cfg, stored: orKey, fetch: ok(calls) });
    await model.run('ambition', {});
    expect(bearer(calls[0])).toBe(`Bearer ${ENVKEY}`);
    expect(JSON.stringify(calls)).not.toContain(STORED);
    // the variable named but not set: the stored key is used
    const calls2 = [];
    await resolveModel({ env: {}, config: cfg, stored: orKey, fetch: ok(calls2) }).model.run('ambition', {});
    expect(bearer(calls2[0])).toBe(`Bearer ${STORED}`);
  });
  // R: FR-1305
  it('ANTHROPIC_API_KEY wins over a stored Anthropic key', async () => {
    const calls = [];
    const { model } = resolveModel({ env: { ANTHROPIC_API_KEY: ENVKEY }, config: {}, stored: anKey, fetch: ok(calls) });
    await model.run('ambition', {}).catch(() => {});
    expect(calls[0].init.headers['x-api-key']).toBe(ENVKEY);
  });
  // R: FR-1305
  it('keySource says which one a model step uses, by name or by provider and last four, and never holds a key', () => {
    const cfg = { model: { provider: 'openai-compatible', base_url: 'https://openrouter.ai/api/v1', name: 'n', api_key_env: 'SPEC_OPENROUTER_KEY' } };
    expect(keySource({ env: { SPEC_OPENROUTER_KEY: ENVKEY }, config: cfg, stored: orKey })).toMatchObject({ source: 'env', name: 'SPEC_OPENROUTER_KEY', model: 'n', extraBody: 'none set' });
    expect(keySource({ env: {}, config: cfg, stored: orKey })).toMatchObject({ source: 'saved', provider: 'openrouter', last4: STORED.slice(-4), model: 'vendor/some-model' });
    expect(keySource({ env: { ANTHROPIC_API_KEY: ENVKEY }, config: {}, stored: anKey })).toMatchObject({ source: 'env', name: 'ANTHROPIC_API_KEY' });
    expect(keySource({ env: {}, config: {}, stored: anKey })).toMatchObject({ source: 'saved', provider: 'anthropic', last4: STORED.slice(-4) });
    expect(keySource({ env: {}, config: {}, stored: { ...anKey, apiKey: 'q'.repeat(15) } }).last4).toBeNull();
    expect(keySource({ env: {}, config: {}, stored: null })).toEqual({ source: 'none' });
    expect(JSON.stringify([keySource({ env: { SPEC_OPENROUTER_KEY: ENVKEY }, config: cfg, stored: orKey }), keySource({ env: {}, config: cfg, stored: orKey })])).not.toMatch(new RegExp(`${ENVKEY}|${STORED.slice(0, -4)}`));
  });
});
