// Discovery v2, stage 2 — B7: every stack choice is antagonized (spec 006
// FR-625..FR-631). Each component gets a round of five questions; every answer
// carries one decision. Full rounds repeat over the whole stack until one adds
// nothing new (quiescence) or the round cap is hit, which is a recorded
// blocker, never a pass. All model calls go through the budget caps.
import { metered, BudgetError, RefusalError } from './v2.mjs';
import { componentProblems, normalizeComponent, totalCost } from './plan.mjs';
import { NO_MODEL_MESSAGE } from './model.mjs';

export const DEFAULT_MAX_STACK_ROUNDS = 5;

export const STACK_QUESTIONS = [
  { key: 'security', ask: 'Does this component open any new security hole?' },
  { key: 'price', ask: 'What does it cost if its price triples?' },
  { key: 'lockin', ask: 'How locked in are we, and what is the exit?' },
  { key: 'down', ask: 'What breaks if it is down?' },
  { key: 'final-form', ask: 'Does it unlock a more ambitious final form?' },
];
export const DECISIONS = ['accept', 'change', 'add-question', 'grow-final-form'];

const fresh = () => ({ rounds: [], quiescent: false, confirmNeeded: false, humanResolved: false, blocker: null, questions: [], growth: [], changes: [], resolved: [] });
const sig = (s) => String(s).trim().toLowerCase().replace(/\s+/g, ' ');
const has = (v) => typeof v === 'string' && v.trim().length > 0;

// Checks one model reply for one component; returns the ordered answers or the
// problems. Applying nothing until the whole reply is sound keeps a half-valid
// reply from changing the plan.
function readReply(reply, comp) {
  const problems = [];
  const list = Array.isArray(reply && reply.answers) ? reply.answers : [];
  const out = [];
  for (const q of STACK_QUESTIONS) {
    const a = list.find((x) => x && x.q === q.key);
    if (!a) { problems.push(`no answer to "${q.key}"`); continue; }
    if (!has(a.answer)) problems.push(`"${q.key}": empty answer`);
    if (!DECISIONS.includes(a.decision)) { problems.push(`"${q.key}": decision must be one of ${DECISIONS.join(', ')}`); continue; }
    if (a.decision === 'change') {
      const rep = a.replacement;
      const rp = rep && typeof rep === 'object' ? componentProblems(rep) : ['no replacement component'];
      if (!rp.length && rep.id !== comp.id) rp.push(`replacement id ${rep.id} must stay ${comp.id}`);
      for (const x of rp) problems.push(`"${q.key}": ${x}`);
    }
    if (a.decision === 'add-question' && !has(a.question)) problems.push(`"${q.key}": add-question needs the question`);
    if (a.decision === 'grow-final-form' && !has(a.growth)) problems.push(`"${q.key}": grow-final-form needs the growth text`);
    out.push(a);
  }
  return { problems, answers: out };
}

const openStackQuestions = (state) => state.pendingFollowUps.filter((f) => /^stack-/.test(f.id) && !(f.id in state.answers));

export function planIsFinal(state) {
  const s = state.stack;
  if (!state.plan || !s || !state.approved || s.blocker) return false;
  if (!(s.quiescent || s.humanResolved)) return false;
  if (s.confirmNeeded) return false;
  return openStackQuestions(state).length === 0;
}

const plural = (n, w) => `${n} ${w}${n === 1 ? '' : 's'}`;
export function stackStatus(state) {
  const plan = state.plan;
  if (!plan) return 'stack: not planned (run `spec plan` on an approved spec)';
  const s = state.stack;
  const n = plan.components.length;
  if (!s || !s.rounds.length) return `stack: plan drafted (${plural(n, 'component')}), not challenged yet`;
  if (s.blocker) return `stack: BLOCKED after ${plural(s.rounds.length, 'round')}: ${s.blocker.message}`;
  const final = planIsFinal(state);
  const why = [];
  if (!state.approved) why.push('spec not approved');
  if (openStackQuestions(state).length) why.push(`${openStackQuestions(state).length} stack question(s) open`);
  if (s.confirmNeeded) why.push('a confirming round is needed');
  if (!(s.quiescent || s.humanResolved)) why.push('not quiescent');
  return `stack: quiescent after ${plural(s.rounds.length, 'round')} over ${plural(n, 'component')}; ${final ? 'plan FINAL' : `plan draft (${why.join('; ')})`}`;
}

export function resolveStackBlocker(state, reason, by) {
  if (!has(reason)) throw new Error('resolving a stack blocker needs a written reason');
  if (!has(by)) throw new Error('resolving a stack blocker needs the name of the human (--by)');
  const s = state.stack;
  if (!s || !s.blocker) throw new Error('there is no stack blocker to resolve');
  // An agent may propose; outside agent mode only a named human resolves (same rule as approve).
  if (/^(agent|ai|claude|model|bot)$/i.test(by.trim()) && state.answerMode !== 'agent') {
    throw new RefusalError(`the agent may not resolve a stack blocker unless answer_mode is agent (it is ${state.answerMode}): a named human resolves it`, 'AGENT_RESOLVE', state, 'stack-blocker', 'agent');
  }
  const rec = { kind: s.blocker.kind, message: s.blocker.message, by: by.trim(), reason: reason.trim() };
  const next = { ...state, stack: { ...s, blocker: null, humanResolved: true, confirmNeeded: false, resolved: [...s.resolved, rec] }, log: [...state.log, { ev: 'stack-blocker-resolved', kind: rec.kind, by: rec.by }] };
  return refreshStatus(next);
}

function refreshStatus(state) {
  return state.plan ? { ...state, plan: { ...state.plan, status: planIsFinal(state) ? 'final' : 'draft' } } : state;
}

