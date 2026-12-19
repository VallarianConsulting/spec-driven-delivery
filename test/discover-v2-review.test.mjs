import { gate } from "../src/discover/model-gate.mjs";
// Review-block fixes for PR #49: ownership, strict parsing, floor-bound tier
// reasons, per-answer thin allowances, store safety, model limits.
import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { mkdtempSync, rmSync, mkdirSync, writeFileSync, readFileSync, readdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  startSpec, applyAnswer, approvalBlockers, approve, autoAnswer, runAmbition, setTier, estimateFloor,
  allowThin, thinFindings, renderV2, isCitation,
} from '../src/discover/v2.mjs';
import { parseAnswer } from '../src/discover/answer-format.mjs';
import { findQuestion } from '../src/discover/v2.mjs';
import { FakeModel, AnthropicModel, OpenAICompatibleModel, resolveModel } from '../src/discover/model.mjs';
import { createSpecDir, latestSpecDir } from '../src/discover/store.mjs';
import { main } from '../src/discover/spec-cli.mjs';

const idea = 'Add a refund button to the shop admin so staff can refund an order';
const GOOD = ['https://example.com/e/a'];

describe('ownership is enforced on the answer, not only the route (FR-603, FR-604)', () => {
  // R: FR-603
  it('refuses an agent answer on a human-owned question in evidence and human mode, allows it in agent mode', () => {
    for (const mode of ['evidence', 'human']) {
      const s = startSpec({ idea, answerMode: mode });
      expect(() => applyAnswer(s, 'f-money', 'A', { by: 'agent', evidence: GOOD })).toThrow(/human-owned/);
    }
    const a = startSpec({ idea, answerMode: 'agent' });
    expect(applyAnswer(a, 'f-money', 'A', { by: 'agent', evidence: GOOD }).meta['f-money'].by).toBe('agent');
    const e = startSpec({ idea, answerMode: 'evidence' });
    expect(applyAnswer(e, 'f-env', 'A', { by: 'agent', evidence: GOOD }).meta['f-env'].by).toBe('agent');
  });

  // R: FR-604
  it('logs the refusal in the state it hands back with the error, for both ownership and missing evidence', () => {
    const s = startSpec({ idea, answerMode: 'evidence' });
    let err;
    try { applyAnswer(s, 'f-money', 'A', { by: 'agent', evidence: GOOD }); } catch (e) { err = e; }
    expect(err.state.log.at(-1)).toMatchObject({ ev: 'refused', qid: 'f-money' });
    expect(err.state.answers['f-money']).toBeUndefined();
    err = null;
    try { applyAnswer(s, 'f-env', 'A', { by: 'agent', evidence: ['n/a'] }); } catch (e) { err = e; }
    expect(err.state.log.at(-1)).toMatchObject({ ev: 'refused', qid: 'f-env' });
  });

  // R: FR-604
  it('evidence must contain a path, URL, ticket id or commit sha; "n/a" and prose are refused', () => {
    const s = startSpec({ idea, answerMode: 'evidence' });
    for (const bad of ['n/a', 'x', 'trust me', 'none', 'decade ago', 'e.g.']) {
      expect(() => applyAnswer(s, 'f-env', 'A', { by: 'agent', evidence: [bad] }), bad).toThrow(/evidence/i);
    }
    for (const good of ['https://example.com/e/a', 'https://example.com/p', 'VAL-123', '#42', 'commit a1b2c3d', 'package.json', 'https://example.com/e/rg returned 0 hits']) {
      expect(isCitation(good), good).toBe(true);
      expect(applyAnswer(s, 'f-env', 'A', { by: 'agent', evidence: ['n/a', good] }).meta['f-env'].by).toBe('agent');
    }
  });

  // R: FR-613
  it('approvalBlockers lists a human-owned question answered by an agent outside agent mode', () => {
    let s = startSpec({ idea, answerMode: 'evidence' });
    s = applyAnswer(s, 'f-money', 'A');
    s = { ...s, meta: { ...s.meta, 'f-money': { ...s.meta['f-money'], by: 'agent', evidence: GOOD } } };
    expect(approvalBlockers(s).join('\n')).toMatch(/f-money.*human-owned.*agent/);
    expect(approvalBlockers({ ...s, answerMode: 'agent' }).join('\n')).not.toMatch(/human-owned/);
  });

  // R: FR-613
  it('approve refuses --by agent unless the answer_mode is agent', () => {
    const s = startSpec({ idea, answerMode: 'evidence' });
    expect(approve(s, 'agent').blockers.join('\n')).toMatch(/agent may not approve/);
    expect(approve({ ...s, answerMode: 'agent' }, 'agent').blockers.join('\n')).not.toMatch(/agent may not approve/);
  });

  // R: FR-604
  it('autoAnswer refuses weak evidence from the model and logs it', async () => {
    const s = startSpec({ idea, answerMode: 'evidence' });
    const m = new FakeModel({ 'evidence-answer': { 'f-env': { answerable: true, choice: 'A', evidence: ['n/a'] } } });
    const r = await autoAnswer({ ...s, answers: { fullScope: 'x', v1slice: 'x', goal: 'x', behavior: 'x', who: 'x', 'f-done': 'x' }, askedOrder: [] }, m);
    expect(r.events.some((e) => e.type === 'agent-rejected' && e.qid === 'f-env')).toBe(true);
    expect(r.state.log.some((e) => e.ev === 'agent-rejected' && e.qid === 'f-env')).toBe(true);
  });
});

