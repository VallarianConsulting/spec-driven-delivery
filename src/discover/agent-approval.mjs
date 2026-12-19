// Spec 022 FR-2090: in lead mode a named agent on the approvers list may approve a spec for a named human.
// The approval line carries both names and a fixed tag, so an agent approval is never mistaken for a human one.
export const AGENT_TAG = '(agent approval, lead mode)';
export const agentApprovalName = (agent, human) => `${agent} for ${human} ${AGENT_TAG}`;
const NAME_RE = /^(.+?) for (.+) \(agent approval, lead mode\)$/;

// { agent, for } when this approvedBy value is an agent approval, else null.
export function approverOf(approvedBy) {
  const m = NAME_RE.exec(String(approvedBy || '').trim());
  return m ? { agent: m[1], for: m[2] } : null;
}

// The gate: { ok: true, name } or { ok: false, reason } with a plain reason.
export function agentGate(state, agent, approvers, forHuman = '') {
  const a = String(agent || '').trim();
  if (!a) return { ok: false, reason: 'an agent approval needs the agent name: --as <agent>' };
  if (state.answerMode !== 'lead') return { ok: false, reason: `an agent may approve only in lead mode (answer_mode is ${state.answerMode}): a named human approves` };
  const list = (Array.isArray(approvers) ? approvers : []).filter((e) => e && e.agent && e.for);
  if (!list.length) return { ok: false, reason: 'there is no approvers list in the settings, so agents may not approve: a named human approves' };
  const mine = list.filter((e) => e.agent === a);
  if (!mine.length) return { ok: false, reason: `${a} is not on the approvers list: a named human approves` };
  const want = String(forHuman || '').trim();
  const hit = want ? mine.find((e) => e.for === want) : mine.length === 1 ? mine[0] : null;
  if (!hit) return { ok: false, reason: want ? `${a} is not listed to approve for ${want}` : `${a} is listed for more than one human (${mine.map((e) => e.for).join(', ')}): pass --for <human>` };
  return { ok: true, name: agentApprovalName(a, hit.for) };
}
