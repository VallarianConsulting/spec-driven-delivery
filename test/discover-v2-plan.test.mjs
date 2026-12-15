import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { mkdtempSync, rmSync, readFileSync, readdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { startSpec } from '../src/discover/v2.mjs';
import { draftPlan, validatePlan, renderDiagram, totalCost, PlanRefusal } from '../src/discover/plan.mjs';
import { writePlanFiles } from '../src/discover/plan-store.mjs';
import { saveState } from '../src/discover/store.mjs';
import { FakeModel } from '../src/discover/model.mjs';
import { PLAN, clone, planModel, approvedSpec } from './fixtures/v2-plan.mjs';

const problems = (plan, state) => validatePlan(plan, state).join('\n');

describe('plan gating (FR-620)', () => {
  // R: FR-620
  it('refuses to plan an unapproved spec, lists the approval blockers, and calls no model', async () => {
    const m = planModel();
    const s = startSpec({ idea: 'Add a refund button to the shop admin' });
    await expect(draftPlan(s, m)).rejects.toThrow(PlanRefusal);
    try { await draftPlan(s, m); } catch (e) { expect(e.blockers.join('\n')).toMatch(/unanswered: fullScope/); }
    expect(m.calls).toHaveLength(0);
  });

  // R: FR-620
  it('with no model configured it records "skipped: no model configured" loudly and stores no plan', async () => {
    const s = await approvedSpec();
    const r = await draftPlan(s, null);
    expect(r.state.plan).toBeFalsy();
    expect(r.skipped).toBe('skipped: no model configured');
    expect(r.state.log.at(-1).ev).toBe('plan-skipped');
  });
});

describe('plan shape (FR-621, FR-622, FR-623)', () => {
  // R: FR-621
  it('accepts a well-formed model plan and stores it as a draft', async () => {
    const s = await approvedSpec();
    const r = await draftPlan(s, planModel());
    expect(r.state.plan.status).toBe('draft');
    expect(r.state.plan.components).toHaveLength(4);
    expect(r.state.plan.components[1].alternatives.length).toBeGreaterThan(0);
  });

  // R: FR-621
  it('refuses a malformed plan, lists each defect and stores nothing', async () => {
    const s = await approvedSpec();
    const bad = clone(PLAN);
    delete bad.components[0].tool;
    bad.components[1].alternatives = [];
    bad.components[2].monthlyCostUsd = 'cheap';
    bad.assumptions = [];
    bad.buildOrder = ['payments'];
    bad.connections.push({ from: 'refund-api', to: 'ghost', label: 'x' });
    let err;
    try { await draftPlan(s, planModel({ plan: bad })); } catch (e) { err = e; }
    expect(err).toBeInstanceOf(PlanRefusal);
    const text = err.problems.join('\n');
    expect(text).toMatch(/admin-ui.*tool/);
    expect(text).toMatch(/refund-api.*alternative/);
    expect(text).toMatch(/payments.*monthly cost/);
    expect(text).toMatch(/assumptions/);
    expect(text).toMatch(/build order/);
    expect(text).toMatch(/ghost/);
    expect(s.plan).toBeFalsy();
  });

  // R: FR-621
  it('refuses a reply that is not a plan object, and a task with no test', async () => {
    const s = await approvedSpec();
    await expect(draftPlan(s, planModel({ plan: { nope: true } }))).rejects.toThrow(PlanRefusal);
    const bad = clone(PLAN);
    bad.tasks[0].test = '';
    expect(problems(bad, s)).toMatch(/T-001.*test/);
  });

  // R: FR-622
  it('computes the total cost itself and refuses a model total that disagrees', async () => {
    const s = await approvedSpec();
    expect(totalCost(PLAN.components)).toBe(52);
    const r = await draftPlan(s, planModel());
    expect(r.state.plan.totalMonthlyUsd).toBe(52);
    const bad = clone(PLAN);
    bad.totalMonthlyUsd = 10;
    expect(problems(bad, s)).toMatch(/total .*52/);
    const ok = clone(PLAN);
    ok.totalMonthlyUsd = 52;
    expect(problems(ok, s)).toBe('');
  });

  // R: FR-622
  it('generates a Mermaid diagram from the components and connections', async () => {
    const d = renderDiagram(PLAN);
    expect(d).toMatch(/^flowchart LR/);
    expect(d).toMatch(/admin_ui\["Admin refund button/);
    expect(d).toMatch(/refund_api -->\|refund\| payments/);
    expect(d.split('\n').filter((l) => l.includes('-->'))).toHaveLength(3);
  });

  // R: FR-623
  it('requires every requirement covered by a task, and tasks to name only real FR ids', async () => {
    const s = await approvedSpec();
    const uncovered = clone(PLAN);
    uncovered.tasks = uncovered.tasks.filter((t) => !t.fr.includes('FR-002'));
    expect(problems(uncovered, s)).toMatch(/FR-002 .*no task/);
    const ghost = clone(PLAN);
    ghost.tasks[0].fr = ['FR-999'];
    expect(problems(ghost, s)).toMatch(/FR-999/);
    const none = clone(PLAN);
    none.tasks[0].fr = [];
    expect(problems(none, s)).toMatch(/T-001.*FR/);
  });
});

describe('plan files (FR-624)', () => {
  let dir;
  beforeEach(() => { dir = mkdtempSync(join(tmpdir(), 'spec-plan-')); });
  afterEach(() => { rmSync(dir, { recursive: true, force: true }); });

  // R: FR-624
  it('writes plan.md, plan.json, stack.json and diagram.mmd with every part the plan promises', async () => {
    const s = await approvedSpec();
    const { state } = await draftPlan(s, planModel());
    saveState(dir, state);
    writePlanFiles(dir, state);
    expect(readdirSync(dir)).toEqual(expect.arrayContaining(['plan.md', 'plan.json', 'stack.json', 'diagram.mmd']));
    const md = readFileSync(join(dir, 'plan.md'), 'utf8');
    expect(md).toMatch(/Stripe Refunds API/);
    expect(md).toMatch(/Why: stripe is already a dependency/);
    expect(md).toMatch(/Alternatives considered: Adyen, PayPal/);
    expect(md).toMatch(/Total: \$52\.00 per month/);
    expect(md).toMatch(/500 refunds a month/);
    expect(md).toMatch(/## Build order\n1\. payments/);
    expect(md).toMatch(/T-001 .*FR-001/);
    expect(md).toMatch(/Test: POST \/refund/);
    expect(md).toMatch(/```mermaid\nflowchart LR/);
    expect(JSON.parse(readFileSync(join(dir, 'plan.json'), 'utf8')).totalMonthlyUsd).toBe(52);
    expect(JSON.parse(readFileSync(join(dir, 'stack.json'), 'utf8')).components).toHaveLength(4);
    expect(readFileSync(join(dir, 'diagram.mmd'), 'utf8')).toMatch(/^flowchart LR/);
  });
});
