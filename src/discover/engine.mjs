// Discovery agent engine — the testable core of the `discover` skill.
//
// Implements the idea -> ticket scoping protocol (the model lives in the
// constitution at .specify/memory/constitution.md and the skill at
// .claude/skills/discover/SKILL.md):
//
//   size-gate the request -> scope it one question at a time -> flag
//   contradictions -> never guess -> produce a maximal-information spec ->
//   refuse handoff without a human APPROVED marker.
//
// Three layers of questions (research-backed):
//   1. a core question bank every project gets;
//   2. QUESTION PACKS per project kind (plain markdown files), selected by the
//      agent from the repo or by the product owner;
//   3. a PROJECT CONTEXT file read first — questions the code/docs already
//      answer are skipped.
//
// Also:
//   - a SIZE GATE: tiny requests take a bugfix path (current / expected /
//     must-not-change), not the full ceremony;
//   - [NEEDS CLARIFICATION] markers and open decisions BLOCK approval even when
//     the APPROVED marker is present;
//   - requirements framed as observable behaviour (EARS).
//
// This module is pure (no I/O) so a scripted interview fixture can exercise it
// in tests and the CLI / Claude Code skill can drive it interactively.

import { requirementSentence } from './plain.mjs';
export const QUESTION_BANK = [
  { id: 'behavior', group: 'core', prompt: 'When the trigger happens, what does the system do, and who gets what? Describe it as observable behavior, not a feature noun.' },
  { id: 'goal', group: 'core', prompt: 'What are you really trying to achieve — the goal behind this idea?' },
  { id: 'who', group: 'core', prompt: 'Who is this for? Name the roles, not "users" in the abstract.' },
  { id: 'trigger', group: 'core', prompt: 'What exactly triggers it — the event, schedule, or condition that starts it?' },
  { id: 'fullScope', group: 'core', prompt: 'Describe the final, complete form — including nice-to-haves. Not the minimum, not a "v1".' },
  { id: 'definitionOfWorking', group: 'core', prompt: 'What exact command or observation proves it works at runtime?' },
  { id: 'constraints', group: 'core', prompt: 'What are the musts and must-nots? Stack, cost, performance, security limits.' },
  { id: 'outOfScope', group: 'core', prompt: 'What is explicitly out of scope? Which edge cases do we handle vs. punt?' },
  { id: 'surfaces', group: 'core', prompt: 'Which surfaces does it touch, and what must exist first (dependencies)?' },
  { id: 'buildComponents', group: 'core', prompt: 'Do you have an implementation view — components, files, paths, methods? Optional, but tell me if you do.' },
  { id: 'data', group: 'expanding', prompt: 'What data does it read and write? Where does it come from and where does it go?' },
  { id: 'errors', group: 'expanding', prompt: 'What should happen when something fails? Who is told?' },
  { id: 'success', group: 'expanding', prompt: 'How do we know it succeeded — what does success look like a week in?' },
  { id: 'frequency', group: 'expanding', prompt: 'How often does it run or get used?' },
  { id: 'integration', group: 'expanding', prompt: 'What does it integrate with — APIs, systems, existing features?' },
  { id: 'scale', group: 'expanding', prompt: 'How much data / how many users? Any scale or volume limits?' },
  { id: 'security', group: 'expanding', prompt: 'Any security or privacy concerns? Auth, secrets, PII.' },
  { id: 'rollout', group: 'expanding', prompt: 'How is it rolled out? Any migration or rollback plan?' },
  { id: 'priority', group: 'expanding', prompt: 'What is the priority and why now?' },
  { id: 'owner', group: 'expanding', prompt: 'Who maintains it after launch? Any runbook or owner needed?' },
];

