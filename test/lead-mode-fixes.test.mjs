// R: FR-2010
// R: FR-2020
// R: FR-2030
// R: FR-2040
// R: FR-2050
// Five findings from the first real lead-mode run (CLI, through the gate, fresh repo, "Laureline go-live"):
//   1 env-only config ran with no model, silently        2 the CLI path lists many questions in lead mode
//   3 `spec answer` took over 60 s (a redraw and a review per answer)   4 a one-time task got the running-system checklist
//   5 lead mode had no repo in view, so it invented premises
import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { mkdtempSync, rmSync, readFileSync, readdirSync, writeFileSync, realpathSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { spawnSync, execFileSync } from 'node:child_process';
import { main } from '../src/discover/spec-cli.mjs';
import { FakeModel, resolveModel, OpenAICompatibleModel } from '../src/discover/model.mjs';
import { v2Questions } from '../src/discover/v2.mjs';
import { SCRIPT } from './fixtures/v2-scenario.mjs';

const CLI = resolve(import.meta.dirname, '../src/discover/spec-cli.mjs');
const LAURELINE = 'Laureline go-live: launch the Laureline booking site to production once, cut over from the old site, with a rollback and a check that it works';
const ONGOING = 'Run the Laureline booking site every day: take bookings, send reminders each morning and keep it up';

const comp = (id, label, kind) => ({ id, label, kind, assumed: false, new: true });
const G = {
  components: [comp('site', 'booking site', 'screen'), comp('api', 'booking api', 'service'), comp('db', 'booking database', 'database'), comp('mail', 'mail provider', 'outside_service'), comp('cron', 'reminder timer', 'schedule')],
  edges: [['site', 'api'], ['api', 'db'], ['api', 'mail'], ['cron', 'api']],
};
let n = 0;
const WORDS = ['Where do cancellations land', 'Who audits payment retries', 'Which region stores receipts', 'How long do holds last', 'What triggers a refund alert', 'Who owns outage paging'];
const TAGS = ['alpha', 'bravo', 'charlie', 'delta', 'echo', 'foxtrot'];
const nextQ = () => { n += 1; return { question: `${WORDS[n % 6]} for launch ${TAGS[n % 6]} number ${n}?`, why: 'the go-live date is open', piece: 'site', covers: [], options: [{ text: 'Monday' }, { text: 'Friday' }, { text: 'Weekend' }], recommended: 'A', reason: 'quiet day' }; };
const script = () => ({ ...SCRIPT, 'arch-draft': G, 'next-question': nextQ, 'review-suggest': { suggestions: [] } });
const mk = () => new FakeModel(script());
const calls = (m, task) => m.calls.filter((c) => c.task === task).length;

let root; let tmp;
beforeEach(() => { n = 0; tmp = realpathSync(mkdtempSync(join(tmpdir(), 'leadfix-'))); root = tmp; });
afterEach(() => { rmSync(tmp, { recursive: true, force: true }); });

async function spec(args, model, env = {}, extra = {}) {
  const out = [];
  const code = await main(['--root', root, ...args], { cwd: root, env, model, out: (s) => out.push(String(s)), err: (s) => out.push(String(s)), ...extra });
  return { code, text: out.join('\n') };
}
const dir = () => join(root, 'specs', readdirSync(join(root, 'specs'))[0]);
const state = () => JSON.parse(readFileSync(join(dir(), 'state.json'), 'utf8'));
const required = (st) => v2Questions(st).filter((q) => q.required);
const START = (idea) => ['start', idea, '--mode', 'lead', '--stakes', 'internal', '--reason', 'internal tool'];

// ---------------------------------------------------------------- finding 1
describe('finding 1: a base_url means openai-compatible; no model while one was meant fails loudly', () => {
  it('SPEC_BASE_URL + SPEC_MODEL with no provider resolves to an openai-compatible model', () => {
    const r = resolveModel({ env: { SPEC_BASE_URL: 'http://localhost:9/v1', SPEC_MODEL: 'laureline-1' }, config: {} });
    expect(r.model).toBeInstanceOf(OpenAICompatibleModel);
    expect(r.model.name).toBe('laureline-1');
    expect(r.model.baseUrl).toBe('http://localhost:9/v1');
  });

  it('a base_url in the file with no provider resolves the same way', () => {
    const r = resolveModel({ env: {}, config: { model: { base_url: 'http://localhost:9/v1', name: 'laureline-1' } } });
    expect(r.model).toBeInstanceOf(OpenAICompatibleModel);
  });

  it('a model name with nothing that can run it throws, naming the missing key', () => {
    expect(() => resolveModel({ env: { SPEC_MODEL: 'laureline-1' }, config: {} })).toThrow(/ANTHROPIC_API_KEY/);
  });

  it('the CLI fails loudly (exit not 0, key named) instead of printing "no model configured"', async () => {
    const r = await spec(START(LAURELINE), null, { SPEC_MODEL: 'laureline-1' });
    expect(r.code).not.toBe(0);
    expect(r.text).toMatch(/ANTHROPIC_API_KEY/);
    expect(r.text).not.toMatch(/no model configured/);
  });

  it('a deliberately broken config (an openai-compatible block with no address) fails loudly, naming base_url', async () => {
    writeFileSync(join(root, 'spec.config.json'), JSON.stringify({ model: { provider: 'openai-compatible', name: 'laureline-1' } }));
    const r = await spec(START(LAURELINE), null, {});
    expect(r.code).not.toBe(0);
    expect(r.text).toMatch(/base_url/);
  });

  it('nothing configured at all stays the quiet, documented skip', () => {
    const r = resolveModel({ env: {}, config: {} });
    expect(r.model).toBeNull();
    expect(r.note).toMatch(/no model configured/);
  });

  it('`spec config check` shows the resolved provider and where it came from', async () => {
    const r = await spec(['config', 'check'], null, { SPEC_BASE_URL: 'http://localhost:9/v1', SPEC_MODEL: 'laureline-1' });
    const line = r.text.split('\n').find((l) => l.startsWith('model.provider '));
    expect(line).toMatch(/"openai-compatible"\s+\[default: openai-compatible because SPEC_BASE_URL is set\]/);
    writeFileSync(join(root, 'spec.config.json'), JSON.stringify({ model: { provider: 'anthropic' } }));
    const f = await spec(['config', 'check'], null, {});
    expect(f.text.split('\n').find((l) => l.startsWith('model.provider '))).toMatch(/"anthropic"\s+\[file\]/);
  });
});

// ---------------------------------------------------------------- finding 2
describe('finding 2: a real CLI process in lead mode lists several questions and the batch hint', () => {
  it('node src/discover/spec-cli.mjs start + next prints a list and the batch hint', () => {
    const fake = join(tmp, 'fake.json');
    writeFileSync(fake, JSON.stringify({ ...SCRIPT, 'arch-draft': G, 'next-question': { question: 'Which launch window suits the studio best this week?', why: 'the go-live date is open', piece: 'site', covers: [], options: [{ text: 'Monday' }, { text: 'Friday' }, { text: 'Weekend' }], recommended: 'A', reason: 'quiet day' }, 'review-suggest': { suggestions: [] } }));
    const env = { ...process.env, SPEC_FAKE_MODEL: fake, SPEC_ANSWER_MODE: '', SPEC_BASE_URL: '', SPEC_MODEL: '' };
    const run = (args) => spawnSync('node', [CLI, '--root', root, ...args], { cwd: root, env, encoding: 'utf8', timeout: 60000 });
    const s = run(START(LAURELINE));
    expect(s.status, s.stderr).toBe(0);
    const r = run(['next']);
    expect(r.status, r.stderr).toBe(0);
    const ids = [...r.stdout.matchAll(/^\[([^\]\s]+)\] /gm)].map((x) => x[1]);
    expect(ids.length).toBeGreaterThan(5);
    expect(r.stdout).toMatch(/open questions \(answer them all in one call\)/);
    expect(r.stdout).toMatch(/spec answer --batch/);
  });
});

