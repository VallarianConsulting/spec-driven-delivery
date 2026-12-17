import { describe, it, expect } from 'vitest';
import { metered, BudgetError, budgetOf, roleUsage, pricedUsage, startSpec } from '../src/discover/v2.mjs';
import { buildView } from '../src/dashboard/view.mjs';
import { RoleRouter } from '../src/config/roles.mjs';
import { resolveModel, AnthropicModel, DEFAULT_ANTHROPIC_MODEL, NO_MODEL_MESSAGE } from '../src/discover/model.mjs';
import { main } from '../src/discover/spec-cli.mjs';
import { mkdtempSync, rmSync, writeFileSync, mkdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

// A model that reports a fixed token use per call.
const sub = (inT, outT) => ({ lastUsage: null, async run() { this.lastUsage = { input_tokens: inT, output_tokens: outT }; return { ok: 1 }; } });
const M = 1e6;
const router = () => new RoleRouter({ models: { interviewer: sub(M, 0), writer: sub(M, 0), reviewer: sub(M, 0) } });
const CFG = { max_model_calls: 3, max_cost_usd: 100, price_in_per_mtok: 3, roles: { interviewer: { price_in_per_mtok: 1 }, writer: { price_in_per_mtok: 10 }, reviewer: { price_in_per_mtok: 0 } } };

describe('one shared budget across roles (FR-907)', () => {
  it('counts calls from every role against the one max_model_calls', async () => {
    const r = router(); const b = budgetOf(CFG);
    let st = { usage: null };
    for (const t of ['options', 'plan', 'review']) st = (await metered(st, r, t, {}, b)).state;
    expect(st.usage.calls).toBe(3);
    await expect(metered(st, r, 'options', {}, b)).rejects.toBeInstanceOf(BudgetError);
  });

  it('counts cost from every role against the one max_cost_usd', async () => {
    const r = router(); const b = { ...budgetOf(CFG), maxCalls: 50, maxCostUsd: 10.5 };
    let st = (await metered({ usage: null }, r, 'plan', {}, b)).state; // writer: 1M in at $10
    await expect(metered(st, r, 'options', {}, b)).rejects.toBeInstanceOf(BudgetError); // 10 + the dearest call so far (10) passes 10.5
  });

  it('prices each call with its own role\'s prices', async () => {
    const r = router(); const b = budgetOf(CFG);
    let st = { usage: null };
    st = (await metered(st, r, 'options', {}, b)).state; // interviewer $1
    st = (await metered(st, r, 'plan', {}, b)).state; // writer $10
    st = (await metered(st, r, 'review', {}, b)).state; // reviewer $0
    expect(st.usage.usd).toBeCloseTo(11, 6);
    // and the price is re-applied from the stored tokens, as every spend is
    expect(pricedUsage(st.usage, b).usd).toBeCloseTo(11, 6);
    expect(pricedUsage(st.usage, { ...b, rolePricing: { ...b.rolePricing, writer: { in: 20, out: 0 } } }).usd).toBeCloseTo(21, 6);
  });

  it('records calls and cost per role, and the dashboard status shows them', async () => {
    const r = router(); const b = budgetOf(CFG);
    let st = { usage: null };
    for (const t of ['options', 'chat-turn', 'plan', 'review']) st = (await metered(st, r, t, {}, { ...b, maxCalls: 10 })).state;
    expect(roleUsage(st.usage, b)).toEqual({ interviewer: { calls: 2, usd: 2 }, writer: { calls: 1, usd: 10 }, reviewer: { calls: 1, usd: 0 } });
    const root = mkdtempSync(join(tmpdir(), 'rb-'));
    const dir = join(root, 'specs', '001-x'); mkdirSync(dir, { recursive: true });
    const state = { ...startSpec({ idea: 'x', answerMode: 'human' }), usage: st.usage };
    const v = buildView({ root, dir, state, config: CFG, human: null, arch: {}, rows: [] });
    expect(v.header.byRole).toEqual({ interviewer: { calls: 2, usd: 2 }, writer: { calls: 1, usd: 10 }, reviewer: { calls: 1, usd: 0 } });
    expect(v.header.calls).toBe(4);
    rmSync(root, { recursive: true, force: true });
  });

  it('a single model leaves the usage as it was: no per-role record', async () => {
    const st = (await metered({ usage: null }, sub(1000, 200), 'options', {}, budgetOf({}))).state;
    expect(st.usage.byRole).toBeUndefined();
    expect(roleUsage(st.usage, budgetOf({}))).toEqual({});
  });
});

describe('Fable is the default for every role (FR-910)', () => {
  it('with no model configured and ANTHROPIC_API_KEY set, every role uses Fable', () => {
    const { model } = resolveModel({ env: { ANTHROPIC_API_KEY: 'k' }, config: { roles: { writer: {} } }, fetch: async () => ({}) });
    for (const role of ['interviewer', 'writer', 'reviewer']) {
      expect(model.models[role]).toBeInstanceOf(AnthropicModel);
      expect(model.models[role].model).toBe(DEFAULT_ANTHROPIC_MODEL);
    }
    expect(DEFAULT_ANTHROPIC_MODEL).toMatch(/fable/);
    expect(resolveModel({ env: { ANTHROPIC_API_KEY: 'k' }, config: {} }).model.model).toBe(DEFAULT_ANTHROPIC_MODEL);
  });

  it('with nothing configured and no key it keeps saying "skipped: no model configured" and never passes', async () => {
    expect(resolveModel({ env: {}, config: {} })).toEqual({ model: null, note: NO_MODEL_MESSAGE });
    expect(resolveModel({ env: {}, config: { roles: { writer: {} } } })).toEqual({ model: null, note: NO_MODEL_MESSAGE });
    const root = mkdtempSync(join(tmpdir(), 'nm-'));
    const lines = [];
    await main(['--root', root, 'start', 'a tiny idea about a calendar'], { cwd: root, env: {}, out: (s) => lines.push(s), err: (s) => lines.push(s) });
    const code = await main(['--root', root, 'ambition', 'run'], { cwd: root, env: {}, out: (s) => lines.push(s), err: (s) => lines.push(s) });
    expect(code).toBe(4);
    expect(lines.join('\n')).toContain(NO_MODEL_MESSAGE);
    rmSync(root, { recursive: true, force: true });
  });
});

// R: FR-907
// R: FR-910
