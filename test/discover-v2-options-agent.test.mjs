import { describe, it, expect } from 'vitest';
import { startSpec, autoAnswer } from '../src/discover/v2.mjs';
import { FakeModel } from '../src/discover/model.mjs';

const idea = 'Add a refund button to the shop admin so staff can refund an order';
const good = { options: ['Refund the full order from the order page', 'Refund single line items with a reason code', 'Refund through the payment provider webhook only'], recommended: 'B', reason: 'staff refund partial orders most often' };

describe('agent and evidence mode see the tailored options (FR-690)', () => {
  // R: FR-690
  it('an agent-answered core question is chosen against the model options, asked for before the evidence call', async () => {
    const model = new FakeModel({ options: () => good, 'evidence-answer': { fullScope: { answerable: true, choice: 'C', evidence: ['https://example.com/e/refunds'] } } });
    const { state, events } = await autoAnswer(startSpec({ idea, answerMode: 'agent' }), model, {});
    expect(state.answers.fullScope).toBe(good.options[2]);
    const calls = model.calls.map((c) => c.task);
    expect(calls.slice(0, 2)).toEqual(['options', 'evidence-answer']);
    expect(model.calls[1].input.question.options.map((o) => o.text)).toEqual(good.options);
    expect(events.find((e) => e.qid === 'fullScope').type).toBe('agent-answered');
  });

  // R: FR-690
  it('when the options call fails the agent still answers against the generic options', async () => {
    const model = new FakeModel({ options: () => { throw new Error('HTTP 500'); }, 'evidence-answer': { fullScope: { answerable: true, choice: 'A', evidence: ['https://example.com/e/refunds'] } } });
    const { state } = await autoAnswer(startSpec({ idea, answerMode: 'agent' }), model, {});
    expect(state.answers.fullScope).toMatch(/Take it from the idea as written/);
  });
});
