import { describe, it, expect } from 'vitest';
import { startSpec, applyAnswer, nextItem, routeFor, findQuestion, autoAnswer, renderV2 } from '../src/discover/v2.mjs';
import { FakeModel } from '../src/discover/model.mjs';

const idea = 'Add a refund button to the shop admin so staff can refund an order';
const script = {
  'evidence-answer': {
    'f-env': { answerable: true, choice: 'A', evidence: ['https://example.com/e/staging', 'https://example.com/e/release'] },
    'f-exists': { answerable: true, choice: 'A', evidence: ['https://example.com/e/rg 0 hits', 'PR search "refund": none merged'] },
    'f-adopt': { answerable: true, choice: 'B', evidence: ['https://example.com/e/pkg stripe@14 already a dependency'] },
    'f-deps': { answerable: false },
  },
};

function toHuman(state, ids) {
  // answer the human-only prerequisites so the next question is evidence-eligible
  for (const id of ids) state = applyAnswer(state, id, 'R');
  return state;
}

describe('answer_mode routing (FR-603)', () => {
  // R: FR-603
  it('human mode sends every question to a person', () => {
    const s = startSpec({ idea, answerMode: 'human' });
    for (const id of ['f-env', 'f-exists', 'f-money', 'f-done']) expect(routeFor(s, findQuestion(s, id))).toBe('human');
  });

  // R: FR-603
  it('evidence mode lets the agent take code/docs questions, but goal, money, user-visible and risk go to a human', () => {
    const s = startSpec({ idea, answerMode: 'evidence' });
    for (const id of ['f-env', 'f-exists', 'f-adopt', 'f-deps']) expect(routeFor(s, findQuestion(s, id)), id).toBe('agent');
    for (const id of ['fullScope', 'goal', 'f-money', 'f-eyes', 'f-failure', 'f-data', 'f-done']) expect(routeFor(s, findQuestion(s, id)), id).toBe('human');
  });

  // R: FR-603
  it('agent mode lets the agent answer everything', () => {
    const s = startSpec({ idea, answerMode: 'agent' });
    for (const id of ['fullScope', 'f-money', 'f-failure']) expect(routeFor(s, findQuestion(s, id))).toBe('agent');
  });

  // R: FR-603
  it('autoAnswer in evidence mode answers only the provable agent-routed questions and stops at a human question', async () => {
    let s = startSpec({ idea, answerMode: 'evidence' });
    s = toHuman(s, ['fullScope', 'v1slice', 'goal', 'behavior', 'who', 'f-done']);
    const { state, events } = await autoAnswer(s, new FakeModel(script));
    expect(state.meta['f-env'].by).toBe('agent');
    expect(state.meta['f-exists'].by).toBe('agent');
    expect(nextItem(state).q.id).toBe('f-money'); // a human question stops the run
    expect(events.filter((e) => e.type === 'agent-answered').map((e) => e.qid)).toEqual(['f-env', 'f-exists']);
  });

  // R: FR-603
  it('an agent that cannot prove an answer leaves the question to a human, and says so', async () => {
    let s = startSpec({ idea, answerMode: 'evidence' });
    s = toHuman(s, ['fullScope', 'v1slice', 'goal', 'behavior', 'who', 'f-done', 'f-money', 'f-eyes', 'f-failure', 'f-data']);
    s = applyAnswer(s, 'f-env', 'A', { by: 'agent', evidence: ['https://example.com/e/x'] });
    s = applyAnswer(s, 'f-exists', 'A', { by: 'agent', evidence: ['https://example.com/e/x'] });
    s = applyAnswer(s, 'f-adopt', 'B', { by: 'agent', evidence: ['https://example.com/e/x'] });
    const { state, events } = await autoAnswer(s, new FakeModel(script));
    expect(events.some((e) => e.type === 'agent-declined' && e.qid === 'f-deps')).toBe(true);
    expect(nextItem(state)).toMatchObject({ kind: 'question', route: 'human' });
    expect(nextItem(state).q.id).toBe('f-deps');
  });
});

