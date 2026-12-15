import { describe, it, expect } from 'vitest';
import { approvalBlockers, applyAnswer, approve, DEFAULT_BUDGET } from '../src/discover/v2.mjs';
import { draftPlan } from '../src/discover/plan.mjs';
import { runStack, stackStatus, resolveStackBlocker, planIsFinal, STACK_QUESTIONS, DEFAULT_MAX_STACK_ROUNDS } from '../src/discover/stack.mjs';
import { FakeModel } from '../src/discover/model.mjs';
import { PLAN, clone, planModel, approvedSpec, challengeScript } from './fixtures/v2-plan.mjs';

async function planned(opts) {
  const m = planModel(opts);
  const { state } = await draftPlan(await approvedSpec(), m);
  return { state, m };
}
const callsFor = (m, id) => m.calls.filter((c) => c.task === 'stack-challenge' && c.input.component.id === id);

describe('challenge round (FR-625)', () => {
  // R: FR-625
  it('puts each component through the five questions and records an answer and a decision for each', async () => {
    expect(STACK_QUESTIONS.map((q) => q.key)).toEqual(['security', 'price', 'lockin', 'down', 'final-form']);
    const { state, m } = await planned();
    const r = await runStack(state, m);
    const round1 = r.state.stack.rounds[0];
    expect(round1.entries).toHaveLength(4 * 5);
    expect(round1.entries.every((e) => e.answer && ['accept', 'change', 'add-question', 'grow-final-form'].includes(e.decision))).toBe(true);
    expect(round1.entries.filter((e) => e.component === 'payments').map((e) => e.q)).toEqual(['security', 'price', 'lockin', 'down', 'final-form']);
  });

  // R: FR-625
  it('a reply missing a question, or with an unknown decision, is a recorded blocker, not a pass', async () => {
    const { state, m } = await planned({ challenge: () => ({ answers: [{ q: 'security', answer: 'x', decision: 'shrug' }] }) });
    const r = await runStack(state, m);
    expect(r.state.stack.blocker.kind).toBe('model');
    expect(r.state.stack.quiescent).toBeFalsy();
    expect(planIsFinal(r.state)).toBe(false);
  });
});

describe('new ground becomes spec questions (FR-626)', () => {
  // R: FR-626
  it('an add-question decision opens a blocking spec question and withdraws approval', async () => {
    const challenge = challengeScript({
      'payments@1': (b) => { b.answers[0] = { q: 'security', answer: 'Refund API key scope is wide', decision: 'add-question', question: 'Which Stripe key scope may the refund service hold, and how is it rotated?' }; return b; },
    });
    const { state, m } = await planned({ challenge });
    expect(state.approved).toBe(true);
    const r = await runStack(state, m);
    const q = r.state.pendingFollowUps.find((f) => /Stripe key scope/.test(f.prompt));
    expect(q).toBeTruthy();
    expect(r.state.approved).toBe(false);
    expect(approvalBlockers(r.state).join('\n')).toMatch(new RegExp(`unanswered: ${q.id}`));
    expect(planIsFinal(r.state)).toBe(false);
  });
});

describe('quiescence and the round cap (FR-627)', () => {
  // R: FR-627
  it('stops after the first full round that adds nothing new', async () => {
    const { state, m } = await planned();
    const r = await runStack(state, m);
    expect(r.state.stack.quiescent).toBe(true);
    expect(r.state.stack.rounds).toHaveLength(1);
    expect(callsFor(m, 'refund-api')).toHaveLength(1);
  });

  // R: FR-627
  it('an answer already on the record is not new, so a repeated question still reaches quiescence', async () => {
    const challenge = challengeScript(Object.fromEntries([1, 2, 3].map((n) => [`payments@${n}`, (b) => { b.answers[1] = { q: 'price', answer: 'tripled fees hurt', decision: 'add-question', question: 'What is the refund fee ceiling we accept?' }; return b; }])));
    const { state, m } = await planned({ challenge });
    const r = await runStack(state, m);
    expect(r.state.stack.rounds).toHaveLength(2);
    expect(r.state.stack.quiescent).toBe(true);
    expect(r.state.pendingFollowUps.filter((f) => /fee ceiling/.test(f.prompt))).toHaveLength(1);
  });

  // R: FR-627
  it('hitting max_stack_rounds without quiescence is a recorded blocker that shows in approval and status, never a pass', async () => {
    let n = 0;
    const challenge = (input) => {
      const b = { answers: STACK_QUESTIONS.map((q) => ({ q: q.key, answer: 'fine', decision: 'accept' })) };
      if (input.component.id === 'mailer') b.answers[0] = { q: 'security', answer: 'new hole each time', decision: 'add-question', question: `Unique question ${++n}?` };
      return b;
    };
    const { state, m } = await planned({ challenge });
    const r = await runStack(state, m, { maxRounds: 3 });
    expect(r.state.stack.rounds).toHaveLength(3);
    expect(r.state.stack.quiescent).toBeFalsy();
    expect(r.state.stack.blocker.kind).toBe('cap');
    expect(stackStatus(r.state)).toMatch(/max_stack_rounds \(3\)/);
    expect(approvalBlockers(r.state).join('\n')).toMatch(/max_stack_rounds/);
    expect(planIsFinal(r.state)).toBe(false);
  });

  // R: FR-627
  it('the default cap is 5 rounds', async () => {
    expect(DEFAULT_MAX_STACK_ROUNDS).toBe(5);
    let n = 0;
    const challenge = (input) => ({ answers: STACK_QUESTIONS.map((q, i) => (i === 0 && input.component.id === 'mailer' ? { q: q.key, answer: 'again', decision: 'add-question', question: `Q ${++n}?` } : { q: q.key, answer: 'ok', decision: 'accept' })) });
    const { state, m } = await planned({ challenge });
    const r = await runStack(state, m);
    expect(r.state.stack.rounds).toHaveLength(5);
    expect(r.state.stack.blocker.kind).toBe('cap');
  });
});

