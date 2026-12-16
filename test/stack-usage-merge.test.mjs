import { describe, it, expect } from 'vitest';
import { draftPlan } from '../src/discover/plan.mjs';
import { runStack } from '../src/discover/stack.mjs';
import { FakeModel } from '../src/discover/model.mjs';
import { SCRIPT } from './fixtures/v2-scenario.mjs';
import { PLAN, approvedSpec, ALL_ACCEPT } from './fixtures/v2-plan.mjs';

const free = { maxCalls: 500, maxCostUsd: 2.0, pricing: { in: 0, out: 0 } };
const paid = { maxCalls: 500, maxCostUsd: 100, pricing: { in: 3, out: 15 } };
const mk = () => { const m = new FakeModel({ ...SCRIPT, plan: PLAN, 'stack-challenge': (i) => ALL_ACCEPT(i.component.id) }); m.usage = { input_tokens: 1000, output_tokens: 100 }; return m; };
const planned = async (m) => (await draftPlan(await approvedSpec(), m)).state;

describe('parallel stack batches add up spend correctly (FR-711, FR-710)', () => {
  // R: FR-711
  it('an old dollar-only spend under free pricing never goes negative and ends at 0', async () => {
    const m = mk();
    const st = { ...(await planned(m)), usage: { calls: 53, usd: 1.649301, maxCall: 0.37107 } };
    const seen = [];
    const r = await runStack(st, m, { budget: free, concurrency: 2, onProgress: (s) => seen.push(s.usage.usd) });
    expect(Math.min(...seen)).toBeGreaterThanOrEqual(0);
    expect(r.state.usage.usd).toBe(0);
    expect(r.state.usage.calls).toBeGreaterThan(53);
  });

  // R: FR-711
  it('under paid pricing the merged spend equals the price of the merged token totals', async () => {
    const m = mk();
    const r = await runStack(await planned(m), m, { budget: paid, concurrency: 3 });
    const u = r.state.usage;
    expect(u.usd).toBeCloseTo((u.inTok * 3 + u.outTok * 15) / 1e6, 6);
  });
});
