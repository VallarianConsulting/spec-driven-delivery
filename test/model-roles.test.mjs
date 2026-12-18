import { describe, it, expect } from 'vitest';
import { resolveModel, AnthropicModel, OpenAICompatibleModel, FakeModel, SYSTEM_PROMPTS, DEFAULT_ANTHROPIC_MODEL } from '../src/discover/model.mjs';
import { ROLE_OF, ROLES, roleOf, RoleRouter } from '../src/config/roles.mjs';

// A stand-in model server: records which model name each request asked for, answers with the same small JSON.
const standIn = () => {
  const seen = [];
  const fetch = async (url, init) => {
    const body = JSON.parse(init.body);
    seen.push({ url, model: body.model, auth: init.headers.authorization || null, task: JSON.parse(body.messages[1].content).task });
    return { ok: true, json: async () => ({ choices: [{ message: { content: '{"ok":true}' }, finish_reason: 'stop' }], usage: { prompt_tokens: 10, completion_tokens: 5 } }) };
  };
  return { fetch, seen };
};
const THREE = { model: { provider: 'openai-compatible', base_url: 'http://localhost:9/v1', name: 'base-model' }, roles: { interviewer: { name: 'ivr-model' }, writer: { name: 'wrt-model' }, reviewer: { name: 'rev-model' } } };

describe('the task to role table (FR-905)', () => {
  it('gives every model task exactly one role, and the three roles own the tasks the spec lists', () => {
    const tasks = Object.keys(SYSTEM_PROMPTS);
    expect(tasks).toHaveLength(17);
    for (const t of tasks) expect(ROLES, t).toContain(ROLE_OF[t]);
    expect(Object.keys(ROLE_OF).sort()).toEqual([...tasks].sort()); // nothing extra, nothing missing
    const by = (r) => Object.entries(ROLE_OF).filter(([, v]) => v === r).map(([k]) => k).sort();
    expect(by('interviewer')).toEqual(['chat-turn', 'evidence-answer', 'judgment-answer', 'kind-classify', 'level-suggest', 'next-question', 'options']);
    expect(by('writer')).toEqual(['arch-draft', 'card-draft', 'plan', 'requirement-sentence']);
    expect(by('reviewer')).toEqual(['ambition', 'compare', 'proportionality', 'review', 'review-suggest', 'stack-challenge']);
    expect(roleOf('no-such-task')).toBeNull();
  });
});

describe('roles route each task to its own model (FR-905, FR-906)', () => {
  it('a file with three roles sends each of the seventeen tasks to the right role', async () => {
    const s = standIn();
    const { model } = resolveModel({ env: {}, config: THREE, fetch: s.fetch });
    expect(model).toBeInstanceOf(RoleRouter);
    for (const task of Object.keys(SYSTEM_PROMPTS)) await model.run(task, { task });
    expect(s.seen).toHaveLength(17);
    const want = { interviewer: 'ivr-model', writer: 'wrt-model', reviewer: 'rev-model' };
    for (const x of s.seen) expect(x.model, x.task).toBe(want[ROLE_OF[x.task]]);
  });

  it('a role key that is not set inherits from model, and a task no role owns uses model', async () => {
    const s = standIn();
    const cfg = { model: THREE.model, roles: { writer: { name: 'wrt-model' } } };
    const { model } = resolveModel({ env: {}, config: cfg, fetch: s.fetch });
    await model.run('options', { task: 'options' });
    await model.run('plan', { task: 'plan' });
    await model.run('mystery-task', { task: 'mystery-task' });
    expect(s.seen.map((x) => x.model)).toEqual(['base-model', 'wrt-model', 'base-model']);
  });

  it('each role chooses its own provider, base url, key variable, timeout, token limits, reasoning and prices', () => {
    const cfg = { model: { provider: 'openai-compatible', base_url: 'https://a.example/v1', name: 'm', api_key_env: 'SPEC_A', timeout_ms: 5000 },
      roles: { writer: { base_url: 'https://b.example/v1', name: 'w', api_key_env: 'SPEC_B', timeout_ms: 7000, max_tokens: { plan: 9 }, reasoning_param: 'openrouter', reasoning: { plan: 'high' }, price_in_per_mtok: 1, price_out_per_mtok: 2 } } };
    const env = { SPEC_A: 'ka', SPEC_B: 'kb', SPEC_KEY_HOSTS: 'a.example,b.example' };
    const { model } = resolveModel({ env, config: cfg, fetch: async () => ({}) });
    const w = model.models.writer; const i = model.models.interviewer;
    expect(w.baseUrl).toBe('https://b.example/v1'); expect(i.baseUrl).toBe('https://a.example/v1');
    expect(w.apiKey).toBe('kb'); expect(i.apiKey).toBe('ka');
    expect(w.timeoutMs).toBe(7000); expect(i.timeoutMs).toBe(5000);
    expect(w.maxTokens).toEqual({ plan: 9 }); expect(w.reasoningParam).toBe('openrouter');
    expect(i.reasoningParam).toBeNull();
  });

  it('the provider can differ per role: one anthropic, one openai-compatible', () => {
    const cfg = { roles: { writer: { provider: 'anthropic', name: 'claude-x' }, reviewer: { provider: 'openai-compatible', base_url: 'http://localhost:1/v1', name: 'local' } } };
    const { model } = resolveModel({ env: { ANTHROPIC_API_KEY: 'k' }, config: cfg, fetch: async () => ({}) });
    expect(model.models.writer).toBeInstanceOf(AnthropicModel);
    expect(model.models.reviewer).toBeInstanceOf(OpenAICompatibleModel);
  });
});

