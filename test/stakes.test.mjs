import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { mkdtempSync, rmSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { main } from '../src/discover/spec-cli.mjs';
import { FakeModel, SYSTEM_PROMPTS } from '../src/discover/model.mjs';
import { startSpec, applyAnswer, nextItem, v2Questions, approvalBlockers, renderV2 } from '../src/discover/v2.mjs';
import { runReview, rerunReviews } from '../src/discover/reviews.mjs';
import { runStack } from '../src/discover/stack.mjs';
import { draftPlan } from '../src/discover/plan.mjs';
import { screenProposal, effectiveStakes, STAKES_RULES } from '../src/discover/stakes.mjs';
import { buildView } from '../src/dashboard/view.mjs';
import { SCRIPT, IDEA, completeSpec } from './fixtures/v2-scenario.mjs';
import { planModel, approvedSpec } from './fixtures/v2-plan.mjs';

// Spec 007 B3: the stakes dial and the never-lock-out rule.
const withStakes = (level, idea = 'a small tool for our own team') => applyAnswer(startSpec({ idea, askStakes: true }), 'f-stakes', { internal: 'A', customer: 'B', sensitive: 'C' }[level], { by: 'human' });
const finding = (question, answer = 'a gap') => ({ piece: 'web', decision: 'add-question', answer, question });
const reviewOf = (findings) => new FakeModel({ review: () => ({ findings }) });
const questionsOf = (st) => st.pendingFollowUps.filter((f) => f.id.startsWith('rv-q')).map((f) => f.prompt);

let root;
beforeEach(() => { root = mkdtempSync(join(tmpdir(), 'stk-')); });
afterEach(() => { rmSync(root, { recursive: true, force: true }); });
async function spec(args, model, extra = {}) {
  const out = [];
  const code = await main(['--root', root, ...args], { cwd: root, env: {}, model, out: (s) => out.push(s), err: (s) => out.push(s), ...extra });
  return { code, text: out.join('\n') };
}
const dir = () => join(root, 'specs', readdirSync(join(root, 'specs'))[0]);
const read = (f) => JSON.parse(readFileSync(join(dir(), f), 'utf8'));

describe('the stakes question and dial (FR-770)', () => {
  // R: FR-770
  it('"What is at stake?" is the first question of a started spec, with three options, and the answer is stored', async () => {
    const r = await spec(['start', IDEA, '--mode', 'human'], null);
    expect(r.code).toBe(0);
    expect(r.text).toMatch(/\[f-stakes\] What is at stake/);
    expect(r.text).toMatch(/Internal/);
    expect(r.text).toMatch(/Customer-facing/);
    expect(r.text).toMatch(/Money, health or personal data/);
    expect(await spec(['answer', 'f-stakes', 'C'], null)).toMatchObject({ code: 0 });
    expect(read('state.json').stakes).toBe('sensitive');
    expect((await spec(['stakes'], null)).text).toMatch(/sensitive/);
  });

  // R: FR-770
  it('it comes before the AI question and before "who runs it", even once a graph exists', async () => {
    const G = { components: [{ id: 'web', kind: 'service', label: 'site', assumed: true, why: 'page', alternative: 'x' }], edges: [] };
    const m = new FakeModel({ ...SCRIPT, 'arch-draft': () => G, 'next-question': () => ({ question: 'How should deposits work?', why: 'x', piece: 'web', covers: [], options: [{ text: 'a' }, { text: 'b' }, { text: 'c' }], recommended: 'A', reason: 'r' }) });
    const r = await spec(['start', IDEA, '--mode', 'human'], m);
    expect(r.text).toMatch(/\[f-stakes\]/);
    expect(read('state.json').pendingFollowUps.length).toBeGreaterThan(0); // the AI question exists but waits
    await spec(['answer', 'f-stakes', 'B'], m);
    expect((await spec(['next'], m)).text).not.toMatch(/\[f-stakes\]/);
  });

  // R: FR-770
  it('the level is in the dashboard header and can be changed', () => {
    const s = withStakes('internal');
    expect(nextItem(startSpec({ idea: 'x', askStakes: true })).q.id).toBe('f-stakes');
    const v = buildView({ root, dir: root, state: s, config: {}, human: 'e', arch: {}, rows: [] });
    expect(v.header.stakes).toBe('internal');
    expect(v.header.stakesChoices.map((c) => c.key)).toEqual(['internal', 'customer', 'sensitive']);
    const s2 = applyAnswer(s, 'f-stakes', 'C', { by: 'human' });
    expect(s2.stakes).toBe('sensitive');
  });

  // R: FR-770
  it('changing the level withdraws approval and re-runs the review rounds that had run', async () => {
    let s = withStakes('customer');
    const m = new FakeModel({ review: (i) => ({ findings: [{ piece: 'web', decision: 'accept', answer: `fine at ${i.stakes}` }] }) });
    s = (await runReview(s, 'security', { model: m })).state;
    s = (await runReview(s, 'outage', { model: m })).state;
    s = { ...s, approved: true, approvedBy: 'e', approvedOn: '2026-12-17' };
    s = applyAnswer(s, 'f-stakes', 'C', { by: 'human' });
    expect(s.approved).toBe(false);
    expect(s.reviews.rerun.sort()).toEqual(['outage', 'security']);
    expect(s.reviews.run).toEqual([]);
    const before = m.calls.length;
    const r = await rerunReviews(s, { model: m });
    expect(m.calls.length - before).toBe(2);
    expect(m.calls.slice(before).every((c) => c.input.stakes === 'sensitive')).toBe(true);
    expect(r.state.reviews.run.map((x) => x.kind).sort()).toEqual(['outage', 'security']);
    expect(r.state.reviews.rerun).toEqual([]);
  });
});

describe('the level sets what the review rounds may propose (FR-771)', () => {
  const AUDIT = 'Should every change to a customer record be written to an audit trail?';
  // A model that does what the prompt rules say, plus the things a careless model proposes anyway.
  const careless = new FakeModel({ review: (i) => ({ findings: [
    finding('Should backups use Object Lock so nobody can ever delete them?'),
    finding('Should every service talk over mutual TLS?'),
    finding('Should the release manifest be signed and verified on every start?'),
    ...(i.stakes === 'sensitive' ? [finding(AUDIT)] : [finding('Where is the API key kept? (vault name only)')]),
  ] }) });

  // R: FR-771
  it('on an internal-stakes fixture the review proposes no undeletable backups, mutual TLS or signed manifests', async () => {
    const r = await runReview(withStakes('internal'), 'security', { model: careless });
    const qs = questionsOf(r.state).join('\n');
    expect(qs).not.toMatch(/Object Lock|mutual TLS|signed|audit trail/i);
    expect(qs).toMatch(/vault name/);
    const kinds = (r.state.autoCuts || []).map((c) => c.kind).sort();
    expect(kinds).toEqual(['optional', 'optional', 'refused']);
  });

  // R: FR-771
  it('on a money-stakes fixture the review does propose an audit trail', async () => {
    const r = await runReview(withStakes('sensitive'), 'security', { model: careless });
    expect(questionsOf(r.state).join('\n')).toMatch(/audit trail/);
    expect(STAKES_RULES.sensitive).toMatch(/audit trail/);
    expect(STAKES_RULES.internal).not.toMatch(/Do NOT propose.*audit trail.*\bmust\b/);
  });

  // R: FR-771
  it('every review and challenge prompt carries the level, and the prompts say to stay inside it', () => {
    expect(SYSTEM_PROMPTS.review).toMatch(/stakes/);
    expect(SYSTEM_PROMPTS['stack-challenge']).toMatch(/stakes/);
    expect(SYSTEM_PROMPTS['review-suggest']).toMatch(/stakes/);
    expect(effectiveStakes(startSpec({ idea: 'x' }))).toBe('customer');
  });

  // R: FR-771
  it('a stack challenge that swaps in mutual TLS for an internal tool keeps the component and records an optional cut', async () => {
    const m = planModel({ challenge: (i) => ({ answers: ['security', 'price', 'lockin', 'down', 'final-form'].map((q) => (q === 'security'
      ? { q, answer: 'tighten transport', decision: 'change', replacement: { ...i.component, tool: 'envoy with mutual TLS', reason: 'service identity everywhere' } }
      : { q, answer: 'fine', decision: 'accept' })) }) });
    const base = await approvedSpec();
    const internal = { ...base, stakes: 'internal' };
    const { state } = await draftPlan(internal, m);
    const tool0 = state.plan.components[0].tool;
    const r = await runStack(state, m);
    expect(r.state.plan.components[0].tool).toBe(tool0);
    expect((r.state.autoCuts || []).some((c) => c.kind === 'optional' && /mutual TLS/.test(c.what))).toBe(true);
  });
});

describe('the never-lock-out rule is code, at every level (FR-772)', () => {
  const LOCKERS = [
    'Turn on S3 Object Lock in compliance mode for all backups.',
    'Make the backup bucket immutable so nobody can delete anything.',
    'Rotate the signing key and destroy the old key immediately, with no way to roll back.',
    'Set a deny-all firewall on the shared host and allow nothing in.',
  ];

  // R: FR-772
  it('a proposal that could lock an operator out is refused at every level', () => {
    for (const level of ['internal', 'customer', 'sensitive']) {
      const s = withStakes(level);
      for (const t of LOCKERS) expect(screenProposal(s, t).verdict, `${level}: ${t}`).toBe('refuse');
    }
  });

  // R: FR-772
  it('a review round drops it even when the model proposes it at the highest level, and records why', async () => {
    const r = await runReview(withStakes('sensitive'), 'outage', { model: reviewOf(LOCKERS.map((q) => finding(q))) });
    expect(questionsOf(r.state)).toEqual([]);
    expect(r.state.autoCuts).toHaveLength(LOCKERS.length);
    expect(r.state.autoCuts.every((c) => c.kind === 'refused' && /operator|undo|cut/i.test(c.why))).toBe(true);
    expect(r.state.log.some((e) => e.ev === 'proposal-refused')).toBe(true);
  });

  // R: FR-772
  it('unless the person explicitly asked for it in the idea or their own answers', () => {
    const asked = withStakes('sensitive', 'Backups must use Object Lock because our auditor requires write-once storage');
    expect(screenProposal(asked, LOCKERS[0]).verdict).toBe('ok');
    expect(screenProposal(asked, LOCKERS[3]).verdict).toBe('refuse'); // asking for one thing does not unlock another
    // a human answer that says it counts; an agent's, or a review follow-up, does not
    let s = withStakes('customer');
    s = applyAnswer(s, 'goal', 'D: Keep every backup undeletable with Object Lock for seven years.', { by: 'human' });
    expect(screenProposal(s, LOCKERS[0]).verdict).toBe('ok');
  });

  // R: FR-772
  it('ordinary proposals pass: authentication, rate limits, backups with a restore test', () => {
    const s = withStakes('customer');
    expect(screenProposal(s, 'Add login, rate limits, and nightly backups with a monthly restore test.').verdict).toBe('ok');
    expect(screenProposal(s, 'Rotate the key every 90 days, keeping the old key valid for a week.').verdict).toBe('ok');
  });
});
