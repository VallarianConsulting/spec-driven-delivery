import { applyAnswer } from '../../src/discover/v2.mjs';
import { approvedSpec } from './v2-plan.mjs';

// The refund scenario's screen is the plan component "admin-ui" (a box with the same id).
export const withScreens = async (levelAnswer, { isNew = true } = {}) => {
  const st = await approvedSpec();
  let s = { ...st, shapes: { boxes: { 'admin-ui': { label: 'Admin refund button', kind: 'screen', new: isNew }, old: { label: 'Old reports page', kind: 'screen', new: false } } } };
  if (levelAnswer) s = applyAnswer(s, 'shape:admin-ui:screen:level', levelAnswer);
  return { ...s, approved: true };
};
