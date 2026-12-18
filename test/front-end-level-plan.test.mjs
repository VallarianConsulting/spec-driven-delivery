import { describe, it, expect } from 'vitest';
import { draftPlan, renderPlanMd } from '../src/discover/plan.mjs';
import { PLAN, clone, planModel, approvedSpec } from './fixtures/v2-plan.mjs';
import { withScreens } from './fixtures/front-end-level.mjs';

// T-1404 (spec 015 FR-1403): the answered level sets the screen's front-end stack in the plan. Red first.
describe('the level sets the front end in the plan (FR-1403)', () => {
  // R: FR-1403
  it('Immersive puts React Three Fiber on the screen\'s component, in plan.frontEnd and in plan.md', async () => {
    const m = planModel();
    const { state } = await draftPlan(await withScreens('C'), m);
    const fe = state.plan.frontEnd.find((f) => f.box === 'admin-ui');
    expect(fe).toMatchObject({ level: 'immersive', component: 'admin-ui' });
    expect(fe.stack).toMatch(/three\.js through React Three Fiber/);
    expect(fe.stack).toMatch(/physics engine/);
    expect(state.plan.components.find((c) => c.id === 'admin-ui').tool).toMatch(/React Three Fiber/);
    const md = renderPlanMd(state);
    expect(md).toMatch(/## Front end/);
    expect(md).toMatch(/Admin refund button: Immersive/);
  });

  // R: FR-1403
  it('Clean and Graphical put their own stack, and a component that already names React is left as it is', async () => {
    const clean = (await draftPlan(await withScreens('A'), planModel())).state.plan;
    expect(clean.frontEnd[0]).toMatchObject({ level: 'clean', stack: 'React + Vite, a component kit, Motion for small transitions' });
    expect(clean.components.find((c) => c.id === 'admin-ui').tool).toBe('React admin panel (existing)');
    const g = (await draftPlan(await withScreens('B'), planModel())).state.plan;
    expect(g.frontEnd[0].stack).toMatch(/a chart library, illustrated empty and loading states/);
    expect(g.frontEnd[0].stack).not.toMatch(/three\.js/);
  });

  // R: FR-1403
  it('a plan that chose something that is not React for the screen gets the level\'s stack written on it', async () => {
    const p = clone(PLAN);
    p.components[0].tool = 'Server-rendered form';
    const { state } = await draftPlan(await withScreens('B'), planModel({ plan: p }));
    expect(state.plan.components[0].tool).toMatch(/^Server-rendered form; front end: React \+ Vite/);
  });

  // R: FR-1403
  it('tells the model which screens are decided, with the rule that plain HTML is never the answer', async () => {
    const m = planModel();
    await draftPlan(await withScreens('C'), m);
    const input = m.calls.find((c) => c.task === 'plan').input;
    expect(input.screens).toEqual([{ box: 'admin-ui', label: 'Admin refund button', level: 'Immersive', stack: expect.stringMatching(/React Three Fiber/) }]);
  });

  // R: FR-1403
  it('an existing screen is kept as it is, and a spec with no screen has no front end at all', async () => {
    const { state } = await draftPlan(await withScreens('A'), planModel());
    expect(state.plan.frontEnd.find((f) => f.box === 'old')).toMatchObject({ keep: true });
    expect(renderPlanMd(state)).toMatch(/Old reports page: keep the existing look/);
    const none = (await draftPlan(await approvedSpec(), planModel())).state;
    expect(none.plan.frontEnd).toEqual([]);
    expect(renderPlanMd(none)).not.toMatch(/## Front end/);
  });

  // R: FR-1403
  it('a custom React answer sets that stack as the level', async () => {
    const { state } = await draftPlan(await withScreens('D: Next.js with React and Motion'), planModel());
    expect(state.plan.frontEnd[0]).toMatchObject({ level: 'custom', stack: 'Next.js with React and Motion' });
  });
});