describe('ownership refusals reach question-log.md through the CLI (FR-604)', () => {
  let root;
  beforeEach(() => { root = mkdtempSync(join(tmpdir(), 'spec-rev-')); });
  afterEach(() => rmSync(root, { recursive: true, force: true }));
  const run = (args) => { const o = []; return main(['--root', root, ...args], { cwd: root, env: {}, out: (s) => o.push(s), err: (s) => o.push(s) }).then((code) => ({ code, text: o.join('\n') })); };

  // R: FR-604
  it('a refused agent answer exits 1 and is written to the log', async () => {
    await run(['start', idea, '--mode', 'evidence']);
    const r = await run(['answer', 'f-money', 'A', '--by', 'agent', '--evidence', 'https://example.com/e/a']);
    expect(r.code).toBe(1);
    expect(r.text).toMatch(/human-owned/);
    const dir = join(root, 'specs', readdirSync(join(root, 'specs'))[0]);
    expect(readFileSync(join(dir, 'question-log.md'), 'utf8')).toMatch(/refused: qid=f-money/);
    const r2 = await run(['approve', '--by', 'agent']);
    expect(r2.code).toBe(1);
    expect(r2.text).toMatch(/agent may not approve/);
  });
});

describe('strict answer parsing (FR-601)', () => {
  const q = () => findQuestion(startSpec({ idea }), 'f-money');
  // R: FR-601
  it('free text that merely starts with a letter stays custom', () => {
    for (const t of ['A.I. assistant', 'B-tree index', 'A - B', 'C) not a note', 'Backups nightly']) {
      const p = parseAnswer(q(), t);
      expect(p.kind, t).toBe('custom');
      expect(p.text).toBe(t);
    }
  });
  // R: FR-601
  it('"B.", "(B)", "b" and "B: note" are option B', () => {
    for (const t of ['B.', '(B)', 'b', 'B', 'B: with a note']) {
      const p = parseAnswer(q(), t);
      expect(p.kind, t).toBe('option');
      expect(p.keys, t).toEqual(['B']);
    }
    expect(parseAnswer(q(), 'B: with a note').text).toMatch(/with a note$/);
  });
});

