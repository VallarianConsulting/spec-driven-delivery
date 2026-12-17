import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { mkdtempSync, rmSync, readFileSync, readdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { main } from '../src/discover/spec-cli.mjs';
import { FakeModel, SYSTEM_PROMPTS } from '../src/discover/model.mjs';
import { SCRIPT, IDEA } from './fixtures/v2-scenario.mjs';

// Step 3 of graph-first (Eric 2026-12-16): the spec model writes its own next question from the graph
// and the written spec; the old fixed questions become a background checklist; answering an AI question
// that settles a checklist item ticks it off automatically, and the spec says which question covered it.
const G = { components: [{ id: 'web', kind: 'service', label: 'next.js site', assumed: true, why: 'web page', alternative: 'remix' }, { id: 'pay', kind: 'service', label: 'stripe', assumed: true, why: 'deposit', alternative: 'square' }], edges: [['web', 'pay']] };
const AIQ = {
  question: 'I assumed Stripe takes the deposit. How should deposits work?',
  why: 'payments is assumed and money is unsettled', piece: 'pay', covers: ['f-money'],
  options: [{ text: 'Keep Stripe: a fixed deposit at booking' }, { text: 'Use Square, which the groomer already has' }, { text: 'No deposit: pay at the appointment' }],
  recommended: 'A', reason: 'the idea says customers pay a deposit',
};

let root;
beforeEach(() => { root = mkdtempSync(join(tmpdir(), 'aiq-')); });
afterEach(() => { rmSync(root, { recursive: true, force: true }); });
async function spec(args, model) {
  const out = [];
  const code = await main(['--root', root, ...args], { cwd: root, env: {}, model, out: (s) => out.push(s), err: (s) => out.push(s) });
  return { code, text: out.join('\n') };
}
const dir = () => join(root, 'specs', readdirSync(join(root, 'specs'))[0]);
const read = (f) => JSON.parse(readFileSync(join(dir(), f), 'utf8'));
const mk = (nq = () => AIQ) => new FakeModel({ ...SCRIPT, 'arch-draft': () => G, 'next-question': nq });

describe('the AI writes its own next question (FR-723..725)', () => {
  // R: FR-723
  it('after start, the next question is the one the AI wrote, with its own options and recommended pick', async () => {
    const m = mk();
    const r = await spec(['start', IDEA, '--stakes', 'customer'], m);
    expect(r.text).toMatch(/I assumed Stripe takes the deposit/);
    expect(r.text).toMatch(/Use Square/);
    expect(r.text).toMatch(/Recommended because the idea says customers pay a deposit/);
    const input = m.calls.find((c) => c.task === 'next-question').input;
    expect(input.graph.components.map((c) => c.id)).toEqual(['web', 'pay']);
    expect(typeof input.spec).toBe('string');
    expect(input.spec.length).toBeGreaterThan(0);
    expect(input.checklist.map((c) => c.id)).toContain('f-money');
    expect(SYSTEM_PROMPTS['next-question']).toMatch(/covers/);
  });

  // R: FR-724
  it('answering an AI question that covers a checklist item ticks that item off, saying which question covered it', async () => {
    const m = mk();
    await spec(['start', IDEA, '--stakes', 'customer'], m);
    const qid = read('state.json').pendingFollowUps.find((f) => f.id.startsWith('ai-q')).id;
    await spec(['answer', qid, 'B'], m);
    const st = read('state.json');
    expect(st.answers[qid]).toMatch(/Square/);
    expect(st.answers['f-money']).toMatch(/Square/);
    expect(st.meta['f-money'].coveredBy).toBe(qid);
    expect(st.log.some((e) => e.ev === 'covered' && e.qid === 'f-money' && e.by_question === qid)).toBe(true);
    expect(readFileSync(join(dir(), 'spec.md'), 'utf8')).toMatch(/Square/);
  });

  // R: FR-725
  it('a reply naming a checklist id that is not open is not allowed to tick anything', async () => {
    const m = mk(() => ({ ...AIQ, covers: ['not-a-question', 'fullScope'] }));
    await spec(['start', IDEA, '--stakes', 'customer'], m);
    const qid = read('state.json').pendingFollowUps.find((f) => f.id.startsWith('ai-q')).id;
    await spec(['answer', 'fullScope', 'A'], m); // fullScope answered by hand first
    const before = read('state.json').answers.fullScope;
    await spec(['answer', qid, 'C'], m);
    const st = read('state.json');
    expect(st.answers.fullScope).toBe(before);
    expect(st.answers['not-a-question']).toBeUndefined();
  });

  // R: FR-725
  it('a malformed AI question is dropped and the checklist question is shown instead', async () => {
    const m = mk(() => ({ question: '', options: [] }));
    const r = await spec(['start', IDEA, '--stakes', 'customer'], m);
    expect(r.text).toMatch(/\[shape:runs-it\]/); // spec 007 B5: once a graph exists, who runs it is the first checklist question
    expect(read('state.json').pendingFollowUps.some((f) => f.id.startsWith('ai-q'))).toBe(false);
  });

  // R: FR-723
  it('only one AI question waits at a time', async () => {
    const m = mk();
    await spec(['start', IDEA, '--stakes', 'customer'], m);
    await spec(['chat', 'hello'], m);
    expect(read('state.json').pendingFollowUps.filter((f) => f.id.startsWith('ai-q')).length).toBe(1);
  });
});

describe('the dashboard asks the AI question too (FR-723, FR-724)', async () => {
  const { startDashboard } = await import('../src/dashboard/server.mjs');
  const { makeRepo, req, authed } = await import('./helpers/dash-fixture.mjs');
  // R: FR-723
  // R: FR-724
  it('after a dashboard answer the AI question is next; answering it ticks the covered checklist item', async () => {
    const model = new FakeModel({ 'arch-draft': () => G, 'next-question': () => AIQ });
    const repo = makeRepo({ mode: 'human' });
    const d = await startDashboard({ root: repo.root, specDir: repo.dir, as: 'Eric', config: {}, env: {}, model });
    try {
      let v = await (await req(d.port, { method: 'POST', path: '/api/answer', headers: authed(d), body: { qid: 'fullScope', input: 'C' } })).json();
      expect(v.question.id).toMatch(/^ai-q/);
      expect(v.question.prompt).toMatch(/How should deposits work/);
      v = await (await req(d.port, { method: 'POST', path: '/api/answer', headers: authed(d), body: { qid: v.question.id, input: 'B' } })).json();
      const st = JSON.parse(readFileSync(join(repo.dir, 'state.json'), 'utf8'));
      expect(st.meta['f-money']?.coveredBy).toMatch(/^ai-q/);
    } finally { await d.close(); }
  });
});
