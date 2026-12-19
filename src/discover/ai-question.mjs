// Graph-first step 3 (spec 006 FR-723..725, Eric 2026-12-16): the spec model writes its own next
// question from the graph and the written spec. The fixed questions become a background checklist;
// answering an AI question that settles checklist items ticks them off, saying which question did.
import { readFileSync, existsSync } from 'node:fs';
import { join } from 'node:path';
import { metered, BudgetError, v2Questions, nextItem, validateOptionsReply, applyAnswer } from './v2.mjs';
import { readArch } from '../dashboard/arch.mjs';
import { answersForPrompt, askedForPrompt, chatForPrompt } from './prompt-context.mjs';

const SPEC_CHARS = 12000;
const isAi = (state, id) => (state.followUpMeta || {})[id] === 'ai';
const answered = (state, id) => id in state.answers;

// Repeat check (FR-745). Tokens are lower-case words with punctuation stripped; two questions are
// near-identical when the shared tokens are at least 0.6 of the SMALLER token set (overlap ratio) and the smaller
// set has 3+ tokens, so a short reworded repeat is caught but a one-word overlap is not.
export const REPEAT_RATIO = 0.6;
const tokens = (t) => new Set(String(t || '').toLowerCase().replace(/[^a-z0-9\s]+/g, ' ').split(/\s+/).filter(Boolean));
export function overlapRatio(a, b) {
  const A = tokens(a), B = tokens(b);
  if (Math.min(A.size, B.size) < 3) return A.size && B.size && [...A].join(' ') === [...B].join(' ') ? 1 : 0;
  let n = 0;
  for (const t of A) if (B.has(t)) n += 1;
  return n / Math.min(A.size, B.size);
}
// The AI questions asked so far with the gist of each answer, for the model's input.
export function askedSoFar(state) {
  return Object.keys(state.followUpMeta || {}).filter((id) => isAi(state, id)).map((id) => {
    const p = (state.pendingFollowUps || []).find((f) => f.id === id);
    return { id, question: p ? p.prompt : '', answer: id in state.answers ? String(state.answers[id]).slice(0, 200) : null };
  });
}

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
  const base = {
    idea: state.idea,
    spec: specFile && existsSync(specFile) ? readFileSync(specFile, 'utf8').slice(0, SPEC_CHARS) : '',
    graph: arch ? { components: arch.components.map(({ id, label, assumed, why, alternative }) => ({ id, label, assumed: !!assumed, why: why || null, alternative: alternative || null })), edges: arch.edges } : null,
    answers: answersForPrompt(state.answers),
    chat: chatForPrompt((state.chat || []).slice(-10).map(({ from, text }) => ({ from, text }))),
    checklist,
  };
  const asked = askedForPrompt(askedSoFar(state)); // the engine's own repeat check (repeatReason) still reads the full list
  // One try, and at most one retry when the reply is a repeat (FR-745). Still one model call at a time.
  let cur = state, r, q = '', opts;
  const avoid = [];
  for (let attempt = 0; attempt < 2; attempt++) {
    let m;
    try { m = await metered(cur, model, 'next-question', { ...base, asked, ...(avoid.length ? { dropped: avoid } : {}) }, budget, { retry: attempt === 0 }); } catch (e) {
      if (e instanceof BudgetError) return { state: cur, questionId: null, note: `no AI question: ${e.message}` };
      throw e;
    }
    cur = m.state;
    r = m.result;
    opts = r && validateOptionsReply(r, base.idea);
    q = r && typeof r.question === 'string' ? r.question.trim().slice(0, 500) : '';
    if (m.err || !q || !opts) {
      cur = { ...cur, log: [...cur.log, { ev: 'ai-question-dropped', why: m.err ? m.err.message : 'malformed reply' }] };
      return { state: cur, questionId: null, note: m.err ? `no AI question: the model failed (${m.err.message})` : 'no AI question: the model reply was malformed' };
    }
    const why = repeatReason(cur, q, r);
    if (!why) break;
    cur = { ...cur, log: [...cur.log, { ev: 'ai-question-dropped', why, question: q.slice(0, 200) }] };
    avoid.push(q.slice(0, 200));
    q = '';
  }
  if (!q) return { state: cur, questionId: null, note: 'no AI question: the model repeated an earlier question' };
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

// Why a reply must be dropped, or null (FR-745): it repeats an earlier AI question, or all it covers is settled.
// Settled = answered directly. A section an earlier AI answer covered stays open to a later AI answer that adds
// to it (FR-733), so that one is not counted; repeats of the same topic are caught by the overlap check instead.
function repeatReason(state, q, r) {
  for (const a of askedSoFar(state)) {
    if (a.question && overlapRatio(q, a.question) >= REPEAT_RATIO) return `near-identical to ${a.id} (repeat)`;
  }
  const ids = Array.isArray(r.covers) ? [...new Set(r.covers.filter((x) => typeof x === 'string'))] : [];
  if (ids.length && ids.every((x) => x in state.answers && !state.meta?.[x]?.coveredBy)) return `covers only checklist ids already answered/covered (${ids.join(', ')})`;
  return null;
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
    // Adding to an AI-filled section is not a changed decision: same gates, approval clears, nothing reopens (FR-733).
    try {
      cur = applyAnswer(cur, id, prevBy ? `${cur.answers[id]}\n${text}` : text, { by, rationale: why, extend: !!prevBy });
    } catch { continue; } // a checklist question that refuses this answer stays open for a person
    const coveredBy = prevBy ? [...[].concat(prevBy), qid] : qid;
    cur = { ...cur, meta: { ...cur.meta, [id]: { ...cur.meta[id], coveredBy } }, log: [...cur.log, { ev: 'covered', qid: id, by_question: qid }] };
  }
  return cur;
}