describe('tier reason is bound to the floor it was written against (FR-607)', () => {
  // R: FR-607
  it('a floor that rises after the reason was written invalidates the reason', () => {
    let s = startSpec({ idea: 'Fix typo in the readme heading text', answerMode: 'human' });
    expect(estimateFloor(s).tier).toBe('none');
    s = setTier(s, 'none', 'tiny fix');
    s = applyAnswer(s, 'f-money', 'C'); // raises the floor
    expect(estimateFloor(s).tier).not.toBe('none');
    expect(approvalBlockers(s).join('\n')).toMatch(/reason was written against floor none/);
    s = setTier(s, 'none', 'rewritten for the new floor');
    expect(approvalBlockers(s).join('\n')).not.toMatch(/reason was written against/);
  });
});

describe('thin allowances (FR-612)', () => {
  const base = () => {
    let s = startSpec({ idea });
    s = applyAnswer(s, 'goal', 'D: ship v1 of the notes');
    s = applyAnswer(s, 'behavior', 'D: the v1 flow shows a list');
    return s;
  };
  // R: FR-612
  it('the ticket must be a real id shape', () => {
    const s = applyAnswer(startSpec({ idea }), 'goal', 'D: ship v1 of the notes');
    for (const bad of ['soon', 'ticket', '123', 'T', 'later']) expect(() => allowThin(s, 'v1', 'owner decided so', bad), bad).toThrow(/ticket/);
    for (const good of ['VAL-123', 'T-910', '#123', 'https://github.com/o/r/issues/5']) expect(allowThin(s, 'v1', 'owner decided so', good).thinAllow).toBeTruthy();
  });
  // R: FR-612, FR-749
  it('--answer covers a single answer; without it one note covers every current occurrence of the word', () => {
    let s = base();
    s = allowThin(s, 'v1', 'owner decided so', 'VAL-1', 'goal');
    expect(thinFindings(s).map((f) => f.where.join())).toEqual(['behavior']);
    s = allowThin(s, 'v1', 'owner decided so', 'VAL-2');
    expect(thinFindings(s)).toEqual([]);
    expect(s.log.at(-1)).toMatchObject({ ev: 'allow-thin', term: 'v1', qids: ['behavior'] });
  });
  // R: FR-612
  it('an allowance lapses when the answer it covered is rewritten', () => {
    let s = allowThin(applyAnswer(startSpec({ idea }), 'goal', 'D: ship v1 of the notes'), 'v1', 'owner decided so', 'VAL-1');
    expect(thinFindings(s)).toEqual([]);
    s = applyAnswer(s, 'goal', 'D: ship v1 of the notes and the search');
    expect(thinFindings(s).map((f) => f.term)).toEqual(['v1']);
  });
});

describe('store safety (FR-606)', () => {
  let root;
  beforeEach(() => { root = mkdtempSync(join(tmpdir(), 'spec-store-')); });
  afterEach(() => rmSync(root, { recursive: true, force: true }));
  // R: FR-606
  it('numbers sort numerically past 999', () => {
    for (const n of ['999-a', '1000-b']) { mkdirSync(join(root, 'specs', n), { recursive: true }); writeFileSync(join(root, 'specs', n, 'state.json'), '{}'); }
    expect(latestSpecDir(root)).toMatch(/1000-b$/);
    expect(createSpecDir(root, 'next one').name).toMatch(/^1001-/);
  });
  // R: FR-606
  it('creates the final directory exclusively and retries the next number on EEXIST', () => {
    const real = mkdirSync;
    let first = true;
    const mkdir = (p, o) => {
      if (first && /\/specs\/001-/.test(p)) { first = false; mkdirSync(p, { recursive: true }); const e = new Error('exists'); e.code = 'EEXIST'; throw e; }
      return real(p, o);
    };
    const { name } = createSpecDir(root, 'race me', { mkdir });
    expect(name).toMatch(/^002-/);
    expect(readdirSync(join(root, 'specs')).sort()).toEqual(['001-race-me', '002-race-me']);
  });
});

