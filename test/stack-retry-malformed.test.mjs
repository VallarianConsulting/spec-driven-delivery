import { describe, it, expect } from 'vitest';
import { draftPlan } from '../src/discover/plan.mjs';
import { runStack } from '../src/discover/stack.mjs';
import { FakeModel } from '../src/discover/model.mjs';
import { SCRIPT } from './fixtures/v2-scenario.mjs';
import { PLAN, approvedSpec, ALL_ACCEPT } from './fixtures/v2-plan.mjs';

const planned = async (m) => (await draftPlan(await approvedSpec(), m)).state;
// A reply missing its last answer is malformed ("no answer to ...").
const cut = (id) => { const b = ALL_ACCEPT(id); b.answers = b.answers.slice(0, -1); return b; };

describe('an incomplete stack-challenge reply is asked again once (FR-712)', () => {
  // R: FR-712
  it('one malformed reply is retried and the run carries on to quiescence', async () => {
    let bad = 1;
    const m = new FakeModel({ ...SCRIPT, plan: PLAN, 'stack-challenge': (i) => (i.component.id === 'payments' && bad-- > 0 ? cut(i.component.id) : ALL_ACCEPT(i.component.id)) });
    const r = await runStack(await planned(m), m, { concurrency: 2 });
    expect(r.state.stack.blocker).toBeNull();
    expect(r.state.stack.quiescent).toBe(true);
    expect(r.state.log.some((e) => e.ev === 'stack-retry' && e.component === 'payments')).toBe(true);
  });

  // R: FR-712
  it('a reply still malformed after the one retry stops the run as before', async () => {
    const m = new FakeModel({ ...SCRIPT, plan: PLAN, 'stack-challenge': (i) => (i.component.id === 'payments' ? cut(i.component.id) : ALL_ACCEPT(i.component.id)) });
    const r = await runStack(await planned(m), m, { concurrency: 2 });
    expect(r.state.stack.blocker?.kind).toBe('model');
    expect(r.state.stack.blocker.message).toMatch(/payments is malformed/);
    expect(r.state.log.filter((e) => e.ev === 'stack-retry').length).toBe(1);
  });
});
