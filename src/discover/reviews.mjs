// Reviews and the Done button (spec 006 FR-726..730, Eric 2026-12-16).
// The spec model suggests which reviews this project needs, with a reason, as the graph changes; a menu
// runs any review by hand; each review is ONE pass over the graph (never a loop); what it finds becomes
// questions in the session. Done is a button the person or the lead agent presses.
import { readFileSync, existsSync } from 'node:fs';
import { join } from 'node:path';
import { metered, BudgetError } from './v2.mjs';
import { askedSoFar } from './ai-question.mjs';
import { readArch } from '../dashboard/arch.mjs';
import { effectiveStakes, stakesBrief, screenProposal, recordCut } from './stakes.mjs';
import { oneLine } from './plain.mjs';
import { answersForPrompt, askedForPrompt } from './prompt-context.mjs';

export const REVIEW_KINDS = {
  security: { label: 'security', ask: 'Does any piece open a security hole: auth, secrets, injection, webhooks, payments, customer data?' },
  cost: { label: 'cost', ask: 'What does each paid piece cost, and what happens if its price triples?' },
  lockin: { label: 'lock-in', ask: 'How locked in are we to each piece, and what is the way out?' },
  outage: { label: 'outage', ask: 'What breaks for a customer when each piece is down, and what is the fallback?' },
  bigger: { label: 'think-bigger', ask: 'Does any piece unlock a more ambitious final form worth asking about?' },
};
const KIND_OF = Object.fromEntries(Object.entries(REVIEW_KINDS).flatMap(([k, v]) => [[k, k], [v.label, k]]));
export const reviewKind = (s) => KIND_OF[String(s || '').trim().toLowerCase()] || null;
const SPEC_CHARS = 12000;
// FR-746: one review opens at most this many questions, the model's most serious first.
export const MAX_REVIEW_QUESTIONS = 3;
const fresh = () => ({ suggested: [], run: [], graphAt: null });

function context(state, dir) {
  const arch = dir ? readArch(dir) : null;
  const specFile = dir ? join(dir, 'spec.md') : null;
  return {
    arch,
    input: {
      idea: state.idea,
      stakes: effectiveStakes(state), // spec 007 B3: what is at stake sets how hard this round may push
      stakesRules: stakesBrief(state),
      spec: specFile && existsSync(specFile) ? readFileSync(specFile, 'utf8').slice(0, SPEC_CHARS) : '',
      graph: arch ? { components: arch.components.map(({ id, label, assumed }) => ({ id, label, assumed: !!assumed })), edges: arch.edges } : null,
    },
  };
}

// Ask the spec model which reviews this project needs now. Only when the graph changed since the last ask,
// unless `force`. Kinds already run are not re-suggested. Never blocks: a model problem leaves it as it was.
export async function suggestReviews(state, { model, budget, dir, force = false }) {
  const rv = state.reviews || fresh();
  const { arch, input } = context(state, dir);
  if (!model || !arch) return { state, note: null };
  if (!force && rv.graphAt && rv.graphAt === arch.updatedAt) return { state, note: null };
  let m;
  try { m = await metered(state, model, 'review-suggest', { ...input, kinds: Object.entries(REVIEW_KINDS).map(([k, v]) => ({ kind: k, ask: v.ask })), alreadyRun: rv.run.map((r) => r.kind) }, budget); } catch (e) {
    if (e instanceof BudgetError) return { state, note: `no review suggestions: ${e.message}` };
    throw e;
  }
  const done = new Set(rv.run.map((r) => r.kind));
  const list = !m.err && m.result && Array.isArray(m.result.suggestions) ? m.result.suggestions : [];
  const suggested = [];
  for (const s of list) {
    const kind = reviewKind(s && s.kind);
    const reason = s && typeof s.reason === 'string' ? s.reason.trim().slice(0, 300) : '';
    if (kind && reason && !done.has(kind) && !suggested.some((x) => x.kind === kind)) suggested.push({ kind, reason });
  }
  const next = { ...m.state, reviews: { ...rv, suggested, graphAt: arch.updatedAt || null } };
  return { state: next, note: m.err ? `no review suggestions: the model failed (${m.err.message})` : null };
}