describe('model limits (FR-615)', () => {
  // R: FR-615
  it('the Anthropic call carries a timeout signal and gives up when it fires', async () => {
    let signal;
    const fetch = (url, init) => { signal = init.signal; return new Promise((_, rej) => init.signal.addEventListener('abort', () => rej(init.signal.reason))); };
    const m = new AnthropicModel({ apiKey: 'k', fetch, timeoutMs: 20 });
    await expect(m.run('ambition', {})).rejects.toThrow();
    expect(signal).toBeInstanceOf(AbortSignal);
    expect(new AnthropicModel({ apiKey: 'k' }).timeoutFor('ambition')).toBe(90000);
  });

  // R: FR-615
  it('an API error is reduced to the status and a short reason, never the body', async () => {
    const fetch = async () => ({ ok: false, status: 429, text: async () => 'SECRET-BODY-xyz' });
    const m = new AnthropicModel({ apiKey: 'k', fetch });
    const slept = gate.sleep; gate.sleep = async () => {};
    const e = await m.run('ambition', {}).catch((x) => x).finally(() => { gate.sleep = slept; });
    expect(e.message).toMatch(/429/);
    expect(e.message).not.toMatch(/SECRET-BODY/);
  });

  // R: FR-615
  it('autoAnswer stops after max_model_calls and hands the rest to a human', async () => {
    const evidence = { answerable: true, choice: 'A', evidence: GOOD };
    const m = new FakeModel({ 'judgment-answer': () => ({ choice: 'A', rationale: 'r' }), 'evidence-answer': Object.fromEntries(['f-env'].map((id) => [id, evidence])) });
    const s0 = startSpec({ idea, answerMode: 'agent' });
    const r = await autoAnswer(s0, m, { maxCalls: 2, maxCostUsd: 100 });
    expect(m.calls.length).toBe(2);
    expect(r.events.some((e) => e.type === 'budget')).toBe(true);
    expect(r.state.usage.calls).toBe(2);
  });

  // R: FR-615
  it('stops and asks a human when the next call would pass max_cost_usd, estimated from returned usage', async () => {
    const evidence = { answerable: true, choice: 'A', evidence: GOOD };
    const m = new FakeModel({ 'judgment-answer': () => ({ choice: 'A', rationale: 'r' }), 'evidence-answer': Object.fromEntries(['f-env'].map((id) => [id, evidence])) }, { usage: { input_tokens: 10000, output_tokens: 1000 } });
    const s0 = startSpec({ idea, answerMode: 'agent' });
    // $3/Mtok in, $15/Mtok out: 10000 in + 1000 out = $0.045 a call
    const r = await autoAnswer(s0, m, { maxCalls: 60, maxCostUsd: 0.05, pricing: { in: 3, out: 15 } });
    expect(m.calls.filter((c) => c.task === 'judgment-answer').length).toBe(1);
    expect(r.state.usage.usd).toBeCloseTo(0.045, 5);
    expect(r.events.find((e) => e.type === 'budget').message).toMatch(/max_cost_usd/);
  });

  // R: FR-615
  it('the ambition pass respects the cap and fails closed', async () => {
    const m = new FakeModel({ ambition: { proposals: ['a', 'b', 'c', 'd', 'e'] } });
    const s = await runAmbition(startSpec({ idea }), m, { maxCalls: 0, maxCostUsd: 2 });
    expect(m.calls.length).toBe(0);
    expect(s.ambition.status).toBe('failed');
    expect(approvalBlockers(s).join('\n')).toMatch(/ambition pass failed/);
  });

  // R: FR-615
  it('the live spec shows model use', () => {
    const s = { ...startSpec({ idea }), usage: { calls: 3, usd: 0.12, maxCall: 0.05 } };
    expect(renderV2(s)).toMatch(/3 model call/);
  });
});

