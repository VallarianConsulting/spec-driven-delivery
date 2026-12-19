// R: FR-2070
// R: FR-2080
// Findings 7a and 7b of the lead-mode run on the self-hosted cluster:
//   7a the ambition task timed out at a hardcoded 90 s; ONE function now decides every task's timeout
//   7b `spec next` made three model calls one after the other; the two that need only the new graph now run together
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { mkdtempSync, rmSync, writeFileSync, readdirSync, readFileSync, realpathSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { OpenAICompatibleModel, AnthropicModel, FakeModel, resolveModel, SYSTEM_PROMPTS } from '../src/discover/model.mjs';
import { taskTimeout, SELF_HOSTED_MIN_MS } from '../src/config/timeouts.mjs';
import { main } from '../src/discover/spec-cli.mjs';
import { SCRIPT } from './fixtures/v2-scenario.mjs';

const OKBODY = { choices: [{ finish_reason: 'stop', message: { content: '{"a":1}' } }], usage: { prompt_tokens: 1, completion_tokens: 1 } };
const ok = () => ({ ok: true, status: 200, headers: new Headers(), json: async () => OKBODY });
// a model server that answers after `ms` of (simulated) time, and honours an abort
const slow = (ms) => (u, init) => new Promise((res, rej) => {
  const t = setTimeout(() => res(ok()), ms);
  init.signal.addEventListener('abort', () => { clearTimeout(t); rej(init.signal.reason); });
});
const SELF = 'http://mithra:4000/v1';
const PAID = 'https://openrouter.ai/api/v1';
const oa = (baseUrl, f, timeoutMs = null) => new OpenAICompatibleModel({ baseUrl, name: 'm', fetch: f, timeoutMs });
const TASKS = Object.keys(SYSTEM_PROMPTS);

afterEach(() => { vi.useRealTimers(); });

describe('7a: a configured timeout_ms is used by every task', () => {
  it('300000 lets an ambition call that takes 120 s (simulated) finish, on a paid host too', async () => {
    for (const base of [SELF, PAID]) {
      vi.useFakeTimers();
      const model = oa(base, slow(120000), 300000);
      let out; const p = model.run('ambition', {}).then((r) => { out = r; }, (e) => { out = e; });
      await vi.advanceTimersByTimeAsync(120000);
      await p;
      expect(out, base).toEqual({ a: 1 });
      vi.useRealTimers();
    }
  });

  it('300000 is the timeout of every task, and 1000 cuts every task at 1 s', () => {
    for (const base of [SELF, PAID]) for (const t of TASKS) {
      expect(oa(base, null, 300000).timeoutFor(t), `${base} ${t}`).toBe(300000);
      expect(oa(base, null, 1000).timeoutFor(t), `${base} ${t}`).toBe(1000);
    }
  });

  it('through the settings: model.timeout_ms, a per-task object and a role timeout_ms all reach the model that runs the task', () => {
    const env = {};
    const a = resolveModel({ env, config: { model: { provider: 'openai-compatible', base_url: PAID, name: 'm', timeout_ms: 300000 } } }).model;
    expect(a.timeoutFor('ambition')).toBe(300000);
    const b = resolveModel({ env, config: { model: { provider: 'openai-compatible', base_url: PAID, name: 'm', timeout_ms: { ambition: 200000 } } } }).model;
    expect(b.timeoutFor('ambition')).toBe(200000);
    expect(b.timeoutFor('plan')).toBe(300000); // a task the object does not name keeps its default
    const c = resolveModel({ env, config: { model: { provider: 'openai-compatible', base_url: PAID, name: 'm', timeout_ms: 100000 }, roles: { reviewer: { timeout_ms: 300000 } } } }).model;
    expect(c.modelFor('ambition').model.timeoutFor('ambition')).toBe(300000); // the role's own value wins over model
    expect(c.modelFor('next-question').model.timeoutFor('next-question')).toBe(100000);
  });

  it('a timeout that fires is still never retried: one request, then a plain TimeoutError', async () => {
    vi.useFakeTimers();
    let n = 0; const f = (u, init) => { n++; return new Promise((_, rej) => init.signal.addEventListener('abort', () => rej(init.signal.reason))); };
    const model = oa(SELF, f, 5000);
    let out; const p = model.run('ambition', {}).catch((e) => { out = e; });
    await vi.advanceTimersByTimeAsync(60000);
    await p;
    expect(out.timedOut).toBe(true);
    expect(out.message).toBe('model timed out after 5s (task ambition)');
    expect(n).toBe(1);
  });
});

describe('7a: with no timeout set, the default follows where the model runs', () => {
  it('a self-hosted endpoint gets at least SELF_HOSTED_MIN_MS (240 s) for every task, and keeps a longer paid default', () => {
    expect(SELF_HOSTED_MIN_MS).toBe(240000);
    for (const t of TASKS) {
      const ms = oa(SELF, null).timeoutFor(t);
      expect(ms, t).toBeGreaterThanOrEqual(240000);
      expect(ms, t).toBeGreaterThanOrEqual(oa(PAID, null).timeoutFor(t));
    }
    expect(oa(SELF, null).timeoutFor('ambition')).toBe(240000);
    expect(oa(SELF, null).timeoutFor('plan')).toBe(300000);
  });

  it('an ambition call that takes 120 s (simulated) finishes on a self-hosted endpoint with nothing set', async () => {
    vi.useFakeTimers();
    const model = oa(SELF, slow(120000));
    let out; const p = model.run('ambition', {}).then((r) => { out = r; }, (e) => { out = e; });
    await vi.advanceTimersByTimeAsync(120000);
    await p;
    expect(out).toEqual({ a: 1 });
  });

  it('a paid endpoint keeps the defaults of today: ambition 90 s (and times out at 90 s), arch-draft 240 s, the anthropic provider the same', async () => {
    expect(oa(PAID, null).timeoutFor('ambition')).toBe(90000);
    expect(oa(PAID, null).timeoutFor('arch-draft')).toBe(240000);
    expect(oa(PAID, null).timeoutFor('next-question')).toBe(120000);
    expect(new AnthropicModel({ apiKey: 'k' }).timeoutFor('ambition')).toBe(90000);
    vi.useFakeTimers();
    const model = oa(PAID, slow(120000));
    let out; const p = model.run('ambition', {}).then((r) => { out = r; }, (e) => { out = e; });
    await vi.advanceTimersByTimeAsync(120000);
    await p;
    expect(out.timedOut).toBe(true);
    expect(out.message).toBe('model timed out after 90s (task ambition)');
  });

  it('SPEC_BASE_URL decides where the model runs, as it does for the call cap', () => {
    const cfg = { model: { provider: 'openai-compatible', base_url: PAID, name: 'm' } };
    expect(resolveModel({ env: { SPEC_BASE_URL: SELF }, config: cfg }).model.timeoutFor('ambition')).toBe(240000);
    expect(resolveModel({ env: {}, config: cfg }).model.timeoutFor('ambition')).toBe(90000);
  });

  it('taskTimeout is the one function: it says the value and its source', () => {
    const own = { provider: 'openai-compatible', base_url: SELF, name: 'm' };
    expect(taskTimeout('ambition', own)).toMatchObject({ ms: 240000, source: expect.stringMatching(/default: self-hosted \(mithra\)/) });
    expect(taskTimeout('ambition', { ...own, base_url: PAID })).toMatchObject({ ms: 90000, source: expect.stringMatching(/default: paid API \(openrouter\.ai\)/) });
    expect(taskTimeout('ambition', { ...own, timeout_ms: 300000 })).toMatchObject({ ms: 300000, source: 'file (timeout_ms)' });
    expect(taskTimeout('ambition', { ...own, timeout_ms: { ambition: 1234 } })).toMatchObject({ ms: 1234, source: 'file (timeout_ms.ambition)' });
  });
});

describe('7a: spec config check shows the timeout of each task and where it came from', () => {
  let root; beforeEach(() => { root = realpathSync(mkdtempSync(join(tmpdir(), 'tmo-'))); }); afterEach(() => rmSync(root, { recursive: true, force: true }));
  const check = async (cfg, env = {}) => {
    writeFileSync(join(root, 'spec.config.json'), JSON.stringify(cfg));
    const l = []; await main(['--root', root, 'config', 'check'], { cwd: root, env, out: (s) => l.push(String(s)), err: (s) => l.push(String(s)) });
    return l.join('\n');
  };
  const row = (text, task) => text.split('\n').find((x) => x.startsWith(`timeout.${task} `));

  it('one row per task: a self-hosted default, a paid default, a file value and a role value', async () => {
    const m = { provider: 'openai-compatible', name: 'm' };
    const own = await check({ model: { ...m, base_url: SELF } });
    for (const t of TASKS) expect(row(own, t), t).toBeTruthy();
    expect(row(own, 'ambition')).toMatch(/240s\s+\[default: self-hosted \(mithra\)/);
    expect(row(own, 'plan')).toMatch(/300s\s+\[default: self-hosted \(mithra\)/);
    expect(row(await check({ model: { ...m, base_url: PAID } }), 'ambition')).toMatch(/90s\s+\[default: paid API \(openrouter\.ai\)\]/);
    const set = await check({ model: { ...m, base_url: SELF, timeout_ms: 300000 }, roles: { reviewer: { timeout_ms: 500000 } } });
    expect(row(set, 'next-question')).toMatch(/300s\s+\[file \(timeout_ms\)\]/);
    expect(row(set, 'ambition')).toMatch(/500s\s+\[file \(roles\.reviewer\.timeout_ms\)\]/);
  });
});

// ---------------------------------------------------------------- 7b
const comp = (id, label, kind) => ({ id, label, kind, assumed: false, new: true });
const G = { components: [comp('site', 'booking site', 'screen'), comp('api', 'booking api', 'service'), comp('db', 'booking database', 'database')], edges: [['site', 'api'], ['api', 'db']] };
let nq = 0;
const WORDS = ['Where do cancellations land', 'Who audits payment retries', 'Which region stores receipts', 'How long do holds last', 'What triggers a refund alert', 'Who owns outage paging'];
const TAGS = ['alpha', 'bravo', 'charlie', 'delta', 'echo', 'foxtrot'];
const nextQ = () => { nq += 1; return { question: `${WORDS[nq % 6]} for launch ${TAGS[nq % 6]} number ${nq}?`, why: 'open', piece: 'site', covers: [], options: [{ text: 'Monday' }, { text: 'Friday' }, { text: 'Weekend' }], recommended: 'A', reason: 'quiet day' }; };

// A fake whose every call takes `delay` simulated ms and is logged with its start and end.
class TimedFake extends FakeModel {
  constructor(script) { super(script); this.log = []; this.delay = 0; }
  async run(task, input) {
    const rec = { task, start: Date.now() }; this.log.push(rec);
    if (this.delay) await new Promise((r) => setTimeout(r, this.delay));
    try { return await super.run(task, input); } finally { rec.end = Date.now(); }
  }
}

describe('7b: `spec next` after answers', () => {
  let root;
  beforeEach(() => { nq = 0; root = realpathSync(mkdtempSync(join(tmpdir(), 'nxt-'))); });
  afterEach(() => { vi.useRealTimers(); rmSync(root, { recursive: true, force: true }); });
  const spec = async (args, model) => { const out = []; const code = await main(['--root', root, ...args], { cwd: root, env: {}, model, out: (s) => out.push(String(s)), err: (s) => out.push(String(s)) }); return { code, text: out.join('\n') }; };
  const state = () => JSON.parse(readFileSync(join(root, 'specs', readdirSync(join(root, 'specs'))[0], 'state.json'), 'utf8'));
  const prepared = async () => {
    const m = new TimedFake({ ...SCRIPT, 'arch-draft': G, 'next-question': nextQ, 'review-suggest': { suggestions: [] } });
    await spec(['start', 'Laureline go-live: launch the Laureline booking site once with a rollback', '--mode', 'lead', '--stakes', 'internal', '--reason', 'internal tool'], m);
    const waiting = state().pendingFollowUps.map((f) => f.id)[0]; // the model's own question is waiting; answering it lets the next one be asked
    await spec(['answer', waiting, 'recommended', '--by', 'agent', '--reason', 'brief'], m);
    await spec(['answer', 'goal', 'D: take bookings', '--by', 'agent', '--reason', 'brief'], m);
    m.log.length = 0;
    return m;
  };

  it('makes exactly three model calls: one redraw, one next question, one review suggestion', async () => {
    const m = await prepared();
    await spec(['next'], m);
    expect(m.log.map((c) => c.task).sort()).toEqual(['arch-draft', 'next-question', 'review-suggest']);
  });

  it('the redraw runs first, then the next question and the review suggestion run together, two stages, not three (2 s per call, 4 s not 6 s)', async () => {
    const m = await prepared();
    m.delay = 2000;
    vi.useFakeTimers({ toFake: ['setTimeout', 'Date'] });
    const t0 = Date.now();
    const p = spec(['next'], m);
    await vi.advanceTimersByTimeAsync(10000);
    await p;
    const by = Object.fromEntries(m.log.map((c) => [c.task, c]));
    expect(by['arch-draft'].end).toBeLessThanOrEqual(by['next-question'].start); // they read the redrawn graph
    expect(by['arch-draft'].end).toBeLessThanOrEqual(by['review-suggest'].start);
    expect(by['next-question'].start).toBe(by['review-suggest'].start); // started together
    const done = Math.max(...m.log.map((c) => c.end)) - t0;
    expect(done).toBe(4000);
  });

  it('the merged state is complete: the question is asked, the suggestions are stored, the call count holds all three, nothing is owed', async () => {
    const m = await prepared();
    const before = state();
    await spec(['next'], m);
    const st = state();
    expect(st.pendingWork).toBeFalsy();
    expect(st.pendingFollowUps.some((f) => /^ai-q/.test(f.id))).toBe(true);
    expect(st.reviews.graphAt).toBeTruthy();
    expect(st.usage.calls - (before.usage?.calls || 0)).toBe(3);
  });

  it('a failing review suggestion does not lose the next question', async () => {
    const m = await prepared();
    m.script['review-suggest'] = () => { throw new Error('boom'); };
    await spec(['next'], m);
    expect(state().pendingFollowUps.some((f) => /^ai-q/.test(f.id))).toBe(true);
    expect(state().pendingWork).toBeFalsy();
  });
});