// Run one review: ONE model call over the whole graph for that kind. Findings that need a decision become
// questions (id rv-qN), asked before the AI's own question. Returns { state, summary, questionIds, note }.
export async function runReview(state, kindIn, { model, budget, dir, by = 'human' }) {
  const kind = reviewKind(kindIn);
  if (!kind) throw Object.assign(new Error(`unknown review "${kindIn}": ${Object.values(REVIEW_KINDS).map((v) => v.label).join(', ')}`), { code: 'unknown-kind' });
  const rv = state.reviews || fresh();
  const { input } = context(state, dir);
  if (!model) return { state, summary: null, questionIds: [], note: 'no model: the review did not run' };
  let m;
  try { m = await metered(state, model, 'review', { ...input, kind, ask: REVIEW_KINDS[kind].ask, answers: answersForPrompt(state.answers), asked: askedForPrompt(askedSoFar(state)) }, budget); } catch (e) {
    if (e instanceof BudgetError) return { state, summary: null, questionIds: [], note: `the review did not run: ${e.message}` };
    throw e;
  }
  let cur = m.state;
  const findings = !m.err && m.result && Array.isArray(m.result.findings) ? m.result.findings : null;
  if (!findings) return { state: cur, summary: null, questionIds: [], note: m.err ? `the review failed: ${m.err.message}` : 'the review reply was malformed; nothing was applied' };
  const ids = [];
  const reasons = {};
  let fine = 0;
  const dropped = [];
  for (const f of findings.slice(0, 20)) {
    if (!f || typeof f !== 'object') continue;
    const q = typeof f.question === 'string' ? f.question.trim().slice(0, 500) : '';
    if ((f.decision === 'add-question' || f.decision === 'change' || f.decision === 'grow') && q) {
      // Spec 007 B3: the never-lock-out rule and the stakes level are enforced here, in code, whatever the model proposed.
      const screen = screenProposal(cur, q, f.answer, f.reason);
      if (screen.verdict !== 'ok') { cur = recordCut(cur, { source: `${REVIEW_KINDS[kind].label} review`, what: q, why: screen.why, kind: screen.verdict === 'optional' ? 'optional' : 'refused' }); continue; }
      if (ids.length >= MAX_REVIEW_QUESTIONS) { dropped.push(q.slice(0, 200)); continue; }
      const n = Object.values(cur.followUpMeta || {}).filter((v) => v === 'review').length + 1;
      const id = `rv-q${n}`;
      // Spec 007 B4: every change a review round makes carries a one-line reason a non-engineer can read.
      const why = oneLine(f.reason || f.answer, `the ${REVIEW_KINDS[kind].label} review checked ${f.piece || 'the graph'} and found a gap`);
      cur = { ...cur, pendingFollowUps: [...cur.pendingFollowUps, { id, prompt: `[${REVIEW_KINDS[kind].label} review] ${q} (Why we ask: ${why})`, why }], followUpMeta: { ...cur.followUpMeta, [id]: 'review' } };
      reasons[id] = why;
      ids.push(id);
    } else if (f.decision === 'accept') fine += 1;
  }
  if (dropped.length) cur = { ...cur, log: [...cur.log, { ev: 'review-questions-dropped', kind, dropped }] };
  if (ids.length && cur.approved) cur = { ...cur, approved: false, approvedBy: null, approvedOn: null, log: [...cur.log, { ev: 'approval-withdrawn', why: `${kind} review opened questions` }] };
  const label = REVIEW_KINDS[kind].label;
  const summary = `${label[0].toUpperCase()}${label.slice(1)} review: ${fine} piece check${fine === 1 ? '' : 's'} fine, ${ids.length} question${ids.length === 1 ? '' : 's'} opened.`;
  cur = {
    ...cur,
    reviews: { ...rv, suggested: rv.suggested.filter((s) => s.kind !== kind), run: [...rv.run, { kind, by, at: new Date().toISOString(), questions: ids, reasons, fine }] },
    chat: [...(cur.chat || []), { from: 'spec-model', text: summary, at: new Date().toISOString() }],
    log: [...cur.log, { ev: 'review', kind, by, opened: ids }],
  };
  return { state: cur, summary, questionIds: ids, note: null };
}

// Spec 007 B3: after the stakes level changes, every review round that had run runs again (setStakes queued them).
export async function rerunReviews(state, opts) {
  let cur = state;
  const kinds = (cur.reviews && cur.reviews.rerun) || [];
  if (!kinds.length) return { state: cur, summaries: [], note: null };
  cur = { ...cur, reviews: { ...cur.reviews, rerun: [] } };
  const summaries = [];
  let note = null;
  for (const k of kinds) {
    const r = await runReview(cur, k, { ...opts, by: 'stakes-change' });
    cur = r.state;
    if (r.summary) summaries.push(r.summary);
    if (r.note) { note = r.note; cur = { ...cur, reviews: { ...cur.reviews, rerun: [...(cur.reviews.rerun || []), k] } }; break; } // keep the rest queued
  }
  return { state: cur, summaries, note };
}

export function reviewsText(state) {
  const rv = state.reviews || fresh();
  const L = [];
  L.push(rv.suggested.length ? rv.suggested.map((s) => `Suggested: ${REVIEW_KINDS[s.kind].label}, because ${s.reason}`).join('\n') : 'Suggested: none right now');
  L.push(`Menu: ${Object.values(REVIEW_KINDS).map((v) => v.label).join(', ')} (run any with: spec review <name>)`);
  if (rv.run.length) L.push(`Run so far: ${rv.run.map((r) => `${REVIEW_KINDS[r.kind].label} (${r.questions.length} question${r.questions.length === 1 ? '' : 's'})`).join(', ')}`);
  return L.join('\n');
}
