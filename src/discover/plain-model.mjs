// Model-backed halves of spec 007 B4 (kept apart from plain.mjs so that file has no import cycle with v2.mjs).
import { metered, BudgetError } from './v2.mjs';
import { isSentence, plainProblems, requirementSentence } from './plain.mjs';

// One model call writes the sentences for every requirement field that has an answer. Never blocks: a failed
// or unusable reply leaves the composed fallback in place; a field with no usable sentence becomes a question.
export async function writeRequirementSentences(state, model, budget) {
  if (!model) return { state, note: null };
  const fields = [['FR-001', 'behavior'], ['FR-002', 'errors']].filter(([, f]) => state.answers[f] && String(state.answers[f]).trim());
  if (!fields.length) return { state, note: null };
  const input = { idea: state.idea, answers: state.answers, requirements: fields.map(([id, source]) => ({ id, source, answer: state.answers[source] })) };
  let cur = state;
  let bad = fields.map(([id]) => id);
  const have = { ...(state.plainReqs || {}) };
  for (let attempt = 0; attempt < 2 && bad.length; attempt++) {
    let m;
    try { m = await metered(cur, model, 'requirement-sentence', { ...input, again: attempt ? bad.map((id) => ({ id, problem: 'not one plain sentence "When X, the system does Y, so that Z", or it copies the idea' })) : undefined }, budget, { retry: attempt === 0 }); } catch (e) {
      if (e instanceof BudgetError) return { state: cur, note: `no plain sentences: ${e.message}` };
      throw e;
    }
    cur = m.state;
    if (m.err) break; // a failed call is not asked again here: the model layer already made its one retry (T-1902)
    const list = !m.err && m.result && Array.isArray(m.result.requirements) ? m.result.requirements : [];
    for (const r of list) {
      if (r && bad.includes(r.id) && isSentence(r.sentence) && !plainProblems(r.sentence, state.idea).length) { have[r.id] = r.sentence.trim(); bad = bad.filter((x) => x !== r.id); }
    }
  }
  cur = { ...cur, plainReqs: have, log: [...cur.log, { ev: 'requirement-sentences', written: Object.keys(have).length, unusable: bad }] };
  // A sentence that could not be made becomes a question (only when the composed fallback is unusable too).
  for (const [id, source] of fields) {
    if (bad.includes(id) && !requirementSentence(cur, id, source) && !cur.pendingFollowUps.some((f) => f.id === `req-${id}`)) {
      cur = { ...cur, pendingFollowUps: [...cur.pendingFollowUps, { id: `req-${id}`, prompt: `In one sentence: when does this happen, what should the system do, and why does it matter? (${source})` }], followUpMeta: { ...cur.followUpMeta, [`req-${id}`]: 'plain' } };
    }
  }
  return { state: cur, note: null };
}

export async function runProportionality(state, model, budget, { stakes, stakesBrief, graph } = {}) {
  if (!model) return { state, note: 'no model: the proportionality pass did not run' };
  let m;
  try { m = await metered(state, model, 'proportionality', { idea: state.idea, answers: state.answers, stakes, rules: stakesBrief, graph }, budget); } catch (e) {
    if (e instanceof BudgetError) return { state, note: `the proportionality pass did not run: ${e.message}` };
    throw e;
  }
  const list = !m.err && m.result && Array.isArray(m.result.cuts) ? m.result.cuts : null;
  if (!list) return { state: m.state, note: m.err ? `the proportionality pass failed: ${m.err.message}` : 'the proportionality reply was malformed; nothing was offered' };
  const cuts = [];
  for (const c of list.slice(0, 8)) {
    const what = c && typeof c.what === 'string' ? c.what.trim().slice(0, 240) : '';
    const why = c && typeof c.why === 'string' ? c.why.trim().slice(0, 240) : '';
    if (what && why) cuts.push({ id: `cut-${cuts.length + 1}`, what, why, decision: null });
  }
  const next = { ...m.state, proportionality: { at: new Date().toISOString(), stakes, cuts }, log: [...m.state.log, { ev: 'proportionality', offered: cuts.length }] };
  return { state: cuts.length && next.approved ? { ...next, approved: false, approvedBy: null, approvedOn: null, log: [...next.log, { ev: 'approval-withdrawn', why: 'proportionality pass offered cuts' }] } : next, note: null };
}

