import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { mkdtempSync, rmSync, readFileSync, readdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { main } from '../src/discover/spec-cli.mjs';
import { FakeModel, SYSTEM_PROMPTS, resolveModel } from '../src/discover/model.mjs';
import { DEFAULT_MAX_STACK_ROUNDS } from '../src/discover/stack.mjs';
import { SCRIPT, IDEA } from './fixtures/v2-scenario.mjs';

// T-718 (FR-745..748): a spec run asks fewer, sharper questions and gives the model room to think.
const G = { components: [{ id: 'web', label: 'next.js site', assumed: true }, { id: 'pay', label: 'stripe', assumed: true }, { id: 'db', label: 'postgres', assumed: true }], edges: [['web', 'pay'], ['web', 'db']] };
const opts = [{ text: 'one' }, { text: 'two' }, { text: 'three' }];
const AIQ = (question, covers = []) => ({ question, why: 'gap', piece: null, covers, options: opts, recommended: 'A', reason: 'fits' });

let root;
beforeEach(() => { root = mkdtempSync(join(tmpdir(), 'shr-')); });
afterEach(() => { rmSync(root, { recursive: true, force: true }); });
async function spec(args, model) {
  const out = [];
  const code = await main(['--root', root, ...args], { cwd: root, env: {}, model, out: (s) => out.push(s), err: (s) => out.push(s) });
  return { code, text: out.join('\n') };
}
const dir = () => join(root, 'specs', readdirSync(join(root, 'specs'))[0]);
const read = (f) => JSON.parse(readFileSync(join(dir(), f), 'utf8'));
const seq = (...replies) => { let i = 0; const f = (input) => { f.inputs.push(input); return replies[Math.min(i++, replies.length - 1)]; }; f.inputs = []; return f; };
const mk = (nq, extra = {}) => new FakeModel({ ...SCRIPT, 'arch-draft': () => G, 'next-question': nq, ...extra });

describe('no repeated AI questions (FR-745)', () => {
  // R: FR-745
  it('gives the model the questions already asked with a gist of each answer', async () => {
    const nq = seq(AIQ('What is the final form of the demo builder product?'), AIQ('How should deposits be taken at booking time?'));
    const m = mk(nq);
    await spec(['start', IDEA], m);
    await spec(['answer', 'ai-q1', 'B'], m);
    await spec(['next'], m); // T-2070: answers only record; `next` runs the model work they owe
    const second = nq.inputs[1];
    expect(second.asked).toHaveLength(1);
    expect(second.asked[0].id).toBe('ai-q1');
    expect(second.asked[0].question).toMatch(/final form/);
    expect(second.asked[0].answer).toMatch(/two/);
    expect(SYSTEM_PROMPTS['next-question']).toMatch(/already asked/i);
  });

  // R: FR-745
  it('a near-identical question is dropped, logged, and one retry asks for another', async () => {
    const nq = seq(AIQ('What is the final form of the demo builder product?'), AIQ('what final form should the Demo Builder product take?'), AIQ('How should deposits be taken at booking time?'));
    const m = mk(nq);
    await spec(['start', IDEA], m);
    await spec(['answer', 'ai-q1', 'B'], m);
    await spec(['next'], m); // T-2070: answers only record; `next` runs the model work they owe
    const st = read('state.json');
    const ai = st.pendingFollowUps.filter((f) => f.id.startsWith('ai-q'));
    expect(ai.map((f) => f.prompt)).toEqual(['What is the final form of the demo builder product?', 'How should deposits be taken at booking time?']);
    const dropped = st.log.filter((e) => e.ev === 'ai-question-dropped');
    expect(dropped).toHaveLength(1);
    expect(dropped[0].why).toMatch(/repeat|near-identical/i);
    expect(nq.inputs).toHaveLength(3);
  });

  // R: FR-745
  it('only one retry per turn: two repeats in a row end the turn with no AI question', async () => {
    const dup = AIQ('What is the final form of the demo builder product?');
    const nq = seq(dup, dup, dup, dup);
    const m = mk(nq);
    await spec(['start', IDEA], m);
    const calls = nq.inputs.length;
    await spec(['answer', 'ai-q1', 'B'], m);
    await spec(['next'], m); // T-2070: answers only record; `next` runs the model work they owe
    expect(nq.inputs.length - calls).toBe(2);
    const st = read('state.json');
    expect(st.pendingFollowUps.filter((f) => f.id.startsWith('ai-q') && !(f.id in st.answers))).toHaveLength(0);
    expect(st.log.filter((e) => e.ev === 'ai-question-dropped')).toHaveLength(2);
  });

  // R: FR-745
  it('a question covering only checklist ids already answered is dropped', async () => {
    const nq = seq(AIQ('Anything else we should know first?', []), AIQ('Totally different wording about refunds policy here?', ['f-money']), AIQ('Which email provider sends the reminders?', []));
    const m = mk(nq);
    await spec(['start', IDEA], m);
    await spec(['answer', 'f-money', 'A'], m); // a person answers the checklist item directly
    await spec(['answer', 'ai-q1', 'B'], m);
    await spec(['next'], m); // T-2070: answers only record; `next` runs the model work they owe
    const st = read('state.json');
    expect(st.answers['f-money']).toBeTruthy();
    const ai = st.pendingFollowUps.filter((f) => f.id.startsWith('ai-q'));
    expect(ai.map((f) => f.prompt)).toEqual(['Anything else we should know first?', 'Which email provider sends the reminders?']);
    expect(st.log.find((e) => e.ev === 'ai-question-dropped').why).toMatch(/already (answered|covered)/i);
  });
});

describe('reviews ask fewer, sharper questions (FR-746, FR-747)', () => {
  const many = { findings: Array.from({ length: 6 }, (_, i) => ({ piece: i % 2 ? 'pay' : 'web', decision: 'add-question', answer: `gap ${i}`, question: `Question number ${i}?` })) };

  // R: FR-746
  it('at most 3 questions per review, the first (most serious) kept; extras dropped and logged', async () => {
    const m = mk(() => AIQ('x y z w?'), { review: () => many });
    await spec(['start', IDEA], m);
    await spec(['review', 'security'], m);
    const st = read('state.json');
    const rv = st.pendingFollowUps.filter((f) => f.id.startsWith('rv-q'));
    expect(rv.map((f) => f.prompt.replace(/^\[.*?\] /, '').replace(/ \(Why we ask: .*\)$/, ''))).toEqual(['Question number 0?', 'Question number 1?', 'Question number 2?']);
    const ev = st.log.find((e) => e.ev === 'review-questions-dropped');
    expect(ev.kind).toBe('security');
    expect(ev.dropped).toHaveLength(3);
    expect(SYSTEM_PROMPTS.review).toMatch(/at most 3/i);
  });

  // R: FR-747
  it('the review gets the answers so far, and the prompt asks the outage review for ONE dependency-policy question', async () => {
    let seen;
    const m = mk(() => AIQ('How should an outage of a dependency be handled overall?'), { review: (i) => { seen = i; return { findings: [] }; } });
    await spec(['start', IDEA], m);
    await spec(['answer', 'ai-q1', 'C'], m);
    await spec(['next'], m); // T-2070: answers only record; `next` runs the model work they owe
    await spec(['review', 'outage'], m);
    expect(seen.answers['ai-q1']).toMatch(/three/);
    expect(seen.asked.some((a) => a.id === 'ai-q1')).toBe(true);
    expect(SYSTEM_PROMPTS.review).toMatch(/not once per (graph )?(box|piece)/i);
    expect(SYSTEM_PROMPTS.review).toMatch(/already (answered|settled)/i);
  });
});

describe('shorter stack challenge and roomier token limits (FR-748)', () => {
  // R: FR-748
  it('the stack challenge defaults to 2 rounds', () => { expect(DEFAULT_MAX_STACK_ROUNDS).toBe(2); });

  // R: FR-748
  it('reasoning-model token limits per task, config still wins', async () => {
    const want = { 'arch-draft': 16000, 'next-question': 12000, review: 16000, 'review-suggest': 8000, 'chat-turn': 8000, 'card-draft': 16000, plan: 32000 };
    const sent = [];
    const f = async (u, init) => { sent.push(JSON.parse(init.body)); return { ok: true, status: 200, json: async () => ({ choices: [{ finish_reason: 'stop', message: { content: '{"a":1}' } }], usage: { prompt_tokens: 1, completion_tokens: 1 } }) }; };
    const { model } = resolveModel({ env: {}, config: { model: { provider: 'openai-compatible', base_url: 'http://127.0.0.1:1/v1', name: 'm', max_tokens: { plan: 5555 } } }, fetch: f });
    for (const t of Object.keys(want)) await model.run(t, {});
    expect(sent.map((b) => b.max_tokens)).toEqual([16000, 12000, 16000, 8000, 8000, 16000, 5555]);
  });
});