describe('a changed component re-enters the loop (FR-628)', () => {
  const swap = { id: 'mailer', name: 'Receipt email', tool: 'Amazon SES', reason: 'cheaper and already in our AWS account', alternatives: ['Postmark'], monthlyCostUsd: 2, costBasis: '10k emails at SES prices' };

  // R: FR-628
  it('replaces the component, recomputes cost and diagram, and challenges the new component in the next full round', async () => {
    const challenge = challengeScript({
      'mailer@1': (b) => { b.answers[2] = { q: 'lockin', answer: 'Postmark is hard to leave', decision: 'change', replacement: swap }; return b; },
    });
    const { state, m } = await planned({ challenge });
    const r = await runStack(state, m);
    const mailer = r.state.plan.components.find((c) => c.id === 'mailer');
    expect(mailer.tool).toBe('Amazon SES');
    expect(r.state.plan.totalMonthlyUsd).toBe(39);
    const calls = callsFor(m, 'mailer');
    expect(calls).toHaveLength(2);
    expect(calls[0].input.component.tool).toBe('Postmark');
    expect(calls[1].input.round).toBe(2);
    expect(calls[1].input.component.tool).toBe('Amazon SES');
    expect(r.state.stack.rounds).toHaveLength(2);
    expect(r.state.stack.quiescent).toBe(true);
    expect(r.state.stack.changes[0]).toMatchObject({ component: 'mailer', from: 'Postmark', to: 'Amazon SES' });
  });

  // R: FR-628
  it('a replacement that is itself malformed is refused and the old component stays', async () => {
    const challenge = challengeScript({
      'mailer@1': (b) => { b.answers[2] = { q: 'lockin', answer: 'x', decision: 'change', replacement: { id: 'mailer', tool: 'SES' } }; return b; },
    });
    const { state, m } = await planned({ challenge });
    const r = await runStack(state, m);
    expect(r.state.plan.components.find((c) => c.id === 'mailer').tool).toBe('Postmark');
    expect(r.state.stack.blocker.kind).toBe('model');
  });
});

describe('growing the final form (FR-629)', () => {
  // R: FR-629
  it('records the growth and opens a spec question for a human to confirm it', async () => {
    const challenge = challengeScript({
      'refund-api@1': (b) => { b.answers[4] = { q: 'final-form', answer: 'a queue would allow bulk refunds', decision: 'grow-final-form', growth: 'Bulk refunds through a durable job queue' }; return b; },
    });
    const { state, m } = await planned({ challenge });
    const r = await runStack(state, m);
    expect(r.state.stack.growth).toEqual([expect.objectContaining({ text: 'Bulk refunds through a durable job queue', component: 'refund-api' })]);
    expect(r.state.pendingFollowUps.some((f) => /Bulk refunds through a durable job queue/.test(f.prompt))).toBe(true);
    expect(r.state.approved).toBe(false);
  });
});

describe('budget caps (FR-630)', () => {
  // R: FR-630
  it('stops at max_model_calls, records the stop as a blocker for a human, and never marks the plan final', async () => {
    const { state, m } = await planned();
    const before = state.usage.calls; // the spec's own ambition, compare and plan calls count too
    const r = await runStack(state, m, { budget: { ...DEFAULT_BUDGET, maxCalls: before + 2 } });
    expect(r.state.usage.calls).toBe(before + 2);
    expect(r.state.stack.blocker.kind).toBe('budget');
    expect(r.state.stack.blocker.message).toMatch(/max_model_calls/);
    expect(r.state.stack.blocker.message).toMatch(/human/);
    expect(planIsFinal(r.state)).toBe(false);
    expect(m.calls.filter((c) => c.task === 'stack-challenge')).toHaveLength(2);
  });

  // R: FR-630
  it('stops at max_cost_usd', async () => {
    const { state, m } = await planned({ usage: { input_tokens: 400000, output_tokens: 50000 } });
    const r = await runStack(state, m, { budget: { ...DEFAULT_BUDGET, maxCostUsd: 3 } });
    expect(r.state.stack.blocker.kind).toBe('budget');
    expect(r.state.stack.blocker.message).toMatch(/max_cost_usd/);
  });

  // R: FR-630
  it('drafting the plan also goes through the caps', async () => {
    const m = planModel();
    const r = await draftPlan(await approvedSpec(), m, { budget: { ...DEFAULT_BUDGET, maxCalls: 0 } });
    expect(r.state.plan).toBeFalsy();
    expect(r.blocker.kind).toBe('budget');
    expect(m.calls).toHaveLength(0);
  });
});

