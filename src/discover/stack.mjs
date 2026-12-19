// Discovery v2, stage 2 — B7: every stack choice is antagonized (spec 006
// FR-625..FR-631). Each component gets a round of five questions; every answer
// carries one decision. Full rounds repeat over the whole stack until one adds
// nothing new (quiescence) or the round cap is hit, which is a recorded
// blocker, never a pass. All model calls go through the budget caps.
import { metered, pricedUsage, BudgetError, RefusalError, DEFAULT_BUDGET } from './v2.mjs';
import { componentProblems, normalizeComponent, totalCost } from './plan.mjs';
import { NO_MODEL_MESSAGE } from './model.mjs';
import { agentRefusal } from './identity.mjs';
import { effectiveStakes, stakesBrief, screenProposal, recordCut } from './stakes.mjs';
import { oneLine } from './plain.mjs';
import { frontEndNeeds } from './shapes.mjs';

export const DEFAULT_MAX_STACK_ROUNDS = 2;
export const DEFAULT_STACK_CONCURRENCY = 3;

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

// Spec 015 FR-1403: the front end a person's level fixed for a screen's component. The round may challenge a library
// inside it but never React, or three.js for an Immersive screen.
const decidedFrontEnd = (state, id) => (state.plan.frontEnd || []).find((f) => f.component === id && !f.keep) || null;
const decidedFor = (st, id) => { const f = decidedFrontEnd(st, id); return f ? { decided: `the front end of this component is decided: ${f.levelLabel} (${f.stack}). Challenge a library inside it if you must, but never propose dropping React${f.level === 'immersive' ? ' or three.js through React Three Fiber' : ''}.` } : {}; };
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

