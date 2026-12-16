// Graph-first step 3 (spec 006 FR-723..725, Eric 2026-12-16): the spec model writes its own next
// question from the graph and the written spec. The fixed questions become a background checklist;
// answering an AI question that settles checklist items ticks them off, saying which question did.
import { readFileSync, existsSync } from 'node:fs';
import { join } from 'node:path';
import { metered, BudgetError, v2Questions, nextItem, validateOptionsReply, applyAnswer } from './v2.mjs';
import { readArch } from '../dashboard/arch.mjs';

const SPEC_CHARS = 12000;
const isAi = (state, id) => (state.followUpMeta || {})[id] === 'ai';
const answered = (state, id) => id in state.answers;

// Required checklist questions still open (never follow-ups, never AI questions).
export function openChecklist(state) {
  return v2Questions(state).filter((q) => q.required && q.group !== 'followup' && !answered(state, q.id)).map((q) => ({ id: q.id, ask: q.prompt || q.ask || q.id }));
}

// Ask the spec model for the next question when none is waiting. Returns { state, questionId, note }.
export async function aiNextQuestion(state, { model, budget, dir }) {
  if (!model) return { state, questionId: null, note: null };
  if ((state.pendingFollowUps || []).some((f) => isAi(state, f.id) && !answered(state, f.id))) return { state, questionId: null, note: null };
  if (nextItem(state).kind === 'done') return { state, questionId: null, note: null };
  const checklist = openChecklist(state);
  const arch = dir ? readArch(dir) : null;
  const specFile = dir ? join(dir, 'spec.md') : null;
  const input = {
    idea: state.idea,
    spec: specFile && existsSync(specFile) ? readFileSync(specFile, 'utf8').slice(0, SPEC_CHARS) : '',
    graph: arch ? { components: arch.components.map(({ id, label, assumed, why, alternative }) => ({ id, label, assumed: !!assumed, why: why || null, alternative: alternative || null })), edges: arch.edges } : null,
    answers: state.answers,
    chat: (state.chat || []).slice(-10).map(({ from, text }) => ({ from, text })),
    checklist,
  };
  let m;
  try { m = await metered(state, model, 'next-question', input, budget); } catch (e) {
    if (e instanceof BudgetError) return { state, questionId: null, note: `no AI question: ${e.message}` };
    throw e;
  }
  let cur = m.state;
  const r = m.result;
  const opts = r && validateOptionsReply(r);
  const q = r && typeof r.question === 'string' ? r.question.trim().slice(0, 500) : '';
  if (m.err || !q || !opts) {
    cur = { ...cur, log: [...cur.log, { ev: 'ai-question-dropped', why: m.err ? m.err.message : 'malformed reply' }] };
    return { state: cur, questionId: null, note: m.err ? `no AI question: the model failed (${m.err.message})` : 'no AI question: the model reply was malformed' };
  }
  // FR-733: a section filled only by an earlier AI answer can still be covered (added to) by a later one.
  const open = new Set([...checklist.map((c) => c.id), ...Object.keys(cur.meta || {}).filter((k) => cur.meta[k] && cur.meta[k].coveredBy)]);
  const covers = Array.isArray(r.covers) ? [...new Set(r.covers.filter((x) => typeof x === 'string' && open.has(x)))] : [];
  const n = Object.values(cur.followUpMeta || {}).filter((v) => v === 'ai').length + 1;
  const id = `ai-q${n}`;
  cur = {
    ...cur,
    pendingFollowUps: [...cur.pendingFollowUps, { id, prompt: q }],
    followUpMeta: { ...cur.followUpMeta, [id]: 'ai' },
    optionsCache: { ...(cur.optionsCache || {}), [id]: opts },
    aiMeta: { ...(cur.aiMeta || {}), [id]: { covers, piece: typeof r.piece === 'string' ? r.piece : null, why: typeof r.why === 'string' ? r.why.slice(0, 300) : null } },
    log: [...cur.log, { ev: 'ai-question', qid: id, covers }],
  };
  return { state: cur, questionId: id, note: null };
}

// After an AI question is answered: tick off the checklist items it covers that are still open.
export function applyCoverage(state, qid, { by = 'human' } = {}) {
  if (!isAi(state, qid) || !answered(state, qid)) return state;
  const covers = state.aiMeta?.[qid]?.covers || [];
  let cur = state;
  // FR-733: an agent's covering answer carries its own reason (lead/agent mode refuse an agent answer
  // without one), the section reads as the plain answer (provenance lives in meta.coveredBy), and a later AI
  // answer covering a section that an earlier AI answer filled adds to it instead of being dropped.
  const text = String(state.answers[qid]);
  const why = state.meta?.[qid]?.rationale || `the answer to "${qid}" covers this`;
  for (const id of covers) {
    const prevBy = cur.meta?.[id]?.coveredBy;
    if (answered(cur, id) && !prevBy) continue; // a person's (or a direct) answer is never overwritten
    if (prevBy && [].concat(prevBy).includes(qid)) continue;
    if (prevBy) {
      // Adding to an AI-filled section is not a changed decision: append in place, reopen nothing (FR-733).
      cur = { ...cur, answers: { ...cur.answers, [id]: `${cur.answers[id]}\n${text}` } };
    } else {
      try {
        cur = applyAnswer(cur, id, text, { by, rationale: why });
      } catch { continue; } // a checklist question that refuses this answer stays open for a person
    }
    const coveredBy = prevBy ? [...[].concat(prevBy), qid] : qid;
    cur = { ...cur, meta: { ...cur.meta, [id]: { ...cur.meta[id], coveredBy } }, log: [...cur.log, { ev: 'covered', qid: id, by_question: qid }] };
  }
  return cur;
}