function withdrawApproval(state, why) {
  if (!state.approved) return state;
  return { ...state, approved: false, approvedBy: null, approvedOn: null, log: [...state.log, { ev: 'approval-withdrawn', why }] };
}

export async function runStack(state, model, { maxRounds = DEFAULT_MAX_STACK_ROUNDS, budget } = {}) {
  if (!state.plan) throw new Error('there is no plan to challenge: run `spec plan` first');
  if (!model) {
    return { state: { ...state, log: [...state.log, { ev: 'stack-skipped', note: NO_MODEL_MESSAGE }] }, skipped: NO_MODEL_MESSAGE };
  }
  const cap = Number.isFinite(maxRounds) && maxRounds >= 1 ? Math.floor(maxRounds) : DEFAULT_MAX_STACK_ROUNDS;
  let cur = { ...state, stack: { ...(state.stack || fresh()), quiescent: false, humanResolved: false, blocker: null } };
  const stop = (kind, message) => { cur = { ...cur, stack: { ...cur.stack, blocker: { kind, message } }, log: [...cur.log, { ev: 'stack-stopped', kind, message }] }; };
  let opened = false;
  const pushPartial = (round) => { cur = { ...cur, stack: { ...cur.stack, rounds: [...cur.stack.rounds, { ...round, partial: true }] } }; };

  rounds:
  for (let r = 0; r < cap; r++) {
    const n = cur.stack.rounds.length + 1;
    const round = { n, entries: [], added: 0 };
    for (const id of cur.plan.components.map((c) => c.id)) {
      const comp = cur.plan.components.find((c) => c.id === id);
      let m;
      try {
        m = await metered(cur, model, 'stack-challenge', { idea: cur.idea, round: n, component: comp, questions: STACK_QUESTIONS, plan: { components: cur.plan.components.map((c) => ({ id: c.id, tool: c.tool })), connections: cur.plan.connections } }, budget);
      } catch (e) {
        if (!(e instanceof BudgetError)) throw e;
        pushPartial(round);
        stop('budget', e.message);
        break rounds;
      }
      cur = m.state;
      if (m.err) { pushPartial(round); stop('model', `the model failed challenging ${id}: ${m.err.message}`); break rounds; }
      const read = readReply(m.result, comp);
      if (read.problems.length) { pushPartial(round); stop('model', `the challenge reply for ${id} is malformed (${read.problems.join('; ')}); nothing from it was applied`); break rounds; }

      for (const a of read.answers) {
        const live = cur.plan.components.find((c) => c.id === id);
        const entry = { round: n, component: id, tool: live.tool, q: a.q, answer: a.answer.trim(), decision: a.decision, new: false };
        if (a.decision === 'change') {
          const rep = normalizeComponent(a.replacement);
          if (rep.tool !== live.tool) {
            entry.new = true;
            const components = cur.plan.components.map((c) => (c.id === id ? rep : c));
            cur = { ...cur, plan: { ...cur.plan, components, totalMonthlyUsd: totalCost(components) }, stack: { ...cur.stack, changes: [...cur.stack.changes, { component: id, from: live.tool, to: rep.tool, round: n }] } };
          }
        } else if (a.decision === 'add-question') {
          entry.question = a.question.trim();
          if (!cur.stack.questions.some((q) => sig(q.prompt) === sig(a.question))) {
            entry.new = true;
            const qid = `stack-q${cur.stack.questions.length + 1}`;
            const prompt = `[stack challenge, ${id}] ${a.question.trim()}`;
            cur = {
              ...cur,
              pendingFollowUps: [...cur.pendingFollowUps, { id: qid, prompt }],
              followUpMeta: { ...cur.followUpMeta, [qid]: 'stack' },
              stack: { ...cur.stack, questions: [...cur.stack.questions, { id: qid, component: id, prompt: a.question.trim(), round: n }] },
            };
            cur = withdrawApproval(cur, `stack challenge opened ${qid}`);
          }
        } else if (a.decision === 'grow-final-form') {
          entry.growth = a.growth.trim();
          if (!cur.stack.growth.some((g) => sig(g.text) === sig(a.growth))) {
            entry.new = true;
            const gid = `stack-g${cur.stack.growth.length + 1}`;
            const prompt = `[stack challenge, ${id}] The challenge proposes growing the final form: "${a.growth.trim()}". Accept it into the final form, or reject it, and say why.`;
            cur = {
              ...cur,
              pendingFollowUps: [...cur.pendingFollowUps, { id: gid, prompt }],
              followUpMeta: { ...cur.followUpMeta, [gid]: 'stack' },
              stack: { ...cur.stack, growth: [...cur.stack.growth, { id: gid, component: id, text: a.growth.trim(), round: n }] },
            };
            cur = withdrawApproval(cur, `stack challenge grew the final form (${gid})`);
          }
        }
        if (entry.new) { round.added++; if (a.decision === 'add-question' || a.decision === 'grow-final-form') opened = true; }
        round.entries.push(entry);
      }
    }
    cur = { ...cur, stack: { ...cur.stack, rounds: [...cur.stack.rounds, round] } };
    if (round.added === 0) { cur = { ...cur, stack: { ...cur.stack, quiescent: true }, log: [...cur.log, { ev: 'stack-quiescent', rounds: cur.stack.rounds.length }] }; break; }
  }

  if (!cur.stack.quiescent && !cur.stack.blocker) {
    stop('cap', `stack challenge reached max_stack_rounds (${cap}) without quiescence: a human decides what to do about the stack`);
  }
  cur = { ...cur, stack: { ...cur.stack, confirmNeeded: opened ? true : (cur.stack.quiescent ? false : cur.stack.confirmNeeded) } };
  return { state: refreshStatus(cur) };
}
// Budget: every challenge call is metered; a stop is stored as stack.blocker (kind budget) and shown by status.
