import { describe, it, expect } from 'vitest';
import { draftPlan } from '../src/discover/plan.mjs';
import { runStack } from '../src/discover/stack.mjs';
import { planModel, challengeScript } from './fixtures/v2-plan.mjs';
import { withScreens } from './fixtures/front-end-level.mjs';

// T-1405 (spec 015 FR-1403): the stack round may challenge a library inside the stack, never React or, for Immersive, three.js. Red first.
const change = (tool, extra = {}) => challengeScript({
  'admin-ui@1': (b) => {
    b.answers[1] = { q: 'price', answer: 'swap it', decision: 'change', replacement: { id: 'admin-ui', name: 'Admin refund button', tool, reason: 'cheaper', alternatives: ['what we had'], monthlyCostUsd: 0, costBasis: 'free', ...extra } };
    return b;
  },
});
const run = async (level, tool) => {
  const m = planModel({ challenge: change(tool) });
  const { state } = await draftPlan(await withScreens(level), m);
  return { m, r: await runStack(state, m) };
};
const toolOf = (r) => r.state.plan.components.find((c) => c.id === 'admin-ui').tool;

describe('the stack round respects the decided front end (FR-1403)', () => {
  // R: FR-1403
  it('refuses a change that drops React: the tool stays and the cut is recorded, as for any refused proposal', async () => {
    const { r } = await run('A', 'Plain HTML forms with a little JavaScript');
    expect(toolOf(r)).toBe('React admin panel (existing)');
    expect(r.state.autoCuts.some((c) => /Plain HTML forms/.test(c.what) && /front end is decided/.test(c.why))).toBe(true);
    expect(r.state.stack.rounds[0].entries.find((e) => e.component === 'admin-ui' && e.q === 'price').decision).toBe('accept');
  });

  // R: FR-1403
  it('refuses a change that drops three.js for an Immersive screen', async () => {
    const before = 'React admin panel (existing); front end:';
    const { r } = await run('C', 'React with a plain 2D canvas');
    expect(toolOf(r)).toMatch(new RegExp(`^${before.replace(/[()]/g, '\\$&')}.*React Three Fiber`));
    expect(r.state.autoCuts.some((c) => /plain 2D canvas/.test(c.what))).toBe(true);
  });

  // R: FR-1403
  it('lets it change a library inside the stack: another chart library, another physics engine', async () => {
    const g = await run('B', 'React admin panel with Visx charts');
    expect(toolOf(g.r)).toBe('React admin panel with Visx charts');
    const i = await run('C', 'React Three Fiber with Rapier physics');
    expect(toolOf(i.r)).toBe('React Three Fiber with Rapier physics');
    expect(i.r.state.autoCuts || []).toEqual([]);
  });

  // R: FR-1403
  it('tells the model the front end of the component is decided', async () => {
    const { m } = await run('C', 'React Three Fiber with Rapier physics');
    const input = m.calls.find((c) => c.task === 'stack-challenge' && c.input.component.id === 'admin-ui').input;
    expect(input.decided).toMatch(/Immersive/);
    expect(input.decided).toMatch(/React Three Fiber/);
    const other = m.calls.find((c) => c.task === 'stack-challenge' && c.input.component.id === 'payments').input;
    expect(other.decided).toBeUndefined();
  });
});
