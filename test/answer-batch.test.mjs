// R: FR-2000
// Agent batch mode: a lead agent answers several interview questions in one call, applied through the
// same applyAnswer path under one state read and write, then ONE coverage pass and ONE next-question call.
import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { mkdtempSync, rmSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { createServer } from '../src/connector/server.mjs';
import { main } from '../src/discover/spec-cli.mjs';
import { FakeModel } from '../src/discover/model.mjs';
import { SCRIPT, IDEA } from './fixtures/v2-scenario.mjs';

const G = { components: [{ id: 'web', kind: 'service', label: 'site', assumed: true, why: 'web page', alternative: 'remix' }], edges: [] };
let n = 0;
const nextQ = () => { n += 1; return { question: ['How should the site take bookings?', 'Which payment provider handles the deposit?', 'Who gets notified when a booking fails?', 'What happens to a cancelled appointment?'][n % 4], why: 'bookings are unsettled', piece: 'web', covers: ['f-eyes'], options: [{ text: 'Online form' }, { text: 'Phone only' }, { text: 'Both' }], recommended: 'A', reason: 'the idea says online' }; };
const mk = () => new FakeModel({ ...SCRIPT, 'arch-draft': () => G, 'next-question': nextQ });
const calls = (m, task) => m.calls.filter((c) => c.task === task);

let root;
beforeEach(() => { n = 0; root = mkdtempSync(join(tmpdir(), 'batch-')); });
afterEach(() => { rmSync(root, { recursive: true, force: true }); });

async function spec(args, model) {
  const out = [];
  const code = await main(['--root', root, ...args], { cwd: root, env: {}, model, out: (s) => out.push(s), err: (s) => out.push(s) });
  return { code, text: out.join('\n') };
}
const dir = () => join(root, 'specs', readdirSync(join(root, 'specs'))[0]);
const state = () => JSON.parse(readFileSync(join(dir(), 'state.json'), 'utf8'));
const batchFile = (answers) => { const f = join(root, 'batch.json'); writeFileSync(f, JSON.stringify(answers)); return f; };
const aiQid = () => state().pendingFollowUps.find((f) => f.id.startsWith('ai-q')).id;
const WHY = 'decided by the lead agent from the brief';

async function leadSpec(m) {
  const r = await spec(['start', IDEA, '--mode', 'lead', '--stakes', 'internal', '--reason', 'internal tool'], m);
  expect(r.code).toBe(0);
}

describe('spec answer --batch', () => {
  it('a batch of 5 answers makes exactly one next-question call and one graph redraw', async () => {
    const m = mk();
    await leadSpec(m);
    const q = aiQid();
    const before = { nq: calls(m, 'next-question').length, arch: calls(m, 'arch-draft').length };
    const f = batchFile({ answers: [
      { id: q, answer: 'A', reason: WHY }, { id: 'goal', answer: 'D: stop hand refunds', reason: WHY }, { id: 'who', answer: 'D: support staff', reason: WHY },
      { id: 'f-done', answer: 'A', reason: WHY }, { id: 'f-money', answer: 'C', reason: WHY },
    ] });
    const r = await spec(['answer', '--batch', f, '--by', 'agent'], m);
    expect(r.code).toBe(0);
    await spec(['next'], m); // T-2070: the model work the batch owes runs once, at the next `spec next`
    expect(calls(m, 'next-question').length - before.nq).toBe(1);
    expect(calls(m, 'arch-draft').length - before.arch).toBe(1);
    expect(r.text).toMatch(/Accepted \(5\)/);
    const st = state();
    for (const id of ['goal', 'who', 'f-done', 'f-money']) expect(id in st.answers).toBe(true);
  });

  it('the question written after a batch has every batch answer in its model input', async () => {
    const m = mk();
    await leadSpec(m);
    const q = aiQid();
    const f = batchFile([{ id: q, answer: 'B', reason: WHY }, { id: 'goal', answer: 'D: stop hand refunds', reason: WHY }, { id: 'who', answer: 'D: support staff', reason: WHY }]);
    await spec(['answer', '--batch', f, '--by', 'agent'], m);
    await spec(['next'], m); // T-2070
    const input = calls(m, 'next-question').at(-1).input;
    expect(input.answers.goal).toMatch(/stop hand refunds/);
    expect(input.answers.who).toMatch(/support staff/);
    expect(input.answers[q]).toBeTruthy();
    expect(input.checklist.map((c) => c.id)).not.toContain('goal');
  });

  it('a follow-up rule fires from an answer given inside a batch', async () => {
    const m = mk();
    await leadSpec(m);
    const f = batchFile([{ id: 'goal', answer: 'D: stop hand refunds', reason: WHY }, { id: 'f-money', answer: 'C', reason: WHY }]);
    const r = await spec(['answer', '--batch', f, '--by', 'agent'], m);
    expect(r.text).toMatch(/money-detail/);
    expect(state().pendingFollowUps.map((p) => p.id)).toContain('money-detail');
  });

  it('outside lead and agent mode a human-owned question in a batch is refused and the others are recorded', async () => {
    const m = mk();
    const s = await spec(['start', IDEA, '--stakes', 'internal'], m); // answer_mode human by default
    expect(s.code).toBe(0);
    const f = batchFile([
      { id: 'f-done', answer: 'A', reason: WHY },
      { id: 'f-env', answer: 'A', evidence: ['https://example.com/e/deploy deploys staging first'] },
      { id: 'no-such-question', answer: 'A', reason: WHY },
    ]);
    const r = await spec(['answer', '--batch', f, '--by', 'agent'], m);
    expect(r.code).toBe(0);
    expect(r.text).toMatch(/Accepted \(1\): f-env/);
    expect(r.text).toMatch(/Refused \(2\)/);
    expect(r.text).toMatch(/f-done: .*human-owned/);
    expect(r.text).toMatch(/no-such-question: .*unknown question/);
    const st = state();
    expect('f-env' in st.answers).toBe(true);
    expect('f-done' in st.answers).toBe(false);
    expect(st.log.some((e) => e.ev === 'refused' && e.qid === 'f-done')).toBe(true);
  });

  it('an empty batch and an oversize batch are refused, and nothing is recorded', async () => {
    const m = mk();
    await leadSpec(m);
    const empty = await spec(['answer', '--batch', batchFile([])], m);
    expect(empty.code).toBe(1);
    expect(empty.text).toMatch(/empty/);
    const many = Array.from({ length: 26 }, (_, i) => ({ id: 'goal', answer: `D: answer number ${i}`, reason: WHY }));
    const big = await spec(['answer', '--batch', batchFile(many), '--by', 'agent'], m);
    expect(big.code).toBe(1);
    expect(big.text).toMatch(/at most 25/);
    expect('goal' in state().answers).toBe(false);
    const ok = await spec(['answer', '--batch', batchFile(many.slice(0, 25)), '--by', 'agent'], m);
    expect(ok.code).toBe(0);
  });

  it('a batch on a closed spec is refused with the lock reason, as a single answer is', async () => {
    const m = mk();
    await leadSpec(m);
    const sf = join(dir(), 'state.json');
    writeFileSync(sf, JSON.stringify({ ...state(), closed: { by: 'agent', at: '2026-12-19T00:00:00Z' } }));
    const r = await spec(['answer', '--batch', batchFile([{ id: 'goal', answer: 'D: x y z w', reason: WHY }]), '--by', 'agent'], m);
    expect(r.code).not.toBe(0);
    expect(r.text).toMatch(/closed/);
    expect('goal' in state().answers).toBe(false);
  });

  it('single spec answer is unchanged: one answer, one line', async () => {
    const m = mk();
    await leadSpec(m);
    const r = await spec(['answer', 'goal', 'D: stop hand refunds', '--by', 'agent', '--reason', WHY], m);
    expect(r.code).toBe(0);
    expect(r.text).toMatch(/Recorded goal: /);
    expect(r.text).not.toMatch(/Accepted \(/);
  });
});

describe('spec_answer_batch (MCP)', () => {
  let client;
  afterEach(async () => { await client?.close(); });
  async function connect() {
    writeFileSync(join(root, 'spec.config.json'), JSON.stringify({ answer_mode: 'lead' }));
    const server = createServer({ cwd: root, env: {}, model: mk() });
    const [a, b] = InMemoryTransport.createLinkedPair();
    client = new Client({ name: 'test', version: '0' });
    await Promise.all([server.connect(b), client.connect(a)]);
  }
  it('the tool is listed and records several answers in one call, listing accepted and refused', async () => {
    await connect();
    const tools = (await client.listTools()).tools.map((t) => t.name);
    expect(tools).toContain('spec_answer_batch');
    await client.callTool({ name: 'spec_start', arguments: { idea: IDEA, stakes: 'internal', reason: 'internal tool' } });
    const r = await client.callTool({ name: 'spec_answer_batch', arguments: { answers: [
      { id: 'goal', answer: 'D: stop hand refunds', reason: WHY }, { id: 'nope', answer: 'A', reason: WHY },
    ] } });
    const text = r.content.map((c) => c.text).join('\n');
    expect(text).toMatch(/Accepted \(1\): goal/);
    expect(text).toMatch(/Refused \(1\)/);
    expect(r.isError).toBeFalsy();
  });
  it('more than 25 answers is rejected', async () => {
    await connect();
    await client.callTool({ name: 'spec_start', arguments: { idea: IDEA, stakes: 'internal', reason: 'internal tool' } });
    const answers = Array.from({ length: 26 }, () => ({ id: 'goal', answer: 'D: a b c d', reason: WHY }));
    const r = await client.callTool({ name: 'spec_answer_batch', arguments: { answers } }).catch((e) => ({ isError: true, content: [{ text: String(e.message) }] }));
    expect(r.isError).toBe(true);
    expect(r.content.map((c) => c.text).join('\n')).toMatch(/25/);
  });
});
