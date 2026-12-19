// R: FR-2000
// Lead mode batches by default: `spec next` lists every open question (up to 25) with a batch hint, human mode keeps
// one question per call, and one batch costs one arch-draft and one review-suggest call, not one per answer.
import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { mkdtempSync, rmSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { main } from '../src/discover/spec-cli.mjs';
import { FakeModel } from '../src/discover/model.mjs';
import { SCRIPT, IDEA } from './fixtures/v2-scenario.mjs';

const G = { components: [{ id: 'web', kind: 'service', label: 'site', assumed: true, why: 'web page', alternative: 'remix' }], edges: [] };
let n = 0;
const WORDS = ['Where do cancellations land', 'Who audits payment retries', 'Which region stores receipts', 'How long do holds last', 'What triggers a refund alert', 'Who owns outage paging'];
const TAGS = ['alpha', 'bravo', 'charlie', 'delta', 'echo', 'foxtrot'];
const nextQ = () => { n += 1; return { question: `${WORDS[n % 6]} for batch ${TAGS[n % 6]} number ${n}?`, why: 'bookings are unsettled', piece: 'web', covers: [], options: [{ text: 'Online form' }, { text: 'Phone only' }, { text: 'Both' }], recommended: 'A', reason: 'the idea says online' }; };
const mk = () => new FakeModel({ ...SCRIPT, 'arch-draft': () => G, 'next-question': nextQ, 'review-suggest': () => ({ suggestions: [] }) });
const calls = (m, task) => m.calls.filter((c) => c.task === task);

let root;
beforeEach(() => { n = 0; root = mkdtempSync(join(tmpdir(), 'leadbatch-')); });
afterEach(() => { rmSync(root, { recursive: true, force: true }); });

async function spec(args, model) {
  const out = [];
  const code = await main(['--root', root, ...args], { cwd: root, env: {}, model, out: (s) => out.push(s), err: (s) => out.push(s) });
  return { code, text: out.join('\n') };
}
const dir = () => join(root, 'specs', readdirSync(join(root, 'specs'))[0]);
const state = () => JSON.parse(readFileSync(join(dir(), 'state.json'), 'utf8'));
const ids = (text) => [...text.matchAll(/^\[([^\]\s]+)\] /gm)].map((x) => x[1]);
const WHY = 'decided by the lead agent from the brief';

describe('lead mode next', () => {
  it('lists every open question as a list, with the batch hint', async () => {
    const m = mk();
    await spec(['start', IDEA, '--mode', 'lead', '--stakes', 'internal', '--reason', 'internal tool'], m);
    const r = await spec(['next'], m);
    expect(r.code).toBe(0);
    const listed = ids(r.text);
    expect(listed.length).toBeGreaterThan(5);
    expect(listed.length).toBeLessThanOrEqual(25);
    expect(new Set(listed).size).toBe(listed.length);
    expect(r.text).toMatch(/spec_answer_batch/);
    expect(r.text).toMatch(/answer --batch/);
    expect(r.text).toMatch(/A\) /); // options shown
    expect(r.text).toMatch(/Recommended because/);
  });

  it('single answer in lead mode still works and points to the batch', async () => {
    const m = mk();
    await spec(['start', IDEA, '--mode', 'lead', '--stakes', 'internal', '--reason', 'internal tool'], m);
    const r = await spec(['answer', 'goal', 'D: stop hand refunds', '--by', 'agent', '--reason', WHY], m);
    expect(r.code).toBe(0);
    expect(r.text).toMatch(/--batch/);
    expect('goal' in state().answers).toBe(true);
  });
});

describe('human mode next', () => {
  it('still shows one question at a time', async () => {
    const m = mk();
    await spec(['start', IDEA, '--stakes', 'internal'], m);
    const r = await spec(['next'], m);
    expect(ids(r.text).length).toBe(1);
    expect(r.text).toMatch(/Answer with: spec answer /);
    expect(r.text).not.toMatch(/spec_answer_batch/);
  });
});

describe('batch cost', () => {
  it('one batch of 10 answers makes exactly 1 arch-draft call and 1 review-suggest call', async () => {
    const m = mk();
    await spec(['start', IDEA, '--mode', 'lead', '--stakes', 'internal', '--reason', 'internal tool'], m);
    const listed = ids((await spec(['next'], m)).text).slice(0, 10);
    expect(listed.length).toBe(10);
    const before = { a: calls(m, 'arch-draft').length, r: calls(m, 'review-suggest').length, q: calls(m, 'next-question').length };
    const f = join(root, 'b.json');
    writeFileSync(f, JSON.stringify(listed.map((id) => ({ id, answer: 'recommended', reason: WHY }))));
    const r = await spec(["answer", "--batch", f, "--by", "agent"], m);
    expect(r.code).toBe(0);
    await spec(['next'], m); // T-2070: the batch owes one redraw, one review and one next question, run at the next `spec next`
    expect(calls(m, 'arch-draft').length - before.a).toBe(1);
    expect(calls(m, 'review-suggest').length - before.r).toBe(1);
    expect(calls(m, 'next-question').length - before.q).toBe(1);
  });
});

describe('lead interview replay', () => {
  it('next -> answer --batch -> next reaches "nothing blocks approval" inside 150 model calls', async () => {
    const m = mk();
    await spec(['start', IDEA, '--mode', 'lead', '--stakes', 'internal', '--reason', 'internal tool'], m);
    let text = '';
    let rounds = 0;
    for (; rounds < 40; rounds++) {
      text = (await spec(['next'], m)).text;
      if (/Nothing blocks approval/.test(text)) break;
      const listed = ids(text);
      if (!listed.length) { // every question answered: the agent runs the passes the blockers name
        expect(text, 'stuck').toMatch(/ambition pass not run|compare-to-best not run/);
        for (const [verb, count] of [['ambition', 5], ['compare', 3]]) {
          await spec([verb, 'run'], m);
          for (let i = 1; i <= count; i++) await spec([verb, 'decide', String(i), 'rejected', 'out of scope for this spec', '--by', 'agent'], m);
        }
        continue;
      }
      const f = join(root, `b${rounds}.json`);
      writeFileSync(f, JSON.stringify(listed.map((id) => ({ id, answer: id === 'shape:runs-it' ? 'C' : id.startsWith('ai-q') || id.startsWith('f-') ? 'recommended' : 'D: a settled answer for this question taken from the brief, in full', reason: WHY }))));
      await spec(['answer', '--batch', f, '--by', 'agent'], m);
    }
    expect(text).toMatch(/Nothing blocks approval/);
    expect(m.calls.length).toBeLessThanOrEqual(150);
    console.log(`replay: ${rounds} batches, ${m.calls.length} model calls`);
  });
});
