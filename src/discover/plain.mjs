// Spec 007 B4: plain language (FR-774..FR-779).
//  - a requirement is ONE sentence "When X, the system does Y, so that Z", rewritten from the answers
//  - the raw idea is never pasted: 12 or more consecutive words copied verbatim from it are refused
//  - a proportionality pass offers cuts the person accepts or rejects
//  - the spec ends with "What we cut and why"

import { assertOpen } from './lock.mjs';

export const VERBATIM_WORDS = 12;
const words = (s) => String(s || '').toLowerCase().replace(/[^\p{L}\p{N}'\s-]+/gu, ' ').split(/\s+/).filter(Boolean);

// The first run of `n` or more consecutive words of `text` found verbatim in `source`, or null.
export function verbatimRun(text, source, n = VERBATIM_WORDS) {
  const t = words(text);
  const s = words(source);
  if (t.length < n || s.length < n) return null;
  const grams = new Set();
  for (let i = 0; i + n <= s.length; i++) grams.add(s.slice(i, i + n).join(' '));
  for (let i = 0; i + n <= t.length; i++) {
    if (grams.has(t.slice(i, i + n).join(' '))) {
      let j = i + n;
      // extend to the full run for the message
      const sj = s.join(' ');
      while (j < t.length && sj.includes(t.slice(i, j + 1).join(' '))) j++;
      return t.slice(i, j).join(' ');
    }
  }
  return null;
}

// The guard (FR-775): problems with a piece of requirement or ticket text, [] when it is fine.
export function plainProblems(text, idea) {
  const run = verbatimRun(text, idea);
  return run ? [`copies ${run.split(' ').length} words in a row from the raw idea ("${run.slice(0, 80)}${run.length > 80 ? '…' : ''}")`] : [];
}

export const SENTENCE_RE = /^When\s.+?,\s*the system\s.+?,\s*so that\s.+\.$/is;
export const isSentence = (s) => typeof s === 'string' && !/\n/.test(s.trim()) && SENTENCE_RE.test(s.trim());

const clip = (t, n) => { const w = String(t || '').replace(/\s+/g, ' ').trim().replace(/[.!?]+$/, '').split(' ').filter(Boolean); return w.length > n ? `${w.slice(0, n).join(' ')} (more in the spec)` : w.join(' '); };
const lowerFirst = (s) => (s ? s[0].toLowerCase() + s.slice(1) : s);
const stripWhen = (s) => String(s).replace(/^\s*when\s+/i, '').replace(/^the system\s+/i, '');

// VAL-1463: can this answer follow "the system" as a predicate?
//
// The composer splices the answer in after "the system", which is only correct
// when the answer is a VERB PHRASE ("records the page"). Two real answers broke
// it: a noun phrase with no verb at all ("no per-service adapters") and a whole
// sentence with its own subject ("a failed job is retried once"). Both came out
// garbled — "the system no per-service adapters", "the system a failed job is
// retried once" — and both were emitted as though they were fine, which is worse
// than an obvious failure: a garbled requirement still gets approved and built
// from.
//
// The test is deliberately crude and NAMED as a heuristic. An answer that begins
// with a determiner, pronoun or quantifier cannot be a predicate, so it is not
// one. Deciding "does this contain a finite verb" without a parser is not
// possible in general, so the fallback is a list of auxiliaries and finite
// forms; anything that matches is a clause and is used WITHOUT "the system",
// anything that does not becomes a question rather than a guess.
const NON_PREDICATE_START = /^(a|an|the|it|its|they|them|this|that|these|those|no|none|each|every|all|some|any|both|few|many|more|most|my|our|your|his|her)\b/i;
const FINITE_VERB = /\b(is|are|was|were|be|been|being|has|have|had|will|would|can|could|may|might|must|shall|should|does|do|did|goes|goes|runs|run|ships|ships|records|waits|creates|returns|rejects|fails|passes)\b/i;

// An answer that is ALREADY an EARS sentence: "When <trigger>, the system <response>."
// Used directly rather than re-composed, because re-composing it splices a whole
// sentence in after "the system" and produces "the system When the nightly run
// finishes, the system emails..." — which is the garble, twice over.
const IS_EARS_SENTENCE = /^when\b[\s\S]*\bthe system\b[\s\S]*\.$/i;
export const isEarsSentence = (s) => typeof s === 'string' && IS_EARS_SENTENCE.test(s.trim());

export function predicateOrClause(answer) {
  const t = String(answer).replace(/\s+/g, ' ').trim().replace(/^(shall|does|will)\s+/i, '').replace(/\.$/, '');
  if (!t) return { kind: 'none' };
  // stripWhen was DROPPED from here when this function was introduced, so an
  // answer that already began "When ..." kept its conjunction and was spliced in
  // after "the system". Restored: the caller's contract is to receive text that
  // can follow "the system", conjunction and all stripped.
  const stripped = stripWhen(t).replace(/\.$/, '').trim();
  if (!stripped) return { kind: 'none' };
  if (isEarsSentence(answer)) return { kind: 'ears', text: String(answer).trim() };
  if (!NON_PREDICATE_START.test(stripped)) return { kind: 'predicate', text: stripped };
  // Not a predicate. Either a clause with its own subject, or nothing usable.
  return FINITE_VERB.test(stripped) ? { kind: 'clause', text: lowerFirst(stripped) } : { kind: 'none' };
}

// The garble guard: patterns that mean a composed line reads WRONG even though it
// has the right shape. This is the belt-and-braces over the classifier above —
// anything it misses still gets caught here and turned into a question.
//
// Bounded and NAMED, not a general grammar: a short list of the splices that
// actually occurred. An unbounded "is this English?" check would be a guess with
// a regex attached.
const GARBLE_PATTERNS = [
  // a subordinating clause spliced in after "the system"
  { re: /\bthe system\s+(when|while|if|after|before|once|unless|until|since|though|because)\b/i, why: 'a clause spliced after "the system"' },
  // "the system" repeated
  { re: /\bthe system\s+the system\b/i, why: '"the system" repeated' },
  // an imperative spliced after "so that", which needs a clause not a command
  { re: /\bso that\s+(make|let|have|keep|ensure|add|use|show|set|run|build|create|give|take|send|open|check|keep|write|read)\b/i, why: 'an imperative after "so that"' },
];
export function garbleOf(line) {
  for (const g of GARBLE_PATTERNS) if (g.re.test(String(line))) return g.why;
  return null;
}

// Sentence for one answer field. A model-written sentence (state.plainReqs) wins when it passes; otherwise a
// short composed one from the answers, each part clipped under the verbatim limit. If nothing usable can be made
// the requirement is a question (returns null).
export function requirementSentence(state, id, source) {
  const model = state.plainReqs && state.plainReqs[id];
  if (isSentence(model) && !plainProblems(model, state.idea).length) return model.trim();
  const a = state.answers || {};
  const y = a[source];
  if (!y || !String(y).trim()) return null;
  const x = a.trigger || a.who;
  const z = a.goal;
  const when = x ? lowerFirst(clip(stripWhen(x), 9)) : (source === 'errors' ? 'something goes wrong' : 'a person uses it');
  const so = z ? lowerFirst(clip(z, 9)) : 'the person gets what they came for';

  // VAL-1463: the answer must actually be a predicate. Garbling it is worse than
  // asking again, because a garbled requirement still gets approved.
  const p = predicateOrClause(y);
  // An answer that is already an EARS sentence is used as it stands.
  if (p.kind === 'ears') return plainProblems(p.text, state.idea).length ? null : p.text;
  if (p.kind !== 'predicate') return null;
  // FR-773's contract is a FIXED shape: "When X, the system does Y, so that Z".
  // A clause with its own subject cannot hold that shape without distorting it —
  // "the system a failed job is retried once" is the garble, and dropping
  // "the system" to keep the clause would break the contract every other
  // requirement is held to. So a clause becomes a QUESTION, like an answer with
  // no verb: the operator is told to answer the follow-up, rather than being
  // handed a line that reads wrong and gets approved anyway.
  const s = `When ${when}, the system ${clip(p.text, 9)}, so that ${so}.`;
  // The guard runs on the COMPOSED line, so a garble the classifier missed still
  // becomes a question rather than a line that reads wrong and gets approved.
  if (garbleOf(s)) return null;
  return plainProblems(s, state.idea).length ? null : s;
}

// ---- proportionality pass (FR-778) ----
const cutList = (state) => (state.proportionality && state.proportionality.cuts) || [];
export const openCuts = (state) => cutList(state).filter((c) => !c.decision);

export function decideCut(state, id, decision, by = 'human') {
  assertOpen(state, 'decide a cut');
  if (!['accept', 'reject'].includes(decision)) throw new Error('a cut is decided with accept or reject');
  const c = cutList(state).find((x) => x.id === id);
  if (!c) throw new Error(`no cut "${id}" is on offer`);
  const cuts = cutList(state).map((x) => (x.id === id ? { ...x, decision, by } : x));
  return { ...state, proportionality: { ...state.proportionality, cuts }, log: [...state.log, { ev: 'cut-decided', id, decision, by }] };
}

export const cutBlockers = (state) => openCuts(state).map((c) => `cut ${c.id} is waiting for a decision (accept or reject): ${c.what}`);

// "What we cut and why": accepted cuts, plus proposals the code kept out.
export function cutsSection(state) {
  const L = ['## What we cut and why'];
  const acc = cutList(state).filter((c) => c.decision === 'accept');
  const rej = cutList(state).filter((c) => c.decision === 'reject');
  for (const c of acc) L.push(`- Cut: ${c.what}. Why: ${c.why}`);
  for (const c of state.autoCuts || []) L.push(`- ${c.kind === 'optional' ? 'Made optional' : 'Kept out'}: ${c.what}. Why: ${c.why}`);
  for (const c of rej) L.push(`- Kept on purpose (offered as a cut, you said no): ${c.what}`);
  if (L.length === 1) L.push('- Nothing cut.');
  return L.join('\n');
}

// One plain line for a review-round change (FR-777): the model's reason, else what the round was looking at.
export function oneLine(s, fallback = '') {
  const t = String(s || '').replace(/\s+/g, ' ').trim();
  return (t || fallback).slice(0, 200);
}

// Repairs text that copies the idea: any run of VERBATIM_WORDS or more is cut down to its first 7 words and an ellipsis.
export function squash(text, idea, n = VERBATIM_WORDS) {
  const src = words(idea);
  if (src.length < n) return String(text ?? '');
  const grams = new Set();
  for (let i = 0; i + n <= src.length; i++) grams.add(src.slice(i, i + n).join(' '));
  const toks = String(text ?? '').split(/(\s+)/);
  const wmap = []; // { t: token index, w: word }
  toks.forEach((tok, t) => { if (!/^\s*$/.test(tok)) for (const w of words(tok)) wmap.push({ t, w }); });
  const drop = new Set();
  for (let i = 0; i + n <= wmap.length; i++) {
    if (!grams.has(wmap.slice(i, i + n).map((x) => x.w).join(' '))) continue;
    let j = i + n;
    while (j < wmap.length && src.join(' ').includes(wmap.slice(i, j + 1).map((x) => x.w).join(' '))) j++;
    for (let k = i + 7; k < j; k++) drop.add(wmap[k].t);
    toks[wmap[i + 7].t] = '…';
    drop.delete(wmap[i + 7].t);
    i = j - 1;
  }
  return toks.filter((_, t) => !drop.has(t)).join('');
}
