import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { mkdtempSync, rmSync, readFileSync, readdirSync, existsSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { main } from '../src/discover/spec-cli.mjs';
import { FakeModel, SYSTEM_PROMPTS } from '../src/discover/model.mjs';
import { createSpecDir, saveState } from '../src/discover/store.mjs';
import { SCRIPT, IDEA, completeSpec } from './fixtures/v2-scenario.mjs';
import { PLAN } from './fixtures/v2-plan.mjs';

// Reviews and the Done button (Eric 2026-12-16): the AI suggests the reviews the project needs, with a
// reason, as the graph changes; a menu runs any review by hand; each review is ONE pass, never a loop;
// Done is a button the person or the lead agent presses, which approves (a named person) and drafts the plan.
const G = { components: [{ id: 'web', label: 'next.js site', assumed: true }, { id: 'pay', label: 'stripe', assumed: true }], edges: [['web', 'pay']] };
const SUGGEST = { suggestions: [{ kind: 'security', reason: 'payments and customer texts are in the graph' }, { kind: 'nonsense', reason: 'x' }] };
const REVIEW = { findings: [
  { piece: 'pay', decision: 'accept', answer: 'Stripe Checkout keeps card data off our servers' },
  { piece: 'pay', decision: 'add-question', answer: 'webhooks need signature checks', question: 'Who verifies the Stripe webhook signature, and where is the secret kept?' },
] };

let root;
beforeEach(() => { root = mkdtempSync(join(tmpdir(), 'rev-')); });
afterEach(() => { rmSync(root, { recursive: true, force: true }); });
async function spec(args, model, extra = {}) {
  const out = [];
  const code = await main(['--root', root, ...args], { cwd: root, env: {}, model, out: (s) => out.push(s), err: (s) => out.push(s), ...extra });
  return { code, text: out.join('\n') };
}
const dir = () => join(root, 'specs', readdirSync(join(root, 'specs'))[0]);
const read = (f) => JSON.parse(readFileSync(join(dir(), f), 'utf8'));
const mk = (extra = {}) => new FakeModel({ ...SCRIPT, plan: PLAN, 'arch-draft': () => G, 'review-suggest': () => SUGGEST, review: () => REVIEW, ...extra });

describe('reviews (FR-726..728)', () => {
  // R: FR-726
  it('when the graph changes the AI suggests reviews with a reason; unknown kinds are dropped; spec reviews shows suggestions and the menu', async () => {
    const m = mk();
    await spec(['start', IDEA, '--stakes', 'customer'], m);
    const st = read('state.json');
    expect(st.reviews.suggested.map((s) => s.kind)).toEqual(['security']);
    expect(st.reviews.suggested[0].reason).toMatch(/payments/);
    const r = await spec(['reviews'], m);
    expect(r.text).toMatch(/Suggested: security, because payments/);
    expect(r.text).toMatch(/Menu: security, cost, lock-in, outage, think-bigger/);
    expect(SYSTEM_PROMPTS['review-suggest']).toMatch(/suggestions/);
  });

  // R: FR-727
  it('spec review <kind> runs ONE pass: a question it opens is asked next, the chat gets a summary, a version is saved', async () => {
    const m = mk();
    await spec(['start', IDEA, '--stakes', 'customer'], m);
    const before = m.calls.filter((c) => c.task === 'review').length;
    const r = await spec(['review', 'security'], m);
    expect(r.code).toBe(0);
    expect(m.calls.filter((c) => c.task === 'review').length).toBe(before + 1);
    const st = read('state.json');
    expect(st.reviews.run.map((x) => x.kind)).toEqual(['security']);
    expect(st.reviews.suggested.map((s) => s.kind)).not.toContain('security');
    expect(st.chat.at(-1).text).toMatch(/Security review/);
    expect((await spec(['latest'], m)).text).toMatch(/Who verifies the Stripe webhook signature/);
    const vs = readdirSync(join(dir(), 'versions')).sort();
    expect(read(`versions/${vs.at(-1)}`).trigger).toBe('review security');
    expect(SYSTEM_PROMPTS.review).toMatch(/findings/);
  });

  // R: FR-727
  it('an unknown review kind is refused and nothing runs', async () => {
    const m = mk();
    await spec(['start', IDEA, '--stakes', 'customer'], m);
    const r = await spec(['review', 'vibes'], m);
    expect(r.code).toBe(2);
    expect(m.calls.filter((c) => c.task === 'review').length).toBe(0);
  });
});

describe('the Done button (FR-729, FR-730)', () => {
  // R: FR-729
  it('Done with something still open lists what blocks and approves nothing', async () => {
    const m = mk();
    await spec(['start', IDEA, '--stakes', 'customer'], m);
    const r = await spec(['done', '--by', 'Eric'], m);
    expect(r.code).toBe(1);
    expect(r.text).toMatch(/Not done yet/);
    expect(read('state.json').approved).toBe(false);
  });

  // R: FR-729
  it('Done on a spec with nothing open approves it as the named person and drafts the build plan', async () => {
    const m = mk();
    const { dir: d } = createSpecDir(root, IDEA);
    saveState(d, await completeSpec());
    const r = await spec(['done', '--by', 'Eric'], m);
    expect(r.text).toMatch(/Done\. Approved by Eric/);
    expect(r.code).toBe(0);
    expect(read('state.json').approved).toBe(true);
    expect(existsSync(join(dir(), 'plan.md'))).toBe(true);
    expect(m.calls.some((c) => c.task === 'stack-challenge')).toBe(false); // no endless stack loop: reviews replace it
  });

  // R: FR-730
  it('the lead agent may press Done only in agent mode', async () => {
    const m = mk();
    await spec(['start', IDEA, '--stakes', 'customer'], m);
    const r = await spec(['done'], m, { forcedBy: 'agent' });
    expect(r.code).toBe(1);
    expect(r.text).toMatch(/agent may not/);
  });
});

describe('dashboard reviews and Done (FR-726..729)', async () => {
  const { startDashboard } = await import('../src/dashboard/server.mjs');
  const { makeRepo, req, authed } = await import('./helpers/dash-fixture.mjs');
  // R: FR-728
  it('the view carries suggestions, the menu and the run list; POST /api/review runs one pass; POST /api/done refuses with the blockers', async () => {
    const model = mk({ 'next-question': () => null });
    const repo = makeRepo({ mode: 'human' });
    const d = await startDashboard({ root: repo.root, specDir: repo.dir, as: 'Eric', config: {}, env: {}, model });
    try {
      let v = await (await req(d.port, { method: 'POST', path: '/api/answer', headers: authed(d), body: { qid: 'fullScope', input: 'C' } })).json();
      expect(v.reviews.menu.map((m) => m.label)).toEqual(['security', 'cost', 'lock-in', 'outage', 'think-bigger']);
      expect(v.reviews.suggested.map((x) => x.kind)).toEqual(['security']);
      v = await (await req(d.port, { method: 'POST', path: '/api/review', headers: authed(d), body: { kind: 'security' } })).json();
      expect(v.reviews.run.map((x) => x.kind)).toEqual(['security']);
      expect(v.question.id).toMatch(/^rv-q/);
      const bad = await req(d.port, { method: 'POST', path: '/api/review', headers: authed(d), body: { kind: 'vibes' } });
      expect(bad.status).toBe(400);
      const done = await (await req(d.port, { method: 'POST', path: '/api/done', headers: authed(d), body: {} })).json();
      expect(done.approved).toBe(false);
      expect(done.doneRefused.length).toBeGreaterThan(0);
    } finally { await d.close(); }
  });
});
