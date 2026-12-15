import { describe, it, expect } from 'vitest';
import { applyAnswer, approvalBlockers, approve, renderV2, v2Questions } from '../src/discover/v2.mjs';
import { completeSpec } from './fixtures/v2-scenario.mjs';

describe('approval gate (FR-613)', () => {
  // R: FR-613
  it('a fully answered, fully expanded spec has no blockers and can be approved by a named human', async () => {
    const s = await completeSpec();
    expect(approvalBlockers(s)).toEqual([]);
    const r = approve(s, 'Eric Newbury', { date: '2026-12-16' });
    expect(r.approved).toBe(true);
    const md = renderV2(r.state);
    expect(md).toMatch(/^Status: APPROVED/m);
    expect(md).toMatch(/^APPROVED: Eric Newbury 2026-12-16$/m);
  });

  // R: FR-613
  it('approval needs a human name, and a refused approval changes nothing', async () => {
    const s = await completeSpec();
    expect(approve(s, '', {}).approved).toBe(false);
    const r = approve(s, '  ');
    expect(r.approved).toBe(false);
    expect(r.state.approved).toBe(false);
    expect(renderV2(r.state)).toMatch(/DRAFT/);
  });

  // R: FR-613
  it('lists every blocker at once, not just the first', async () => {
    const full = await completeSpec();
    const s = { ...full, ambition: null, compare: null, thinAllow: {}, answers: { ...full.answers }, meta: { ...full.meta } };
    delete s.answers['f-money'];
    delete s.answers['probe:FR-001:demo'];
    const r = approve(s, 'Eric Newbury');
    expect(r.approved).toBe(false);
    expect(r.blockers.join('\n')).toMatch(/f-money/);
    expect(r.blockers.join('\n')).toMatch(/probe:FR-001:demo/);
    expect(r.blockers.join('\n')).toMatch(/ambition pass not run/);
    expect(r.blockers.join('\n')).toMatch(/compare-to-best not run/);
  });

  // R: FR-613
  it('a [NEEDS CLARIFICATION] marker blocks approval even with everything else done (FR-107 stands)', async () => {
    let s = await completeSpec();
    s = applyAnswer(s, 'who', 'D: [NEEDS CLARIFICATION: which staff role approves refunds over the limit?]');
    const r = approve(s, 'Eric Newbury');
    expect(r.approved).toBe(false);
    expect(r.blockers.join('\n')).toMatch(/NEEDS CLARIFICATION/);
  });

  // R: FR-613
  it('changing an answer after approval withdraws the approval', async () => {
    const s = await completeSpec();
    const approved = approve(s, 'Eric Newbury').state;
    expect(approved.approved).toBe(true);
    const changed = applyAnswer(approved, 'goal', 'D: A different goal entirely, written out so that the change is a real revision of the goal.');
    expect(changed.approved).toBe(false);
    expect(renderV2(changed)).toMatch(/DRAFT/);
  });

  // R: FR-613
  it('every forced question, follow-up and probe in the scenario was actually required', async () => {
    const s = await completeSpec();
    const required = v2Questions(s).filter((q) => q.required);
    expect(required.length).toBeGreaterThan(30);
    for (const q of required) expect(s.answers[q.id], q.id).toBeDefined();
  });
});