// Dynamic follow-ups: fired when an answer is missing the thing the protocol
// insists on. The engine never guesses — it asks one tight follow-up instead.
// Vague -> probe; contradiction -> flag (detectContradictions).
const FOLLOWUP_RULES = [
  {
    qid: 'behavior',
    needs: (text) => !/^\s*when\b/i.test(String(text).trim()),
    followUp: { id: 'behavior-frame', prompt: 'Let me reframe it as observable behavior: "When <trigger>, the system <does Y>, and <who> gets <Z>." Can you state it that way? A noun-framed spec lets a no-op satisfy it.' },
  },
  {
    qid: 'definitionOfWorking',
    needs: (text) => !/(run|npm|node|npx|curl|test|command|observe|`|watch|email)/i.test(String(text)),
    followUp: { id: 'dow-proof', prompt: 'What exact command or observation should I run to see it working? Name the command.' },
  },
];

const NEGATORS = ['no', 'not', 'without', 'never', 'none', "don't", "doesn't", "isn't", "aren't", "wasn't", "won't", 'lack'];
// Concept stems whose negation flips the meaning. A concept asserted both ways
// across different answers is a contradiction, surfaced — never silently resolved.
const POLARITY_STEMS = ['truncat', 'automatic', 'manual'];

// ---------------------------------------------------------------------------
// Layer 2 — question packs. A pack is a plain markdown file of extra questions
// and what each is for:
//
//   - **question-id**: the question
//     - why: what the answer shapes
// ---------------------------------------------------------------------------
export function packQuestions(packText) {
  const questions = [];
  let current = null;
  for (const line of String(packText).split('\n')) {
    const idMatch = line.match(/^-\s+\*\*([a-z0-9-]+)\*\*:\s*(.+)/i);
    const whyMatch = line.match(/^\s+-\s+why:\s+(.+)/i);
    if (whyMatch && current) {
      current.purpose = whyMatch[1].trim();
    } else if (idMatch) {
      current = { id: idMatch[1], group: 'pack', prompt: idMatch[2].trim(), purpose: '' };
      questions.push(current);
    }
  }
  return questions;
}

// The full question set: the core bank plus any selected pack.
export function questionSet(pack) {
  return [...QUESTION_BANK, ...(pack || [])];
}

// ---------------------------------------------------------------------------
// Layer 3 — project context. The context file lists question ids the code or
// docs already answer; the interview skips them. Format: a line
// "answered: behavior, who".
// ---------------------------------------------------------------------------
export function answeredFromContext(contextText) {
  const m = String(contextText).match(/answered:\s*([a-z0-9-, ]+)/i);
  if (!m) return [];
  return m[1].split(',').map((s) => s.trim()).filter(Boolean);
}

// ---------------------------------------------------------------------------
// Size gate — triage before any ceremony. A one-liner or a bug takes the
// bugfix path; the interviewer can override.
// ---------------------------------------------------------------------------
export function triageSize(requestText) {
  const words = String(requestText || '').trim().split(/\s+/).filter(Boolean).length;
  if (words <= 12) return { size: 'tiny', path: 'bugfix' };
  if (words <= 80) return { size: 'mid', path: 'full' };
  return { size: 'large', path: 'full' };
}

// DEAD CODE REMOVED (VAL-1464 follow-up): `ears({state,trigger,system,response})`
// lived here and was never called — not by the engine, the CLI, the connector or
// the dashboard. Its shape, "While <state>, when <trigger>, the <system> shall
// <response>.", is also NOT the shape the tool actually emits: the live composer
// in plain.mjs produces "When <trigger>, the system <response>, so that <why>."
// Keeping a second, unused definition of the requirement sentence is how a garble
// survives review — the reader checks the one that looks authoritative.

// [NEEDS CLARIFICATION] markers present in the answers. Any marker blocks
// approval even when the APPROVED marker is present.
export function countNeedsClarification(state) {
  // `state` may be an interview state or a runFixture result (which carries
  // only `approved`), so guard the missing answers.
  return Object.values(state.answers || {}).filter((v) => /\[NEEDS CLARIFICATION/i.test(String(v))).length;
}

// ---------------------------------------------------------------------------
// Requirements — FR-### EARS statements derived from the answers. No separate
// interview field: the answers already carry the behaviour. Each requirement
// field maps to a STABLE FR-### (never renumbered; new fields only add), and
// the PO reviews, edits, or rejects each one in the spec draft before approval.
// ---------------------------------------------------------------------------
const REQUIREMENT_FIELDS = [
  { field: 'behavior', id: 'FR-001' },
  { field: 'errors', id: 'FR-002' },
];

// DEAD CODE REMOVED (VAL-1464 follow-up): `toEars(text)` lived here and was never
// called. It was the source of a THIRD garble shape — "the system shall no
// per-service adapters", a noun phrase spliced after "shall" — and because it was
// unreachable, fixing the live composer left this one looking authoritative in the
// source while doing nothing.

export function deriveRequirements(state) {
  // Spec 007 B4: one plain sentence "When X, the system does Y, so that Z", never the raw idea pasted in.
  return REQUIREMENT_FIELDS
    .filter(({ field }) => state.answers[field] && String(state.answers[field]).trim())
    .map(({ field, id }) => ({ id, source: field, ears: requirementSentence(state, id, field) || `_(needs one plain sentence: answer the follow-up question for ${id})_` }));
}

// frontmatter "paths:": the repo area from repoContext plus any area the PO
// names. Shown at approval so it can be corrected.
export function pathsFromContext(state) {
  const parts = [];
  if (state.repoContext && String(state.repoContext).trim()) parts.push(String(state.repoContext).trim());
  if (state.paths && String(state.paths).trim()) parts.push(String(state.paths).trim());
  return parts.length ? parts.join(', ') : '_(repo area not set — correct at approval)_';
}

export function createInterview({ type = 'build', idea = null, repoContext = null, packText = null, contextText = null, requestText = null, paths = null } = {}) {
  return {
    type,
    idea,
    repoContext,
    paths,
    pack: packText ? packQuestions(packText) : [],
    contextAnswers: contextText ? answeredFromContext(contextText) : [],
    sizeTriage: requestText ? triageSize(requestText) : null,
    answers: {},
    askedOrder: [],
    skipped: [],
    pendingFollowUps: [],
    contradictions: [],
    approved: false,
  };
}

// One question at a time: a pending follow-up first, then the next question the
// project context has not already answered. Returns null when complete.
export function askNext(state) {
  for (const f of state.pendingFollowUps) {
    if (!(f.id in state.answers)) return f;
  }
  for (const q of questionSet(state.pack)) {
    if (!(q.id in state.answers) && !state.skipped.includes(q.id) && !state.contextAnswers.includes(q.id)) return q;
  }
  return null;
}

export function answer(state, qid, text) {
  const answers = { ...state.answers, [qid]: text };
  const pendingFollowUps = [...state.pendingFollowUps];
  for (const rule of FOLLOWUP_RULES) {
    if (rule.qid === qid && rule.needs(text) && !pendingFollowUps.some((f) => f.id === rule.followUp.id)) {
      pendingFollowUps.push(rule.followUp);
    }
  }
  const next = {
    ...state,
    answers,
    askedOrder: [...state.askedOrder, qid],
    pendingFollowUps,
  };
  next.contradictions = detectContradictions(answers);
  return next;
}

// Negation-aware polarity of a concept stem within one answer.
function conceptPolarity(text, stem) {
  const lower = text.toLowerCase();
  const out = [];
  let idx = 0;
  while ((idx = lower.indexOf(stem, idx)) !== -1) {
    const before = lower.slice(0, idx);
    const words = before.split(/[^a-z']+/).filter(Boolean).slice(-3);
    out.push(words.some((w) => NEGATORS.includes(w)) ? 'neg' : 'pos');
    idx += stem.length;
  }
  return out;
}

// A contradiction is a concept asserted both ways across DIFFERENT answers.
// An answer that contains both polarities (e.g. a raised-and-resolved question)
// is self-consistent and does not count.
export function detectContradictions(answers) {
  const contradictions = [];
  for (const stem of POLARITY_STEMS) {
    const posAnswers = [];
    const negAnswers = [];
    for (const [qid, text] of Object.entries(answers)) {
      const pols = conceptPolarity(String(text), stem);
      if (pols.includes('pos') && !posAnswers.includes(qid)) posAnswers.push(qid);
      if (pols.includes('neg') && !negAnswers.includes(qid)) negAnswers.push(qid);
    }
    const posOnly = posAnswers.filter((q) => !negAnswers.includes(q));
    const negOnly = negAnswers.filter((q) => !posAnswers.includes(q));
    if (posOnly.length && negOnly.length) {
      contradictions.push({ concept: stem, affirmative: posOnly, negated: negOnly });
    }
  }
  return contradictions;
}

function openQuestions(state) {
  return questionSet(state.pack)
    .filter((q) => !(q.id in state.answers) && !state.skipped.includes(q.id) && !state.contextAnswers.includes(q.id))
    .map((q) => q.prompt);
}

function field(state, id) {
  const v = state.answers[id];
  return v && String(v).trim() ? String(v).trim() : '_(not answered yet)_';
}

// The spec, in the Build form, behavior-framed, every field present.
export function renderSpec(state) {
  const L = [];
  L.push('---');
  L.push(`paths: ${pathsFromContext(state)}`);
  L.push('---');
  L.push('');
  L.push(`# ${state.idea || 'Feature specification'}`);
  L.push('');
  L.push(`Status: ${state.approved ? 'APPROVED' : 'DRAFT — handoff refused until a human writes the APPROVED marker.'}`);
  L.push(`Type: ${state.type}`);
  L.push('');
  // FR-### EARS requirements derived from the answers, for the PO to review,
  // edit, or reject before approval. Numbering is stable: never renumber.
  const frs = deriveRequirements(state);
  L.push('## Requirements');
  L.push(frs.length
    ? frs.map((f) => `- **${f.id}**: ${f.ears}`).join('\n')
    : '- _(none derived yet — answer the behavior question)_');
  L.push('');
  const section = (title, id) => {
    L.push(`## ${title}`);
    L.push(field(state, id));
    L.push('');
  };
  section('Behavior', 'behavior');
  section('Goal', 'goal');
  section('Who it is for', 'who');
  section('Full scope', 'fullScope');
  section('Definition of working', 'definitionOfWorking');
  section('Constraints', 'constraints');
  section('Out of scope', 'outOfScope');
  section('Surfaces and dependencies', 'surfaces');
  section('Build components', 'buildComponents');
  L.push('## Open questions');
  const open = openQuestions(state);
  L.push(open.length ? open.map((q) => `- ${q}`).join('\n') : '- None — every core question is answered.');
  if (state.contradictions.length) {
    L.push('');
    L.push('## Contradictions');
    L.push(state.contradictions
      .map((c) => `- Contradiction on "${c.concept}": the interview states it both ways (yes in: ${c.affirmative.join(', ')}; no in: ${c.negated.join(', ')}). Resolve before approval — do not guess.`)
      .join('\n'));
  }
  return L.join('\n');
}

// The bugfix spec shape (tiny requests): current behaviour / expected behaviour
// / behaviour that must not change. No full SDD ceremony.
export function renderBugfixSpec(state) {
  const L = [];
  L.push(`# ${state.idea || 'Bugfix specification'}`);
  L.push('');
  L.push(`Status: ${state.approved ? 'APPROVED' : 'DRAFT — handoff refused until a human writes the APPROVED marker.'}`);
  L.push('');
  const section = (title, id) => {
    L.push(`## ${title}`);
    L.push(field(state, id));
    L.push('');
  };
  section('Current behaviour', 'currentBehaviour');
  section('Expected behaviour', 'expectedBehaviour');
  section('Behaviour that must not change', 'mustNotChange');
  const nc = countNeedsClarification(state);
  if (nc) {
    L.push('## Needs clarification');
    L.push(Object.entries(state.answers)
      .filter(([, v]) => /\[NEEDS CLARIFICATION/i.test(String(v)))
      .map(([k, v]) => `- ${k}: ${String(v).trim()}`)
      .join('\n'));
  }
  return L.join('\n');
}

export function renderOpenDecisions(state) {
  const L = [];
  L.push('# Open decisions');
  L.push('');
  L.push('Everything the interview could not fill with confidence, and the questions still open. Nothing here is guessed.');
  L.push('');
  L.push('## Open questions');
  const open = openQuestions(state);
  L.push(open.length ? open.map((q) => `- ${q}`).join('\n') : '- None.');
  const unsure = state.answers.unsure;
  if (unsure && String(unsure).trim()) {
    L.push('');
    L.push('## Raised and resolved during the interview');
    L.push(`- ${String(unsure).trim()}`);
  }
  if (state.contradictions.length) {
    L.push('');
    L.push('## Contradictions to resolve');
    L.push(state.contradictions
      .map((c) => `- "${c.concept}" stated both ways — resolve with the product owner.`)
      .join('\n'));
  }
  return L.join('\n');
}

// The human approval gate: handoff is refused without an APPROVED marker, and
// stays refused while any [NEEDS CLARIFICATION] marker remains.
export function checkApproval(state) {
  if (!state.approved) {
    return { approved: false, reason: 'Spec is not APPROVED. A human must write the APPROVED marker before this hands off.' };
  }
  const nc = countNeedsClarification(state);
  if (nc > 0) {
    return { approved: false, reason: `Blocked from APPROVED: ${nc} [NEEDS CLARIFICATION] marker(s) remain. Resolve them before approval.` };
  }
  return { approved: true, reason: 'Human APPROVED marker present — handoff allowed.' };
}

// Process a scripted interview fixture end to end: build the spec, surface
// open decisions and contradictions, and report the approval gate.
export function runFixture(fixture) {
  const state = createInterview({
    type: fixture.type,
    idea: fixture.idea,
    repoContext: fixture.repoContext,
    paths: fixture.paths || null,
    packText: fixture.packText || null,
    contextText: fixture.contextText || null,
    requestText: fixture.requestText || null,
  });
  state.answers = { ...(fixture.answers || {}) };
  state.askedOrder = Object.keys(state.answers);
  state.approved = !!fixture.approved;
  state.contradictions = detectContradictions(state.answers);
  return {
    spec: renderSpec(state),
    openDecisions: renderOpenDecisions(state),
    contradictions: state.contradictions,
    approved: state.approved,
  };
}