export function resolveStackBlocker(state, reason, by, { actor = 'human' } = {}) {
  if (!has(reason)) throw new Error('resolving a stack blocker needs a written reason');
  if (!has(by)) throw new Error('resolving a stack blocker needs the name of the human (--by)');
  const s = state.stack;
  if (!s || !s.blocker) throw new Error('there is no stack blocker to resolve');
  // An agent may propose; who may resolve is the one rule in identity.mjs.
  const no = agentRefusal(state, 'stack resolve', actor);
  if (no) throw new RefusalError(no, 'AGENT_RESOLVE', state, 'stack-blocker', actor);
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

// Sum what parallel metered calls spent, each measured against the same starting usage.
function mergeUsage(base, states) {
  const b = base || { calls: 0, usd: 0, maxCall: 0 };
  const out = { ...b };
  for (const s of states) {
    const u = s.usage || b;
    for (const k of ['calls', 'usd', 'inTok', 'outTok']) if (Number.isFinite(u[k])) out[k] = (out[k] || 0) + u[k] - (b[k] || 0);
    for (const k of ['maxCall', 'maxInTok', 'maxOutTok']) if (Number.isFinite(u[k])) out[k] = Math.max(out[k] || 0, u[k]);
  }
  out.usd = Math.round(out.usd * 1e6) / 1e6;
  // Spec 009 FR-907: per-role counts merge the same way (each branch's change over the shared start).
  const roles = new Set(states.flatMap((s) => Object.keys((s.usage && s.usage.byRole) || {})));
  if (roles.size || b.byRole) {
    out.byRole = { ...(b.byRole || {}) };
    for (const role of roles) {
      const start = (b.byRole && b.byRole[role]) || { calls: 0, inTok: 0, outTok: 0, maxInTok: 0, maxOutTok: 0 };
      const acc = { ...start };
      for (const s of states) {
        const r = s.usage && s.usage.byRole && s.usage.byRole[role];
        if (!r) continue;
        for (const k of ['calls', 'inTok', 'outTok']) acc[k] += (r[k] || 0) - (start[k] || 0);
        for (const k of ['maxInTok', 'maxOutTok']) acc[k] = Math.max(acc[k], r[k] || 0);
      }
      out.byRole[role] = acc;
    }
  }
  return out;
}

// What is already on the record for one component, so the model can see what "a repeat" is (FR-627).
function onRecord(cur, id) {
  return {
    questions: cur.stack.questions.filter((q) => q.component === id).map((q) => q.prompt),
    growth: cur.stack.growth.filter((g) => g.component === id).map((g) => g.text),
  };
}

export async function runStack(state, model, { maxRounds = DEFAULT_MAX_STACK_ROUNDS, budget, concurrency = DEFAULT_STACK_CONCURRENCY, onProgress = null } = {}) {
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
    const ids = cur.plan.components.map((c) => c.id);
    const width = Number.isFinite(concurrency) && concurrency >= 1 ? Math.floor(concurrency) : 1;
    // FR-711: components are challenged `width` at a time; replies are applied in plan order, and the state is
    // handed to onProgress after every batch, so a stop part-way loses nothing.
    for (let i = 0; i < ids.length; i += width) {
      // Never let a batch overshoot the caps (FR-630): no wider than the calls left, and one at a time once the
      // dollar cap is within reach, so metered() itself decides the last call.
      const b = { ...DEFAULT_BUDGET, ...(budget || {}) };
      const u = cur.usage || { calls: 0, usd: 0, maxCall: 0 };
      let w = Math.max(1, Math.min(width, b.maxCalls - u.calls));
      const free = [b.pricing, ...Object.values(b.rolePricing || {})].every((p) => (p?.in ?? 0) === 0 && (p?.out ?? 0) === 0); // every price is 0: nothing to hold back for
      if (!free && (u.usd || 0) + w * (u.maxCall || 0) > b.maxCostUsd) w = 1;
      const batch = ids.slice(i, i + w);
      i += w - width;
      // Price the base the way each metered() call will (FR-710), so the merged deltas add up.
      const start = cur.usage ? { ...cur, usage: pricedUsage(cur.usage, budget) } : cur;
      const inputFor = (st, id) => ({ ...decidedFor(st, id), idea: st.idea, stakes: effectiveStakes(st), stakesRules: stakesBrief(st), round: n, component: st.plan.components.find((c) => c.id === id), questions: STACK_QUESTIONS, onRecord: onRecord(st, id), plan: { components: st.plan.components.map((c) => ({ id: c.id, tool: c.tool })), connections: st.plan.connections } });
      const settled = await Promise.allSettled(batch.map((id) => metered(start, model, 'stack-challenge', inputFor(start, id), budget)));
      cur = { ...cur, usage: mergeUsage(start.usage, settled.filter((x) => x.status === 'fulfilled').map((x) => x.value.state)) };
      // FR-712: a reply that comes back incomplete (malformed) is asked again once, on its own, under the same caps.
      for (let j = 0; j < batch.length; j++) {
        const res = settled[j];
        if (res.status !== 'fulfilled' || res.value.err) continue;
        const comp = start.plan.components.find((c) => c.id === batch[j]);
        const first = readReply(res.value.result, comp);
        if (!first.problems.length) continue;
        cur = { ...cur, log: [...cur.log, { ev: 'stack-retry', component: batch[j], round: n, why: first.problems.join('; ') }] };
        const base = { ...cur, usage: pricedUsage(cur.usage, budget) };
        try {
          const again = await metered(base, model, 'stack-challenge', inputFor(start, batch[j]), budget, { retry: false });
          cur = { ...cur, usage: again.state.usage };
          settled[j] = { status: 'fulfilled', value: again };
        } catch (e) { settled[j] = { status: 'rejected', reason: e }; }
      }
      let halt = false;
      for (let j = 0; j < batch.length && !halt; j++) {
      const id = batch[j];
      const comp = cur.plan.components.find((c) => c.id === id);
      const res = settled[j];
      if (res.status === 'rejected') {
        const e = res.reason;
        if (!(e instanceof BudgetError)) throw e;
        pushPartial(round);
        stop('budget', e.message);
        break rounds;
      }
      const m = res.value;
      if (m.err) { pushPartial(round); stop('model', `the model failed challenging ${id}: ${m.err.message}`); break rounds; }
      const read = readReply(m.result, comp);
      if (read.problems.length) { pushPartial(round); stop('model', `the challenge reply for ${id} is malformed (${read.problems.join('; ')}); nothing from it was applied`); break rounds; }

      for (const a0 of read.answers) {
        // Spec 007 B3: whatever the model proposed, a lock-out risk is refused at every level, and an internal tool
        // does not get mutual TLS or signed manifests; the answer is kept as "accept" and the cut is recorded.
        const rep = a0.decision === 'change' && a0.replacement ? [a0.replacement.tool, a0.replacement.name, a0.replacement.reason].filter((x) => typeof x === 'string').join(' ') : '';
        const fe = decidedFrontEnd(cur, id);
        const dropsFe = a0.decision === 'change' && fe && !frontEndNeeds({ id: fe.level }).test(rep);
        const screen = a0.decision === 'accept' ? { verdict: 'ok' } : dropsFe ? { verdict: 'refused', why: `the front end is decided (${fe.levelLabel}: ${fe.stack}); a change keeps React${fe.level === 'immersive' ? ' and three.js through React Three Fiber' : ''}` } : screenProposal(cur, rep, a0.question, a0.growth);
        let a = a0;
        if (screen.verdict !== 'ok') {
          a = { q: a0.q, answer: a0.answer, decision: 'accept' };
          cur = recordCut(cur, { source: `stack challenge, ${id}`, what: rep || a0.question || a0.growth, why: screen.why, kind: screen.verdict === 'optional' ? 'optional' : 'refused' });
        }
        const reason = oneLine(a0.reason || a0.answer, `the stack challenge questioned ${id}`);
        const live = cur.plan.components.find((c) => c.id === id);
        const entry = { round: n, component: id, tool: live.tool, q: a.q, answer: a.answer.trim(), decision: a.decision, new: false };
        if (a.decision === 'change') {
          const rep = normalizeComponent(a.replacement);
          if (rep.tool !== live.tool) {
            entry.new = true;
            const components = cur.plan.components.map((c) => (c.id === id ? rep : c));
            cur = { ...cur, plan: { ...cur.plan, components, totalMonthlyUsd: totalCost(components) }, stack: { ...cur.stack, changes: [...cur.stack.changes, { component: id, from: live.tool, to: rep.tool, round: n, reason }] } };
          }
        } else if (a.decision === 'add-question') {
          entry.question = a.question.trim();
          if (!cur.stack.questions.some((q) => sig(q.prompt) === sig(a.question))) {
            entry.new = true;
            const qid = `stack-q${cur.stack.questions.length + 1}`;
            const prompt = `[stack challenge, ${id}] ${a.question.trim()} (Why we ask: ${reason})`;
            cur = {
              ...cur,
              pendingFollowUps: [...cur.pendingFollowUps, { id: qid, prompt, why: reason }],
              followUpMeta: { ...cur.followUpMeta, [qid]: 'stack' },
              stack: { ...cur.stack, questions: [...cur.stack.questions, { id: qid, component: id, prompt: a.question.trim(), round: n, reason }] },
            };
            cur = withdrawApproval(cur, `stack challenge opened ${qid}`);
          }
        } else if (a.decision === 'grow-final-form') {
          entry.growth = a.growth.trim();
          if (!cur.stack.growth.some((g) => sig(g.text) === sig(a.growth))) {
            entry.new = true;
            const gid = `stack-g${cur.stack.growth.length + 1}`;
            const prompt = `[stack challenge, ${id}] The challenge proposes growing the final form: "${a.growth.trim()}". Accept it into the final form, or reject it, and say why. (Why we ask: ${reason})`;
            cur = {
              ...cur,
              pendingFollowUps: [...cur.pendingFollowUps, { id: gid, prompt, why: reason }],
              followUpMeta: { ...cur.followUpMeta, [gid]: 'stack' },
              stack: { ...cur.stack, growth: [...cur.stack.growth, { id: gid, component: id, text: a.growth.trim(), round: n, reason }] },
            };
            cur = withdrawApproval(cur, `stack challenge grew the final form (${gid})`);
          }
        }
        if (entry.new) { round.added++; if (a.decision === 'add-question' || a.decision === 'grow-final-form') opened = true; }
        round.entries.push(entry);
      }
      }
      if (onProgress) onProgress(cur);
    }
    cur = { ...cur, stack: { ...cur.stack, rounds: [...cur.stack.rounds, round] } };
    if (onProgress) onProgress(cur);
    if (round.added === 0) { cur = { ...cur, stack: { ...cur.stack, quiescent: true }, log: [...cur.log, { ev: 'stack-quiescent', rounds: cur.stack.rounds.length }] }; break; }
  }

  if (!cur.stack.quiescent && !cur.stack.blocker) {
    stop('cap', `stack challenge reached max_stack_rounds (${cap}) without quiescence: a human decides what to do about the stack`);
  }
  cur = { ...cur, stack: { ...cur.stack, confirmNeeded: opened ? true : (cur.stack.quiescent ? false : cur.stack.confirmNeeded) } };
  return { state: refreshStatus(cur) };
}
// Budget: every challenge call is metered; a stop is stored as stack.blocker (kind budget) and shown by status.
