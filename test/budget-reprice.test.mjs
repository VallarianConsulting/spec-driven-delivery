import { describe, it, expect } from 'vitest';
import { metered, BudgetError } from '../src/discover/v2.mjs';

// A fake model that reports a fixed token use per call.
const model = (inT, outT) => ({ lastUsage: null, async run() { this.lastUsage = { input_tokens: inT, output_tokens: outT }; return { ok: 1 }; } });
const paid = { maxCalls: 100, maxCostUsd: 2.0, pricing: { in: 3, out: 15 } };
const free = { maxCalls: 100, maxCostUsd: 2.0, pricing: { in: 0, out: 0 } };

describe('budget is priced from token counts at the current pricing', () => {
  // R: FR-710
  it('stores token totals with every call', async () => {
    const { state } = await metered({ usage: null }, model(1000, 200), 't', {}, paid);
    expect(state.usage).toMatchObject({ calls: 1, inTok: 1000, outTok: 200, maxInTok: 1000, maxOutTok: 200 });
    expect(state.usage.usd).toBeCloseTo((1000 * 3 + 200 * 15) / 1e6, 6);
  });

  // R: FR-710
  it('a spend that hit the cap at paid prices runs again once pricing is set to 0', async () => {
    // 400k in + 40k out at $3/$15 = $1.80 per call: the second call would pass $2.
    let st = (await metered({ usage: null }, model(400000, 40000), 't', {}, paid)).state;
    await expect(metered(st, model(400000, 40000), 't', {}, paid)).rejects.toBeInstanceOf(BudgetError);
    st = (await metered(st, model(400000, 40000), 't', {}, free)).state;
    expect(st.usage.calls).toBe(2);
    expect(st.usage.usd).toBe(0);
  });

  // R: FR-710
  it('an old state with only a dollar figure counts as 0 under free pricing, and stands under paid pricing', async () => {
    const legacy = { usage: { calls: 53, usd: 1.649301, maxCall: 0.37107 } };
    await expect(metered(legacy, model(10, 10), 't', {}, paid)).rejects.toBeInstanceOf(BudgetError);
    const { state } = await metered(legacy, model(10, 10), 't', {}, free);
    expect(state.usage.calls).toBe(54);
  });

  // R: FR-710
  it('the cap still stops paid runs', async () => {
    let st = { usage: null };
    st = (await metered(st, model(400000, 40000), 't', {}, paid)).state;
    await expect(metered(st, model(1, 1), 't', {}, paid)).rejects.toBeInstanceOf(BudgetError);
  });
});