describe('bring your own model (FR-615)', () => {
  const okFetch = (calls) => async (url, init) => {
    calls.push({ url, init });
    return { ok: true, json: async () => ({ choices: [{ message: { content: 'x {"proposals":["1","2","3","4","5"]}' } }], usage: { prompt_tokens: 7, completion_tokens: 3 } }) };
  };
  const cfg = { model: { provider: 'openai-compatible', base_url: 'https://models.example.com/v1', name: 'deepseek-v4-flash-0731', api_key_env: 'SPEC_CLUSTER_KEY' } };

  // R: FR-615
  it('config selects the openai-compatible provider; the key comes from the env var the config names', async () => {
    const calls = [];
    const { model } = resolveModel({ env: { SPEC_CLUSTER_KEY: 'sk-secret', SPEC_KEY_HOSTS: 'models.example.com' }, config: cfg, fetch: okFetch(calls) });
    expect(model).toBeInstanceOf(OpenAICompatibleModel);
    const out = await model.run('ambition', { idea: 'x' });
    expect(out.proposals).toHaveLength(5);
    expect(calls[0].url).toBe('https://models.example.com/v1/chat/completions');
    expect(JSON.parse(calls[0].init.body).model).toBe('deepseek-v4-flash-0731');
    expect(calls[0].init.headers.authorization).toBe('Bearer sk-secret');
    expect(model.lastUsage).toEqual({ input_tokens: 7, output_tokens: 3 });
  });

  // R: FR-615
  it('SPEC_BASE_URL overrides base_url, and no key header is sent when no key is configured', async () => {
    const calls = [];
    const { model } = resolveModel({ env: { SPEC_BASE_URL: 'http://other:1/v1/' }, config: { model: { provider: 'openai-compatible', name: 'n' } }, fetch: okFetch(calls) });
    await model.run('ambition', {});
    expect(calls[0].url).toBe('http://other:1/v1/chat/completions');
    expect(calls[0].init.headers.authorization).toBeUndefined();
  });

  // R: FR-615
  it('an openai-compatible config with no base_url refuses loudly, not silently', () => {
    expect(() => resolveModel({ env: {}, config: { model: { provider: 'openai-compatible', name: 'n' } } })).toThrow(/base_url/);
  });

  // R: FR-615
  it('the openai-compatible call times out through an abort signal', async () => {
    const fetch = (u, init) => new Promise((_, rej) => init.signal.addEventListener('abort', () => rej(init.signal.reason)));
    const m = new OpenAICompatibleModel({ baseUrl: 'http://x/v1', name: 'n', fetch, timeoutMs: 20 });
    await expect(m.run('ambition', {})).rejects.toThrow();
    expect(new OpenAICompatibleModel({ baseUrl: 'https://x.example.com/v1', name: 'n' }).timeoutFor('ambition')).toBe(90000); // a paid API keeps 90 s; a bare host name is one of ours (FR-2070)
  });

  // R: FR-615
  it('no key and no body appear in an error message, for either provider', async () => {
    const fetch = async () => ({ ok: false, status: 401, text: async () => 'bad key sk-secret' });
    const a = await new AnthropicModel({ apiKey: 'sk-secret', fetch }).run('ambition', {}).catch((e) => e);
    const o = await new OpenAICompatibleModel({ baseUrl: 'http://x/v1', name: 'n', apiKey: 'sk-secret', fetch }).run('ambition', {}).catch((e) => e);
    for (const e of [a, o]) { expect(e.message).toMatch(/401/); expect(e.message).not.toMatch(/sk-secret/); }
  });

  // R: FR-615
  it('the Anthropic default is claude-fable-5-2 and SPEC_MODEL overrides it', () => {
    const saved = process.env.SPEC_MODEL;
    delete process.env.SPEC_MODEL;
    expect(new AnthropicModel({ apiKey: 'k' }).model).toBe('claude-fable-5-2');
    process.env.SPEC_MODEL = 'other-model';
    expect(new AnthropicModel({ apiKey: 'k' }).model).toBe('other-model');
    if (saved === undefined) delete process.env.SPEC_MODEL; else process.env.SPEC_MODEL = saved;
  });
});
