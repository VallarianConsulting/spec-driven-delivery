import { describe, it, expect } from 'vitest';
import { draftPlan } from '../src/discover/plan.mjs';
import { runStack, DEFAULT_STACK_CONCURRENCY } from '../src/discover/stack.mjs';
import { FakeModel } from '../src/discover/model.mjs';
import { SCRIPT } from './fixtures/v2-scenario.mjs';
import { PLAN, approvedSpec, ALL_ACCEPT } from './fixtures/v2-plan.mjs';

// A model whose stack-challenge calls take time, so overlap can be measured.
function slowModel(challenge, { delay = 20 } = {}) {
  const m = new FakeModel({ ...SCRIPT, plan: PLAN, 'stack-challenge': challenge });
  m.live = 0; m.peak = 0;
  const run = m.run.bind(m);
  m.run = async (task, input) => {
    if (task !== 'stack-challenge') return run(task, input);
    m.live++; m.peak = Math.max(m.peak, m.live);
    await new Promise((r) => setTimeout(r, delay));
    try { return await run(task, input); } finally { m.live--; }
  };
  return m;
}
const planned = async (m) => (await draftPlan(await approvedSpec(), m)).state;

describe('stack challenge runs in parallel and converges (FR-711)', () => {
  // R: FR-711
  it('challenges up to stack_concurrency components at once (default 3), never more', async () => {
    expect(DEFAULT_STACK_CONCURRENCY).toBe(3);
    const m = slowModel((i) => ALL_ACCEPT(i.component.id));
    await runStack(await planned(m), m);
    expect(m.peak).toBe(3);
    const m1 = slowModel((i) => ALL_ACCEPT(i.component.id));
    await runStack(await planned(m1), m1, { concurrency: 1 });
    expect(m1.peak).toBe(1);
  });

  // R: FR-711
  it('shows the model what is already on the record for the component, so a reworded repeat is not raised', async () => {
    const seen = [];
    const challenge = (i) => {
      seen.push({ id: i.component.id, round: i.round, onRecord: i.onRecord });
      const b = ALL_ACCEPT(i.component.id);
      // An honest model: raises the question only if it is not already on the record.
      if (i.component.id === 'payments' && !i.onRecord.questions.length) b.answers[0] = { q: 'security', answer: 'key scope is wide', decision: 'add-question', question: 'Which Stripe key scope may the refund service hold?' };
      return b;
    };
    const m = slowModel(challenge);
    const r = await runStack(await planned(m), m);
    const pay2 = seen.find((s) => s.id === 'payments' && s.round === 2);
    expect(pay2.onRecord.questions).toEqual(['Which Stripe key scope may the refund service hold?']);
    expect(r.state.stack.quiescent).toBe(true);
    expect(r.state.stack.rounds).toHaveLength(2);
  });

  // R: FR-711
  it('hands the state over after every batch, so a stop part-way loses nothing', async () => {
    const saves = [];
    const m = slowModel((i) => ALL_ACCEPT(i.component.id));
    await runStack(await planned(m), m, { onProgress: (s) => saves.push(s.usage?.calls ?? 0) });
    // 4 components at width 3: two batches, then the round end.
    expect(saves.length).toBeGreaterThanOrEqual(3);
    expect(saves[0]).toBeLessThan(saves[saves.length - 1]);
  });

  // R: FR-711
  it('replies are applied in plan order whatever order the calls finish in', async () => {
    const m = slowModel((i) => ALL_ACCEPT(i.component.id));
    const r = await runStack(await planned(m), m);
    expect([...new Set(r.state.stack.rounds[0].entries.map((e) => e.component))]).toEqual(PLAN.components.map((c) => c.id));
  });
});