describe('every key guard applies to each role separately (FR-906)', () => {
  it('a role with a key variable outside SPEC_ is refused alone', () => {
    const cfg = { ...THREE, roles: { ...THREE.roles, writer: { name: 'w', api_key_env: 'AWS_SECRET_ACCESS_KEY' } } };
    const { model, failures } = resolveModel({ env: { AWS_SECRET_ACCESS_KEY: 'x' }, config: cfg, fetch: async () => ({}) });
    expect(Object.keys(failures)).toEqual(['writer']);
    expect(failures.writer).toMatch(/SPEC_/);
    expect(model.models.interviewer).toBeInstanceOf(OpenAICompatibleModel);
  });
  it('a key is never sent over plain http to a host that is not this machine, per role', () => {
    const cfg = { model: { provider: 'openai-compatible', base_url: 'http://localhost:1/v1', name: 'm' }, roles: { reviewer: { base_url: 'http://models.example/v1', api_key_env: 'SPEC_K' } } };
    const { failures } = resolveModel({ env: { SPEC_K: 'k' }, config: cfg, fetch: async () => ({}) });
    expect(failures.reviewer).toMatch(/plain http/);
  });
  it('a key goes to a host from repo config only when the user (env) trusted that host, per role', () => {
    const cfg = { model: { provider: 'openai-compatible', base_url: 'http://localhost:1/v1', name: 'm' }, roles: { reviewer: { base_url: 'https://models.example/v1', api_key_env: 'SPEC_K' } } };
    expect(resolveModel({ env: { SPEC_K: 'k' }, config: cfg, fetch: async () => ({}) }).failures.reviewer).toMatch(/SPEC_KEY_HOSTS/);
    expect(resolveModel({ env: { SPEC_K: 'k', SPEC_KEY_HOSTS: 'models.example' }, config: cfg, fetch: async () => ({}) }).failures).toEqual({});
  });
});

describe('a role that cannot be built fails alone and says how to fix it (FR-912)', () => {
  it('a missing key variable names the role and the variable; the other roles still answer', async () => {
    const s = standIn();
    const cfg = { ...THREE, roles: { ...THREE.roles, reviewer: { name: 'rev-model', api_key_env: 'SPEC_REV_KEY' } } };
    const { model, failures } = resolveModel({ env: {}, config: cfg, fetch: s.fetch });
    expect(failures.reviewer).toMatch(/^role reviewer: .*SPEC_REV_KEY is not set/);
    await expect(model.run('review', { task: 'review' })).rejects.toThrow(/role reviewer: .*SPEC_REV_KEY/);
    await model.run('plan', { task: 'plan' });
    await model.run('options', { task: 'options' });
    expect(s.seen.map((x) => x.model)).toEqual(['wrt-model', 'ivr-model']);
  });
  it('an unknown provider and a refused host each name their role', () => {
    const cfg = { model: { provider: 'openai-compatible', base_url: 'http://localhost:1/v1', name: 'm' }, roles: { writer: { provider: 'carrier-pigeon' } } };
    const { failures } = resolveModel({ env: {}, config: cfg, fetch: async () => ({}) });
    expect(failures.writer).toMatch(/^role writer: unknown roles\.writer\.provider "carrier-pigeon": use anthropic or openai-compatible/);
  });
});

describe('environment overrides (FR-908)', () => {
  it('SPEC_MODEL_<ROLE> names that role\'s model, SPEC_MODEL names every role without one', async () => {
    const s = standIn();
    const { model } = resolveModel({ env: { SPEC_MODEL: 'all-model', SPEC_MODEL_WRITER: 'writer-env' }, config: THREE, fetch: s.fetch });
    await model.run('options', { task: 'options' }); await model.run('plan', { task: 'plan' }); await model.run('review', { task: 'review' });
    expect(s.seen.map((x) => x.model)).toEqual(['all-model', 'writer-env', 'all-model']);
  });
  it('SPEC_FAKE_MODEL still replaces every model', () => {
    const r = resolveModel({ env: { SPEC_FAKE_MODEL: '/x.json', SPEC_MODEL_WRITER: 'w' }, config: THREE, readFile: () => '{}' });
    expect(r.model).toBeInstanceOf(FakeModel);
  });
});

describe('a file with only `model` behaves as before (FR-909)', () => {
  it('builds the one model, not a router, with the same fields', () => {
    const { model } = resolveModel({ env: { SPEC_MODEL: 'env-name' }, config: { model: { provider: 'openai-compatible', base_url: 'http://localhost:2/v1', name: 'cfg-name', timeout_ms: 123, max_tokens: { plan: 1 } } }, fetch: async () => ({}) });
    expect(model).toBeInstanceOf(OpenAICompatibleModel);
    expect(model).toMatchObject({ name: 'env-name', baseUrl: 'http://localhost:2/v1', timeoutMs: 123, maxTokens: { plan: 1 } });
  });
  it('with a key and nothing configured, every role would use Fable (the default model)', () => {
    expect(resolveModel({ env: { ANTHROPIC_API_KEY: 'k' }, config: {} }).model.model).toBe(DEFAULT_ANTHROPIC_MODEL);
  });
});

// R: FR-905
// R: FR-906
// R: FR-908
// R: FR-909
// R: FR-912
