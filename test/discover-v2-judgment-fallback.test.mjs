import { describe, it, expect } from 'vitest';
import { startSpec, autoAnswer, renderV2 } from '../src/discover/v2.mjs';
import { FakeModel } from '../src/discover/model.mjs';

const idea = 'Add a refund button to the shop admin so staff can refund an order';
const judge = () => ({ choice: 'A', rationale: 'Safest default for a new idea.' });

describe('agent mode falls back to judgment for evidence it cannot find (FR-700)', () => {
  // R: FR-700
  it('an unprovable evidence-owned question is answered by judgment, saying no evidence was found', async () => {
    const model = new FakeModel({ options: () => null, 'judgment-answer': judge, 'evidence-answer': {} });
    const { state, events } = await autoAnswer(startSpec({ idea, answerMode: 'agent' }), model, {});
    expect(state.answers['f-env']).toBeTruthy();
    expect(state.meta['f-env']).toMatchObject({ by: 'agent', evidence: [] });
    expect(state.meta['f-env'].rationale).toMatch(/^No evidence found/);
    expect(state.meta['f-env'].rationale).toMatch(/Safest default/);
    expect(events.find((e) => e.qid === 'f-env')).toMatchObject({ type: 'agent-answered', judgment: true });
    const order = model.calls.filter((c) => c.input.question?.id === 'f-env').map((c) => c.task);
    expect(order).toEqual(['evidence-answer', 'judgment-answer']);
    expect(renderV2(state)).toMatch(/f-env[^]*answered by agent \(judgment\), because: No evidence found/);
  });

  // R: FR-700
  it('weak evidence (n/a) falls back too, and real evidence keeps the evidence record', async () => {
    const weak = new FakeModel({ options: () => null, 'judgment-answer': judge, 'evidence-answer': { 'f-env': { answerable: true, choice: 'A', evidence: ['n/a'] } } });
    const a = await autoAnswer(startSpec({ idea, answerMode: 'agent' }), weak, {});
    expect(a.state.meta['f-env'].rationale).toMatch(/^No evidence found/);
    const good = new FakeModel({ options: () => null, 'judgment-answer': judge, 'evidence-answer': { 'f-env': { answerable: true, choice: 'A', evidence: ['https://example.com/e/deploy'] } } });
    const b = await autoAnswer(startSpec({ idea, answerMode: 'agent' }), good, {});
    expect(b.state.meta['f-env']).toMatchObject({ by: 'agent', evidence: ['https://example.com/e/deploy'] });
    expect(b.state.meta['f-env'].rationale).toBeUndefined();
  });

  // R: FR-700
  it('a judgment with no rationale after the fallback still goes to a human', async () => {
    const model = new FakeModel({ options: () => null, 'judgment-answer': (i) => (i.question.id === 'f-env' ? { choice: 'A' } : judge()), 'evidence-answer': {} });
    const { state, events } = await autoAnswer(startSpec({ idea, answerMode: 'agent' }), model, {});
    expect(state.answers['f-env']).toBeUndefined();
    expect(events.find((e) => e.qid === 'f-env')).toMatchObject({ type: 'agent-declined' });
  });

  // R: FR-700
  it('evidence mode is unchanged: an unprovable question stays declined, with no judgment call', async () => {
    const s0 = startSpec({ idea, answerMode: 'evidence' });
    const s = { ...s0, answers: { fullScope: 'x', v1slice: 'x', goal: 'x', behavior: 'x', who: 'x', 'f-done': 'x' } };
    const model = new FakeModel({ 'judgment-answer': judge, 'evidence-answer': {} });
    const { state, events } = await autoAnswer(s, model, {});
    expect(state.answers['f-env']).toBeUndefined();
    expect(events.find((e) => e.qid === 'f-env')).toMatchObject({ type: 'agent-declined' });
    expect(model.calls.some((c) => c.task === 'judgment-answer')).toBe(false);
  });
});