describe('agent answers carry evidence (FR-604)', () => {
  // R: FR-604
  it('refuses an agent answer without a citation', () => {
    const s = startSpec({ idea, answerMode: 'agent' });
    expect(() => applyAnswer(s, 'f-env', 'A', { by: 'agent', evidence: [] })).toThrow(/evidence/i);
    expect(() => applyAnswer(s, 'f-env', 'A', { by: 'agent' })).toThrow(/evidence/i);
  });

  // R: FR-604
  it('autoAnswer rejects (and logs) a model answer that cites nothing', async () => {
    const s0 = startSpec({ idea, answerMode: 'evidence' });
    const s = { ...s0, answers: { fullScope: 'x', v1slice: 'x', goal: 'x', behavior: 'x', who: 'x', 'f-done': 'x' } };
    const bad = new FakeModel({ 'evidence-answer': { 'f-env': { answerable: true, choice: 'A', evidence: [] } } });
    const { state, events } = await autoAnswer(s, bad);
    expect(state.answers['f-env']).toBeUndefined();
    expect(events.find((e) => e.qid === 'f-env')).toMatchObject({ type: 'agent-rejected' });
    expect(state.log.some((l) => l.ev === 'agent-rejected')).toBe(true);
  });

  // R: FR-604
  it('the rendered spec shows "answered by agent, because: <evidence>"', () => {
    let s = startSpec({ idea, answerMode: 'evidence' });
    s = applyAnswer(s, 'f-env', 'A', { by: 'agent', evidence: ['https://example.com/e/staging'] });
    expect(renderV2(s)).toMatch(/answered by agent, because: https:\/\/example\.com\/e\/staging/);
  });
});

describe('overrule reopens dependents (FR-605)', () => {
  // R: FR-605
  it('a human answer over an agent answer reopens the dependent answers', () => {
    let s = startSpec({ idea, answerMode: 'evidence' });
    s = applyAnswer(s, 'f-exists', 'A', { by: 'agent', evidence: ['https://example.com/e/rg'] });
    s = applyAnswer(s, 'f-adopt', 'B', { by: 'agent', evidence: ['https://example.com/e/pkg'] });
    s = applyAnswer(s, 'f-env', 'A', { by: 'agent', evidence: ['https://example.com/e/ci'] });
    const after = applyAnswer(s, 'f-exists', 'C', { by: 'human' });
    expect(after.meta['f-exists']).toMatchObject({ by: 'human', overruled: true });
    expect(after.answers['f-adopt']).toBeUndefined();
    expect(after.answers['f-env']).toBeUndefined();
    expect(after.reopened.map((r) => r.qid).sort()).toEqual(['f-adopt', 'f-env']);
    expect(after.log.some((l) => l.ev === 'reopen' && l.qid === 'f-adopt' && l.because === 'f-exists')).toBe(true);
    expect(nextItem(after).q.id).not.toBe('f-exists');
  });

  // R: FR-605
  it('re-answering the same thing the same way reopens nothing; an unrelated answer is untouched', () => {
    let s = startSpec({ idea });
    s = applyAnswer(s, 'f-exists', 'A');
    s = applyAnswer(s, 'f-adopt', 'B');
    s = applyAnswer(s, 'f-data', 'A');
    const same = applyAnswer(s, 'f-exists', 'A');
    expect(same.answers['f-adopt']).toBeDefined();
    const diff = applyAnswer(s, 'f-exists', 'B');
    expect(diff.answers['f-data']).toBeDefined();
    expect(diff.answers['f-adopt']).toBeUndefined();
  });

  // R: FR-605
  it('reopening a follow-up parent drops its follow-up too', () => {
    let s = startSpec({ idea });
    s = applyAnswer(s, 'f-money', 'C');
    expect(s.pendingFollowUps.some((f) => f.id === 'money-detail')).toBe(true);
    s = applyAnswer(s, 'f-money', 'A');
    expect(s.pendingFollowUps.some((f) => f.id === 'money-detail')).toBe(false);
  });
});
