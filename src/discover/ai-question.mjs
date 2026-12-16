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
  const open = new Set(checklist.map((c) => c.id));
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
  for (const id of covers) {
    if (answered(cur, id)) continue;
    try {
      cur = applyAnswer(cur, id, `Covered by ${qid}: ${state.answers[qid]}`, { by });
    } catch { continue; } // a checklist question that refuses this answer stays open for a person
    cur = { ...cur, meta: { ...cur.meta, [id]: { ...cur.meta[id], coveredBy: qid } }, log: [...cur.log, { ev: 'covered', qid: id, by_question: qid }] };
  }
  return cur;
}