// ---------------------------------------------------------------- finding 3
describe('finding 3: `spec answer` records instantly; the model work runs once, at the next `spec next`', () => {
  const T = ['arch-draft', 'review-suggest', 'next-question'];
  const startLead = async (m) => { await spec(START(LAURELINE), m); return m; };

  it('a single answer makes 0 model calls and returns in under a second', async () => {
    const m = await startLead(mk());
    const before = m.calls.length;
    const t0 = Date.now();
    const r = await spec(['answer', 'goal', 'D: take bookings on the new site', '--by', 'agent', '--reason', 'from the brief'], m);
    expect(r.code).toBe(0);
    expect(m.calls.length - before).toBe(0);
    expect(Date.now() - t0).toBeLessThan(1000);
    expect(state().answers.goal).toMatch(/take bookings/);
  });

  it('a batch of answers makes 0 model calls; the next `next` makes exactly 1 redraw, 1 review and 1 next-question call', async () => {
    const m = await startLead(mk());
    const listed = (await spec(['next'], m)).text.match(/^\[([^\]\s]+)\] /gm).map((x) => x.slice(1, x.indexOf(']'))).slice(0, 8);
    expect(listed.length).toBe(8);
    const f = join(root, 'b.json');
    writeFileSync(f, JSON.stringify(listed.map((id) => ({ id, answer: 'recommended', reason: 'decided by the lead agent' }))));
    const base = Object.fromEntries(T.map((t) => [t, calls(m, t)]));
    const total = m.calls.length;
    const r = await spec(['answer', '--batch', f, '--by', 'agent'], m);
    expect(r.code).toBe(0);
    expect(m.calls.length).toBe(total); // no model call at all
    const nx = await spec(['next'], m);
    expect(nx.code).toBe(0);
    for (const t of T) expect(calls(m, t) - base[t], t).toBe(1);
    // asking again with nothing new recorded repeats none of the three
    const again = Object.fromEntries(T.map((t) => [t, calls(m, t)]));
    await spec(['next'], m);
    for (const t of T) expect(calls(m, t), t).toBe(again[t]);
  });

  it('two single answers still cost one round of model work at the next `next`', async () => {
    const m = await startLead(mk());
    const base = Object.fromEntries(T.map((t) => [t, calls(m, t)]));
    const waiting = state().pendingFollowUps.map((f) => f.id); // the model's own question is waiting; answering it lets the next one be asked
    await spec(['answer', waiting[0], 'recommended', '--by', 'agent', '--reason', 'brief'], m);
    await spec(['answer', 'who', 'D: studio staff', '--by', 'agent', '--reason', 'brief'], m);
    for (const t of T) expect(calls(m, t) - base[t], t).toBe(0);
    await spec(['next'], m);
    for (const t of T) expect(calls(m, t) - base[t], t).toBe(1);
  });

  it('a malformed or refused answer errors instantly with no model call', async () => {
    const m = await startLead(mk());
    const total = m.calls.length;
    const t0 = Date.now();
    const unknown = await spec(['answer', 'no-such-question', 'A', '--by', 'agent', '--reason', 'x'], m);
    const noReason = await spec(['answer', 'goal', 'A', '--by', 'agent'], m);
    expect(unknown.code).not.toBe(0);
    expect(noReason.code).not.toBe(0);
    expect(m.calls.length).toBe(total);
    expect(Date.now() - t0).toBeLessThan(1000);
  });

  it('between an answer and the next `next`, status shows the new answer and the blockers; the graph and next question wait', async () => {
    const m = await startLead(mk());
    const st0 = (await spec(['status'], m)).text.match(/required questions answered: (\d+)\/(\d+)/);
    await spec(['answer', 'goal', 'D: take bookings', '--by', 'agent', '--reason', 'brief'], m);
    const st1 = (await spec(['status'], m)).text;
    expect(Number(st1.match(/required questions answered: (\d+)\//)[1])).toBe(Number(st0[1]) + 1);
    expect(st1).not.toMatch(/unanswered: goal/);
    expect(state().pendingWork).toBeTruthy(); // the model work is owed, and recorded as owed
    await spec(['next'], m);
    expect(state().pendingWork).toBeFalsy();
  });
});

// ---------------------------------------------------------------- finding 4
describe('finding 4: a one-off task is not asked how to run a system day to day', () => {
  const OPERATE = [/^shape:runs-it$/, /^shape:[^:]+:schedule:/, /^shape:[^:]+:service:(supervised|health)$/];
  const operateIds = (st) => required(st).map((q) => q.id).filter((id) => OPERATE.some((re) => re.test(id)));

  it('the idea sets the recommended answer of the scope question, and a spec with scope unanswered is asked the full checklist', async () => {
    const m = mk();
    await spec(START(LAURELINE), m);
    const q = required(state()).find((x) => x.id === 'f-scope');
    expect(q).toBeTruthy();
    expect(q.recommended).toBe('A'); // one-off
    expect(q.prompt).toMatch(/one-off/i);
    expect(operateIds(state()).length).toBeGreaterThan(0);
  });

  it('a one-off answer drops the operate-it questions and shrinks the required count; rollback and verification stay', async () => {
    const m = mk();
    await spec(START(LAURELINE), m);
    const full = required(state());
    await spec(['answer', 'f-scope', 'A', '--by', 'agent', '--reason', 'a launch done once'], m);
    await spec(['next'], m);
    const small = required(state());
    expect(operateIds(state())).toEqual([]);
    expect(small.length).toBeLessThan(full.length);
    const ids = small.map((q) => q.id);
    expect(ids).toContain('f-failure'); // rollback
    expect(ids).toContain('f-done'); // verification
    expect(ids.some((id) => /^shape:booking-database|^shape:db:database:/.test(id) || /:database:/.test(id))).toBe(true);
    console.log(`LAURELINE required count: ongoing ${full.length} -> one-off ${small.length}`);
  });

  it('an ongoing idea (or an ongoing answer) is unchanged', async () => {
    const m = mk();
    await spec(START(ONGOING), m);
    const q = required(state()).find((x) => x.id === 'f-scope');
    expect(q.recommended).toBe('B');
    const before = required(state()).map((x) => x.id);
    await spec(['answer', 'f-scope', 'B', '--by', 'agent', '--reason', 'it keeps running'], m);
    const after = required(state()).map((x) => x.id);
    expect(after).toEqual(before);
    expect(operateIds(state()).length).toBeGreaterThan(0);
  });
});

// ---------------------------------------------------------------- finding 5
describe('finding 5: lead mode sees the repo it runs in', () => {
  const gitRepo = () => {
    execFileSync('git', ['init', '-q', root]);
    return root;
  };
  const line = (text, p) => text.split('\n').find((l) => l.startsWith(`${p} `));

  it('with no evidence_roots configured, lead mode defaults to the cwd repo root and says so', async () => {
    gitRepo();
    const r = await spec(['config', 'check'], null, { SPEC_ANSWER_MODE: 'lead' });
    expect(line(r.text, 'evidence_roots')).toContain(`[default: cwd repo ${root}]`);
    expect(line(r.text, 'evidence_roots')).toContain(JSON.stringify(root));
  });

  it('the same default holds when the file sets answer_mode lead', async () => {
    gitRepo();
    writeFileSync(join(root, 'spec.config.json'), JSON.stringify({ answer_mode: 'lead' }));
    const r = await spec(['config', 'check'], null, {});
    expect(line(r.text, 'evidence_roots')).toContain(`[default: cwd repo ${root}]`);
  });

  it('human mode is unchanged: nothing is added', async () => {
    gitRepo();
    const r = await spec(['config', 'check'], null, {});
    expect(line(r.text, 'evidence_roots')).toMatch(/\[\]\s+\[default\]/);
  });

  it('an explicit evidence_roots wins over the default', async () => {
    gitRepo();
    writeFileSync(join(root, 'spec.config.json'), JSON.stringify({ answer_mode: 'lead', evidence_roots: ['docs'] }));
    const r = await spec(['config', 'check'], null, {});
    expect(line(r.text, 'evidence_roots')).toMatch(/\["docs"\]\s+\[file\]/);
  });

  it('outside a git repo there is no default', async () => {
    const r = await spec(['config', 'check'], null, { SPEC_ANSWER_MODE: 'lead' });
    expect(line(r.text, 'evidence_roots')).toMatch(/\[\]\s+\[default\]/);
  });
});
