// Who may do what (spec 006 FR-652). Outside agent mode an agent may PROPOSE
// ambition items, but may not decide them, set the tier below the floor, or
// grant allow-thin. Returns the refusal text, or null when allowed.
import { TIERS, estimateFloor } from './v2.mjs';

// FR-744: in lead mode the lead agent decides the spec's calls too (ambition/compare items, tier, allow-thin,
// stack resolve); the named person who presses Done ratifies them (FR-743). Pressing Done and undo stay a person's.
const LEAD_PERSON_ONLY = new Set(['press done', 'undo', 'close', 'reopen']);

export function agentRefusal(state, verb, by, { tier = null } = {}) {
  if (by !== 'agent' || state.answerMode === 'agent') return null;
  if (state.answerMode === 'lead' && !LEAD_PERSON_ONLY.has(verb)) return null;
  const why = `the agent may not ${verb} unless answer_mode is agent (it is ${state.answerMode}): a human decides`;
  if (verb === 'tier') {
    const floor = estimateFloor(state).tier;
    if (TIERS.indexOf(tier) >= TIERS.indexOf(floor)) return null;
    return `the agent may not set the tier below the floor (${floor}) unless answer_mode is agent (it is ${state.answerMode}): a human decides`;
  }
  return why;
}

export function logRefusal(state, verb, by, reason) {
  return { ...state, log: [...state.log, { ev: 'refused', verb, by, reason }] };
}