describe('finality and status (FR-631)', () => {
  // R: FR-631
  it('a plan is final only when approved, quiescent and no stack question is open; status shows it', async () => {
    const { state, m } = await planned();
    expect(planIsFinal(state)).toBe(false);
    expect(stackStatus(state)).toMatch(/not challenged yet/);
    const r = await runStack(state, m);
    expect(planIsFinal(r.state)).toBe(true);
    expect(r.state.plan.status).toBe('final');
    expect(stackStatus(r.state)).toMatch(/quiescent after 1 round/);
    expect(stackStatus(r.state)).toMatch(/plan FINAL/);
  });

  // R: FR-631
  it('after new questions are answered and the spec re-approved the loop confirms and the plan becomes final', async () => {
    let first = true;
    const challenge = (input) => {
      const b = { answers: STACK_QUESTIONS.map((q) => ({ q: q.key, answer: 'ok', decision: 'accept' })) };
      if (first && input.component.id === 'payments') { first = false; b.answers[3] = { q: 'down', answer: 'refunds stall', decision: 'add-question', question: 'How are stalled refunds retried?' }; }
      return b;
    };
    const { state, m } = await planned({ challenge });
    let r = await runStack(state, m);
    expect(planIsFinal(r.state)).toBe(false);
    const q = r.state.pendingFollowUps.find((f) => /stalled refunds/.test(f.prompt));
    let s = applyAnswer(r.state, q.id, 'D: Retry with backoff for an hour, then alert the finance channel and leave the order paid.');
    const a = approve(s, 'Eric');
    expect(a.blockers).toEqual([]);
    r = await runStack(a.state, m);
    expect(planIsFinal(r.state)).toBe(true);
  });

  // R: FR-631
  it('a human may resolve a recorded blocker with a written reason; without a reason it is refused', async () => {
    const { state, m } = await planned();
    const r = await runStack(state, m, { budget: { ...DEFAULT_BUDGET, maxCalls: state.usage.calls + 1 } });
    expect(r.state.stack.blocker.kind).toBe('budget');
    expect(() => resolveStackBlocker(r.state, '', 'Eric')).toThrow(/reason/);
    const done = resolveStackBlocker(r.state, 'owner reviewed the stack by hand', 'Eric');
    expect(done.stack.blocker).toBeNull();
    expect(done.stack.resolved[0]).toMatchObject({ by: 'Eric', reason: 'owner reviewed the stack by hand' });
    expect(planIsFinal(done)).toBe(true);
  });
});

describe('who may resolve a blocker (FR-636)', () => {
  // R: FR-636
  it('an agent identity cannot resolve a blocker outside agent mode, a named human can, and the refusal is logged', async () => {
    const { state, m } = await planned();
    const r = await runStack(state, m, { budget: { ...DEFAULT_BUDGET, maxCalls: state.usage.calls + 1 } });
    expect(() => resolveStackBlocker(r.state, 'looks fine to me', 'Claude', { actor: 'agent' })).toThrow(/agent may not stack resolve unless answer_mode is agent/i);
    expect(r.state.stack.blocker).toBeTruthy();
    const ok = resolveStackBlocker(r.state, 'owner reviewed', 'Eric');
    expect(ok.stack.blocker).toBeNull();
    // in agent mode the agent may resolve
    const agentMode = { ...r.state, answerMode: 'agent' };
    expect(resolveStackBlocker(agentMode, 'agent mode run', 'agent', { actor: 'agent' }).stack.blocker).toBeNull();
  });

  // R: FR-636
  it('the model\'s own decisions never resolve a blocker: a clean run after a cap still leaves the cap blocker until a human acts', async () => {
    let n = 0;
    const challenge = (input) => ({ answers: STACK_QUESTIONS.map((q, i) => (i === 0 && input.component.id === 'mailer' ? { q: q.key, answer: 'again', decision: 'add-question', question: `Q ${++n}?` } : { q: q.key, answer: 'ok', decision: 'accept' })) });
    const { state, m } = await planned({ challenge });
    const r = await runStack(state, m, { maxRounds: 2 });
    expect(r.state.stack.blocker.kind).toBe('cap');
    expect(r.state.stack.resolved).toEqual([]);
  });
});
