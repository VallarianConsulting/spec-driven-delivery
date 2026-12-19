// Discovery v2 (spec 006), stage 1 — the question engine upgrades. This module
// EXTENDS src/discover/engine.mjs (spec 002): it reuses createInterview, answer
// (follow-up rules, contradictions), questionSet (core bank + packs),
// deriveRequirements, countNeedsClarification and renderSpec, and layers on the
// v2 behaviour: B1 format, B2 forced questions, B3 answer modes, B4 live spec
// and floor, B5 five expansion steps, B8 approval. Pure: no I/O (store.mjs and
// the CLI do the I/O; model.mjs is the only door to a language model).
import { rolePricing, sharedPricing, priceNote } from '../config/price.mjs';
import { effectiveCalls, API_CALLS } from '../config/calls.mjs';
import { isRemoteCitation } from '../connectors/github.mjs';
import {
  createInterview,
  answer as engineAnswer,
  questionSet,
  deriveRequirements,
  countNeedsClarification,
  checkApproval,
  renderSpec,
  QUESTION_BANK,
} from './engine.mjs';
import { readdirSync, realpathSync, statSync } from 'node:fs';
import { join, resolve, sep } from 'node:path';
import { parseAnswer } from './answer-format.mjs';
import { assertOpen, isClosed, LockedError } from './lock.mjs';
import { NO_MODEL_MESSAGE } from './model.mjs';
import { STAKES_QUESTION, STAKES_LABEL, stakesFromAnswer, setStakes, stakesOf } from './stakes.mjs';
import { cutBlockers, cutsSection, verbatimRun } from './plain.mjs';
import { scopeQuestion, SCOPE_ID } from './scope.mjs';
import { shapeQuestions, shapeBlockers, RUNS_IT, rememberQuestions } from './shapes.mjs';
import { answersForPrompt } from './prompt-context.mjs';

// ---------------------------------------------------------------------------
// B2 — the nine forced questions. `owner` decides who may answer in `evidence`
// mode: goals, money, user-visible and risk questions are always human.
// `opens` on an option spawns a follow-up (B4: new ground -> new question).
// ---------------------------------------------------------------------------
const opt = (key, text, extra = {}) => ({ key, text, ...extra });

export const FORCED = [
  {
    id: 'f-done', owner: 'human',
    prompt: 'What does "done" look like, and what exact command or observation proves it (including the OFF state)?',
    options: [
      opt('A', 'A command whose output proves it works, and a second command that proves the off state'),
      opt('B', 'An observation by eye in the real UI, captured as a screenshot, on and off'),
      opt('C', 'An automated end-to-end test in CI that covers both the on and the off state'),
    ],
    recommended: 'A', reason: 'a runnable command is repeatable by anyone and cannot be argued with',
  },
  {
    id: 'f-env', owner: 'evidence',
    prompt: 'Which environment(s), store(s) and account(s) does it touch, and does it go to staging first?',
    options: [
      opt('A', 'Staging only first, promoted to production by a human after checking'),
      opt('B', 'Production only, because no staging exists for this system'),
      opt('C', 'Local and development only; it touches no shared environment or account'),
    ],
    recommended: 'A', reason: 'staging first costs little and catches the mistakes that are expensive in production',
  },
  {
    id: 'f-exists', owner: 'evidence',
    prompt: 'Does it already exist, fully or partly (repo, tickets, merged PRs)? Is the request stale?',
    options: [
      opt('A', 'It does not exist: the repo, tickets and merged PRs were searched and nothing matches'),
      opt('B', 'It partly exists: extend the existing work instead of duplicating it', { opens: { id: 'exists-delta', prompt: 'Which existing work does this extend, and what exactly is missing from it?' } }),
      opt('C', 'It fully exists or the request is stale: stop and report instead of building'),
    ],
    recommended: 'A', reason: 'a search that finds nothing is the cheapest proof that building is not duplication',
  },
  {
    id: 'f-money', owner: 'human',
    prompt: 'Does it touch money, prices, billing or spend?',
    options: [
      opt('A', 'No: it touches no money, prices, billing or spend'),
      opt('B', 'It reads or displays prices or spend only, and changes nothing', { opens: { id: 'money-detail', prompt: 'Which money figures does it show, from which source, and who may see them?' } }),
      opt('C', 'It moves, charges or changes money, prices or billing', { opens: { id: 'money-detail', prompt: 'What are the amounts and limits, who approves a money-moving action, and what is the kill switch?' } }),
    ],
    recommended: 'A', reason: 'the safest assumption to confirm is that no money moves; any other answer widens the spec',
  },
  {
    id: 'f-eyes', owner: 'human',
    prompt: 'Who must see it before it ships (UI the owner must eyeball, outward-facing text)?',
    options: [
      opt('A', 'Nobody: it is internal, not user-visible, and carries no outward-facing text'),
      opt('B', 'The owner must eyeball the UI and any outward text before it ships'),
      opt('C', 'Customers will see it, so the owner and a second reviewer sign off first'),
    ],
    recommended: 'B', reason: 'the owner eyeballing user-visible output is the cheapest quality gate there is',
  },
  {
    id: 'f-failure', owner: 'human',
    prompt: 'What happens on failure, and how is it undone?',
    options: [
      opt('A', 'It fails loudly with an alert, and undo is reverting the commit and redeploying'),
      opt('B', 'It fails safe by doing nothing and retrying, and undo is a documented rollback command'),
      opt('C', 'A partial failure is possible, so undo needs a compensating action', { opens: { id: 'undo-detail', prompt: 'What is left half-done after a partial failure, and exactly what compensating action restores it?' } }),
    ],
    recommended: 'B', reason: 'failing safe with a one-command rollback limits the damage of the failure nobody predicted',
  },
  {
    id: 'f-data', owner: 'human',
    prompt: 'What data does it touch (personal, secret, regulated) and where does that data go?',
    options: [
      opt('A', 'No personal, secret or regulated data'),
      opt('B', 'Personal data that stays inside our own systems', { opens: { id: 'data-detail', prompt: 'Which personal fields, where are they stored, how long are they kept, and who can read them?' } }),
      opt('C', 'Secrets or regulated data, or data that leaves our systems', { opens: { id: 'data-detail', prompt: 'Which secrets or regulated fields, where do they go, under what agreement, and how are they protected and deleted?' } }),
    ],
    recommended: 'A', reason: 'confirming no sensitive data is touched removes a whole branch of the spec',
  },
  {
    id: 'f-adopt', owner: 'evidence',
    prompt: 'What existing tool or library covers it (build versus adopt)?',
    options: [
      opt('A', 'An existing library or tool covers it fully, so adopt it'),
      opt('B', 'An existing tool covers the core, and we write only the glue around it'),
      opt('C', 'Nothing existing fits, so build it, and record why the existing tools fail'),
    ],
    recommended: 'B', reason: 'adopting the core and writing only the glue keeps the maintenance burden smallest',
  },
  {
    id: 'f-deps', owner: 'evidence',
    prompt: 'What breaks if a dependency goes down?',
    options: [
      opt('A', 'It degrades gracefully: the core keeps working and the dependent feature reports unavailable'),
      opt('B', 'It stops with a clear error and loses no data'),
      opt('C', 'It queues the work and replays it when the dependency returns'),
    ],
    recommended: 'A', reason: 'graceful degradation keeps users working during an outage you do not control',
  },
];
export const FORCED_IDS = FORCED.map((q) => q.id);

// Required core questions (the rest of the engine bank is asked, but optional).
const REQUIRED_CORE = ['fullScope', 'v1slice', 'goal', 'behavior', 'who'];
const HUMAN_CORE = new Set(['fullScope', 'v1slice', 'goal', 'behavior', 'who', 'priority', 'outOfScope']);

const V1SLICE = {
  id: 'v1slice', group: 'core',
  prompt: 'Name v1 explicitly as a slice of the final form: which parts ship first, and which parts of the final form are left out of it?',
};

// Questions that have no hand-written options get three generic concrete ones
// anchored on the idea, so the B1 format holds for every question.
function genericOptions(q) {
  const broad = q.id === 'fullScope';
  return {
    options: [
      opt('A', 'Keep it as the idea describes'), // FR-774: never quote the idea back
      opt('B', 'Narrower than the idea: only the part the idea names explicitly'),
      opt('C', 'Broader than the idea: include the adjacent needs the idea implies'),
    ],
    recommended: broad ? 'C' : 'A',
    reason: broad ? 'the final form should be the ambitious one; the slice that ships first is chosen separately' : 'staying with the idea as written is the least surprising starting point',
  };
}

// FR-682: the core questions whose options a model writes for the idea. Forced questions keep fixed ones.
export const OPTION_IDS = ['fullScope', 'v1slice', 'goal', 'behavior', 'who', 'trigger', 'definitionOfWorking', 'constraints', 'outOfScope', 'surfaces'];
const OPTION_MAX = 400;
// Over the cap: cut at a word boundary and end with an ellipsis, never reject the reply for length (FR-697).
const trimTo = (t, max = OPTION_MAX) => {
  if (t.length <= max) return t;
  const cut = t.slice(0, max - 1);
  const sp = cut.lastIndexOf(' ');
  return `${(sp > 0 ? cut.slice(0, sp) : cut).replace(/[\s,;:.\-]+$/, '')}…`;
};

// Plain text only: no control or bidi characters, no angle brackets, one line.
const plainOption = (t) => plain(String(t ?? '').replace(/[*_`]/g, '')).replace(/^\(?\s*recommended\s*\)?\s*[:\-\u2013\u2014]?\s*/i, '').trim();
const plain = (t) => String(t ?? '').replace(/[\u0000-\u001f\u007f-\u009f\u200b-\u200f\u202a-\u202e\u2066-\u2069]/g, ' ').replace(/[<>]/g, '').replace(/\s+/g, ' ').trim();

// Returns { options, recommended, reason } or null when the reply is not the exact shape.
export function validateOptionsReply(r, idea = '') {
  if (!r || typeof r !== 'object' || !Array.isArray(r.options) || r.options.length !== 3) return null;
  const objs = r.options.map((o) => (o && typeof o === 'object' ? o : { text: o }));
  const texts = objs.map((o) => (typeof o.text === 'string' ? plainOption(o.text) : ''));
  if (texts.some((t) => !t)) return null;
  // Spec 007 B4 / FR-774: option text may not paste the raw idea (12 or more words in a row).
  if (idea && texts.some((t) => verbatimRun(t, idea))) return null;
  let rec = r.recommended;
  if (rec === undefined || rec === null) {
    const flagged = objs.map((o, i) => (o.recommended === true ? 'ABC'[i] : null)).filter(Boolean);
    if (flagged.length !== 1) return null;
    rec = flagged[0];
  }
  if (typeof rec !== 'string' || !['A', 'B', 'C'].includes(rec.trim().toUpperCase())) return null;
  const reason = typeof r.reason === 'string' ? plain(r.reason) : '';
  if (!reason) return null;
  return { options: texts.map((text, i) => ({ key: 'ABC'[i], text: trimTo(text) })), recommended: rec.trim().toUpperCase(), reason: trimTo(reason) };
}

// FR-682, FR-683: ask the model for idea-specific options for one question, once. Accepted options are
// cached in state.optionsCache; anything else leaves the generic options in place and caches nothing.
export async function ensureOptions(state, model, budget, qid) {
  if (!model || !OPTION_IDS.includes(qid) || state.optionsCache?.[qid] || state.optionsFailed?.[qid]) return { state, events: [] };
  const q = findQuestion(state, qid);
  if (!q) return { state, events: [] };
  const failed = (st) => ({ ...st, optionsFailed: { ...(st.optionsFailed || {}), [qid]: true } }); // FR-696
  // One call, and one retry when the reply holds no usable options (FR-774). Both count toward the call budget.
  let cur = state, v = null, m;
  for (let attempt = 0; attempt < 2 && !v; attempt++) {
    try {
      m = await metered(cur, model, 'options', { idea: state.idea, question: { id: q.id, prompt: q.prompt }, answers: answersForPrompt(state.answers) }, budget, { retry: attempt === 0 });
    } catch (e) {
      if (e instanceof BudgetError) return { state: cur, events: [{ type: 'budget', qid, message: e.message }] };
      throw e;
    }
    cur = m.state;
    if (m.err) return { state: m.err.truncated ? m.state : failed(m.state), events: [{ type: 'options-error', qid, message: `model error: ${m.err.message}` }] };
    v = validateOptionsReply(m.result, state.idea);
  }
  if (!v) return { state: failed(m.state), events: [{ type: 'options-invalid', qid, message: 'the model reply was not exactly three usable options with one recommended; generic options stay' }] };
  return { state: { ...m.state, optionsCache: { ...(m.state.optionsCache || {}), [qid]: v } }, events: [{ type: 'options-generated', qid }] };
}

export function decorate(q, state) {
  if (q.options) return q;
  const cached = OPTION_IDS.includes(q.id) || (state.followUpMeta || {})[q.id] === 'ai' ? state.optionsCache?.[q.id] : null;
  const base = { ...q, ...(cached || { ...genericOptions(q), generic: true }) };
  base.owner = base.owner || (HUMAN_CORE.has(q.id) || q.group === 'pack' ? 'human' : 'evidence');
  base.required = q.required ?? (REQUIRED_CORE.includes(q.id) || q.group === 'pack');
  return base;
}

// ---------------------------------------------------------------------------
// B5.3 — "what about" probes, one per requirement per dimension.
// ---------------------------------------------------------------------------
export const PROBE_DIMS = {
  failure: { owner: 'human', ask: 'What if it fails?', o: ['It surfaces the error to the user and logs it', 'It retries safely and alerts after the retries are spent', 'It stops the whole flow and asks a human to decide'], r: 'B', why: 'retry then alert avoids both silent failure and alert spam' },
  undo: { owner: 'human', ask: 'How is it undone?', o: ['Revert the change in version control and redeploy', 'A documented command restores the previous state', 'It cannot be undone, so it needs a confirmation step first'], r: 'B', why: 'a rehearsed command beats a heroic manual fix' },
  scale: { owner: 'evidence', ask: 'What if there is ten times the volume?', o: ['Nothing changes: the volume stays small by design', 'It slows down gracefully and a limit is documented', 'It needs batching or queuing before that volume'], r: 'B', why: 'a documented limit turns a surprise into a decision' },
  'many-users': { owner: 'evidence', ask: 'What if many users do it at once?', o: ['Only one user ever does this, so it does not apply', 'Concurrent use is safe because each action is independent', 'Concurrent use needs locking or ordering rules'], r: 'B', why: 'independence is the simplest property to test' },
  phone: { owner: 'evidence', ask: 'What about on a phone?', o: ['It is not used on a phone and stays desktop only', 'It works on a phone with the same layout, reflowed', 'It needs its own phone layout and touch targets'], r: 'B', why: 'a reflowed layout covers most phone use at small cost' },
  cost: { owner: 'human', ask: 'What does it cost to run, and what if the price triples?', o: ['It adds no running cost', 'It adds a small known monthly cost with a budget alert', 'It adds cost that scales with use, so a cap is needed'], r: 'B', why: 'a known cost with an alert prevents bill shock' },
  security: { owner: 'human', ask: 'What are the security holes and who may use it?', o: ['Only authenticated staff may use it, nothing else is exposed', 'Role-based access with every action written to an audit log', 'It is exposed to the public, so it needs rate limits and review'], r: 'B', why: 'roles plus an audit log make misuse visible' },
  observability: { owner: 'evidence', ask: 'How would we know it is broken?', o: ['Errors are written to the existing log', 'A health check and an alert fire when it stops working', 'A dashboard shows its volume and failures over time'], r: 'B', why: 'an alert tells you before a user does' },
  onboarding: { owner: 'evidence', ask: 'How does a new user learn it?', o: ['It needs no onboarding because it is self-explanatory', 'A short written guide and an in-place hint explain it', 'A guided first-run walkthrough teaches it'], r: 'B', why: 'a short guide is cheap and covers most confusion' },
  demo: { owner: 'human', ask: 'What is the demo of this requirement?', o: ['A recorded screen capture of the happy path', 'A live walkthrough including the failure and the undo', 'A test run output that anyone can reproduce'], r: 'B', why: 'showing the failure path proves it is real' },
};

export function probeQuestions(state) {
  const out = [];
  for (const fr of deriveRequirements(state)) {
    for (const [dim, p] of Object.entries(PROBE_DIMS)) {
      out.push({
        id: `probe:${fr.id}:${dim}`, group: 'probe', required: true, owner: p.owner,
        prompt: `What about ${dim.replace('-', ' ')} for ${fr.id}? ${p.ask}`,
        options: p.o.map((t, i) => opt('ABC'[i], t)),
        recommended: p.r, reason: p.why,
      });
    }
  }
  return out;
}

// ---------------------------------------------------------------------------
// State
// ---------------------------------------------------------------------------
export function startSpec({ idea, answerMode = 'human', packText = null, paths = null, repoContext = null, contextText = null, askStakes = false } = {}) {
  if (!idea || !String(idea).trim()) throw new Error('startSpec needs an idea');
  const base = createInterview({ type: 'build', idea, packText, paths, repoContext, contextText, requestText: idea });
  return {
    ...base,
    v: 2,
    answerMode,
    meta: {},          // per-answer metadata: by, evidence, kind, keys
    log: [],           // append-only event log
    reopened: [],
    followUpMeta: {},  // followUp id -> parent qid
    tier: null,
    tierReason: null,
    ambition: null,
    compare: null,
    thinAllow: {},
    askStakes,         // spec 007 B3: "What is at stake?" is the first question (the CLI and dashboard always set it)
  };
}

// Ordered question list: final form first (B5.1), v1 slice, the other required
// core, the nine forced, pack questions, then optional core, then follow-ups,
// then probes once requirements exist.
export function v2Questions(state) {
  const set = questionSet(state.pack);
  const coreById = Object.fromEntries(set.map((q) => [q.id, q]));
  const req = (id) => ({ ...coreById[id], required: true });
  const forced = FORCED.map((q) => ({ ...q, group: 'forced', required: true }));
  const packQs = set.filter((q) => q.group === 'pack');
  const optionalCore = QUESTION_BANK.filter((q) => !REQUIRED_CORE.includes(q.id));
  const ordered = [
    ...(state.askStakes || 'f-stakes' in state.answers ? [{ ...STAKES_QUESTION }] : []), // spec 007 B3: the first question of every spec started by the CLI or dashboard
    req('fullScope'), { ...V1SLICE },
    req('goal'), req('behavior'), req('who'),
    ...(state.askStakes || SCOPE_ID in state.answers ? [scopeQuestion(state)] : []), // T-2080: one-off or ongoing, asked once, early: right after the five core questions
    ...forced, ...packQs, ...optionalCore.map((q) => ({ ...q, required: false })),
  ];
  const followUps = state.pendingFollowUps.map((f) => ({ ...f, group: 'followup', required: true, owner: 'human' }));
  // Spec 007: "who runs it" is asked first once a graph exists, the boxes' own checklists after the core questions.
  const shape = shapeQuestions(state);
  return [...shape.filter((q) => q.id === RUNS_IT), ...ordered.map((q) => decorate(q, state)), ...shape.filter((q) => q.id !== RUNS_IT), ...followUps.map((q) => decorate(q, state)), ...probeQuestions(state)];
}

export function findQuestion(state, qid) {
  return v2Questions(state).find((q) => q.id === qid) || null;
}

const isAnswered = (state, id) => id in state.answers;

// Which side answers a question, by answer_mode (B3).
export function routeFor(state, q) {
  if ((state.agentDeclined || []).includes(q.id)) return 'human';
  // FR-731: lead mode: the spec model never answers itself; the lead agent answers through the connector.
  if (state.answerMode === 'lead') return 'lead';
  if (state.answerMode === 'agent') return 'agent';
  if (state.answerMode === 'evidence' && q.owner === 'evidence') return 'agent';
  return 'human';
}

export function openQueue(state) {
  const qs = v2Questions(state);
  const open = qs.filter((x) => !isAnswered(state, x.id) && !state.contextAnswers.includes(x.id) && x.required);
  // A skipped question (stage 3) goes behind the others; when only skipped ones remain, the first comes back.
  // A question the chat opened goes first (FR-720): it is what the person is talking about right now.
  const chatFirst = (x) => (state.followUpMeta || {})[x.id] === 'chat';
  // Newest chat question first: it is the one being talked about.
  // Then the question the AI wrote from the graph (FR-723), then the checklist.
  const aiNext = (x) => (state.followUpMeta || {})[x.id] === 'ai';
  // A question a review opened (FR-727) comes after the chat's and before the AI's own.
  const reviewNext = (x) => (state.followUpMeta || {})[x.id] === 'review';
  const queue = [...open.filter(chatFirst).reverse(), ...open.filter(reviewNext), ...open.filter(aiNext), ...open.filter((x) => !chatFirst(x) && !aiNext(x) && !reviewNext(x))];
  // Spec 007 B3: "What is at stake?" is the very first question, ahead of the AI's, the shape checklists and "who runs it".
  const stakes = open.find((x) => x.id === 'f-stakes');
  const q = stakes || queue.find((x) => !(state.skipped || []).includes(x.id)) || queue[0];
  return { q, queue };
}

export function nextItem(state) {
  const { q } = openQueue(state);
  if (q) return { kind: 'question', q, route: routeFor(state, q) };
  return { kind: 'done' };
}

// Lead mode (spec 022): every open question the agent can answer now, the one nextItem picks first, then the rest in queue order.
export function openQuestions(state, max = 25) {
  const { q, queue } = openQueue(state);
  if (!q) return [];
  return [q, ...queue.filter((x) => x.id !== q.id)].slice(0, max);
}

// ---------------------------------------------------------------------------
// Answering
// ---------------------------------------------------------------------------
// Skip (stage 3): the question goes behind the others, recorded in state and the log with who did it.
export function skipQuestion(state, qid, by = 'human', name = null) {
  assertOpen(state, 'skip a question');
  if (!findQuestion(state, qid)) throw new Error(`unknown question: ${qid}`);
  if (qid in state.answers) throw new Error('that question is already answered');
  return { ...state, skipped: [...(state.skipped || []).filter((x) => x !== qid), qid], log: [...state.log, { ev: 'skipped', qid, by, ...(name ? { name } : {}) }] };
}

// Which answers depend on which (B3: an overrule reopens dependent sections).
const DEPENDS = {
  goal: ['f-done'],
  fullScope: ['v1slice'],
  'f-exists': ['f-adopt', 'f-env'],
  'f-money': ['f-failure', 'f-eyes'],
  'f-data': ['f-deps', 'f-failure'],
  'f-env': ['f-failure'],
  'f-adopt': ['f-deps'],
  behavior: ['probe:FR-001:'],
  errors: ['probe:FR-002:'],
};

function dependentsOf(qid, answers) {
  const out = new Set();
  const walk = (id) => {
    for (const d of DEPENDS[id] || []) {
      const hits = d.endsWith(':') ? Object.keys(answers).filter((k) => k.startsWith(d)) : [d];
      for (const h of hits) {
        if (!out.has(h)) { out.add(h); walk(h); }
      }
    }
  };
  walk(qid);
  return [...out].filter((id) => id in answers);
}

function dropAnswer(state, id) {
  const answers = { ...state.answers };
  delete answers[id];
  const meta = { ...state.meta };
  delete meta[id];
  return { ...state, answers, meta, askedOrder: state.askedOrder.filter((x) => x !== id) };
}

// A refusal carries the state with the refusal logged, so the caller can
// persist it to question-log.md (FR-604): `err.state`.
export class RefusalError extends Error {
  constructor(message, code, state, qid, by) {
    super(message);
    this.code = code;
    this.state = { ...state, log: [...state.log, { ev: 'refused', qid, by, why: message }] };
  }
}
export class NoEvidenceError extends RefusalError {
  constructor(qid, state) {
    super(`agent answer to ${qid} refused: it cites no evidence that looks like a path, URL, ticket id or commit sha`, 'NO_EVIDENCE', state, qid, 'agent');
  }
}
export class OwnershipError extends RefusalError {
  constructor(qid, state) {
    super(`agent answer to ${qid} refused: it is a human-owned question and answer_mode is ${state.answerMode}`, 'HUMAN_OWNED', state, qid, 'agent');
  }
}

// A citation: a URL, a ticket id, a #number, a commit sha (needs a digit), or
// a path / file name. Bare words such as "n/a" or "trust me" are not evidence.
const CITE = [
  /^https?:\/\/\S+$/i,
  /^[A-Z][A-Z0-9]+-\d+$/,
  /^#\d+$/,
  /^(?=[0-9a-f]*\d)[0-9a-f]{7,40}$/,
  /^[\w.-]{2,}\/[\w./#:-]*$/,
  /^[\w./-]*\w{2,}\.[A-Za-z][A-Za-z0-9]{1,5}(?::\d+(?:-\d+)?)?(?:#[\w-]+)?$/,
];
// Local path evidence must EXIST (FR-693), inside the repo root or a checked evidence root. A bare
// file name (no slash) is searched for under those directories (FR-685). URLs, ticket ids, #numbers
// and shas are not paths and stay as they were.
const SKIP_DIRS = new Set(['node_modules', '.git']);
const SUFFIX = /(?::\d+(?:-\d+)?)?(?:#[\w-]+)?$/;
const real = (p) => { try { return realpathSync(p); } catch { return null; } };
const inside = (base, p) => p === base || p.startsWith(base.endsWith(sep) ? base : base + sep);

// FR-692: every evidence_roots entry must realpath to a directory inside the repo root.
export function checkEvidenceRoots(root, roots, { strict = true } = {}) {
  if (roots === undefined || roots === null) return [];
  if (!Array.isArray(roots)) { if (strict) throw new Error('evidence_roots must be an array of directories'); return []; }
  const realRoot = real(root) || resolve(root);
  const out = [];
  for (const raw of roots) {
    const rp = typeof raw === 'string' && raw ? real(resolve(realRoot, raw)) : null;
    let ok = !!rp && inside(realRoot, rp);
    if (ok) { try { ok = statSync(rp).isDirectory(); } catch { ok = false; } }
    if (!ok) {
      if (strict) throw new Error(`evidence_roots entry "${raw}" must be an existing directory inside the repo root (${realRoot})`);
      continue;
    }
    out.push(rp);
  }
  return out;
}

function findFile(dir, name, depth, budget) {
  let entries;
  try { entries = readdirSync(dir, { withFileTypes: true }); } catch { return false; }
  for (const d of entries) {
    if (--budget.n < 0) return false;
    if (d.name === name && d.isFile()) return true;
  }
  if (depth <= 0) return false;
  for (const d of entries) if (d.isDirectory() && !SKIP_DIRS.has(d.name) && findFile(join(dir, d.name), name, depth - 1, budget)) return true;
  return false;
}

function localPathExists(p, { root = process.cwd(), evidenceRoots = [] } = {}) {
  const realRoot = real(root) || resolve(root);
  const bases = [realRoot, ...checkEvidenceRoots(realRoot, evidenceRoots, { strict: false })];
  if (!p.includes('/')) {
    if (!/^[\w][\w.-]*$/.test(p)) return false;
    const budget = { n: 50000 };
    return bases.some((b) => findFile(b, p, 8, budget));
  }
  if (p.startsWith('/')) { const rp = real(p); return !!rp && bases.some((b) => inside(b, rp)); }
  return bases.some((b) => { const rp = real(resolve(b, p)); return !!rp && inside(b, rp); });
}

export function isCitation(e, opts = {}) {
  return String(e ?? '').split(/\s+/).map((t) => t.replace(/^[("'`]+|[)"'`,;]+$/g, '').replace(/\.+$/, '')).some((t) => {
    if (!t) return false;
    // Spec 009 FR-953: owner/name@ref:path[:line] counts only when the GitHub check (async, done by the caller) verified it.
    if (isRemoteCitation(t)) return !!(opts.remote && opts.remote.has(t));
    if (CITE.slice(0, 4).some((re) => re.test(t))) return true;
    const abs = /^\/[\w./@+-]*[\w]$/.test(t.replace(SUFFIX, '')) && !t.startsWith('//');
    if (!abs && !CITE[4].test(t) && !CITE[5].test(t)) return false;
    return localPathExists(t.replace(SUFFIX, ''), opts);
  });
}

export function applyAnswer(state, qid, input, { by = 'human', evidence = [], root, evidenceRoots, rationale = null, extend = false, remote = null } = {}) {
  assertOpen(state, 'take an answer');
  // T-2040: a question that was shown keeps its id. When its box (or requirement) has since left the graph, the answer is
  // still taken and kept as an orphan answer; only an id that was never shown is refused.
  let q = findQuestion(state, qid);
  let orphan = null;
  if (!q) {
    const was = state.qreg?.[qid];
    if (!was) throw new Error(`unknown question: ${qid}`);
    q = { id: qid, group: was.group || 'shape', required: false, owner: was.owner || 'human', prompt: was.prompt, options: was.options || [], recommended: was.recommended, reason: was.reason, box: null };
    orphan = { box: was.box || null, label: was.label || null, prompt: was.prompt };
  }
  if (by === 'agent') {
    // FR-731: in lead mode the lead agent answers every question, person-owned ones included, with a reason.
    const judged = state.answerMode === 'agent' || state.answerMode === 'lead';
    if (!judged && q.owner === 'human') throw new OwnershipError(qid, state);
    // FR-698: in agent (and lead) mode a judgment answer carries its rationale instead of evidence
    if (!(judged && typeof rationale === 'string' && rationale.trim()) && !(Array.isArray(evidence) && evidence.some((x) => isCitation(x, { root, evidenceRoots, remote })))) throw new NoEvidenceError(qid, state);
  }
  const parsed = parseAnswer(q, input);
  if (q.check) { const why = q.check(parsed, input); if (why) throw new Error(why); } // spec 007: a shape answer that names no kind, runner or path is refused
  if (q.group === 'probe' && parsed.kind === 'custom' && parsed.text.split(/\s+/).filter(Boolean).length < 4) {
    throw new Error(`probe answer must be substantive (a reason, not just "${parsed.text}"): say why in at least a sentence`);
  }
  let cur = state;
  const prevText = state.answers[qid];
  const prevMeta = state.meta[qid];
  // extend (FR-733): the text grows by an added AI answer; every gate still runs and approval still clears,
  // but it is not a changed decision, so nothing that depends on it reopens.
  const changed = !extend && prevText !== undefined && prevText !== parsed.text;
  if (changed) {
    // The answer moved: its follow-ups and everything that depended on it reopen.
    for (const [fid, parent] of Object.entries(cur.followUpMeta)) {
      if (parent === qid) {
        cur = dropAnswer({ ...cur, pendingFollowUps: cur.pendingFollowUps.filter((f) => f.id !== fid) }, fid);
      }
    }
    for (const dep of dependentsOf(qid, cur.answers)) {
      cur = dropAnswer(cur, dep);
      cur = {
        ...cur,
        agentDeclined: (cur.agentDeclined || []).filter((x) => x !== dep),
        reopened: [...cur.reopened, { qid: dep, because: qid }],
        log: [...cur.log, { ev: 'reopen', qid: dep, because: qid }],
      };
    }
  }
  let next = engineAnswer(cur, qid, parsed.text);
  if (changed || prevText === undefined || (extend && prevText !== parsed.text)) next = { ...next, approved: false };
  const overruled = prevMeta?.by === 'agent' && by === 'human' && changed;
  next = {
    ...next,
    meta: { ...next.meta, [qid]: { by, evidence, ...(remote && remote.size ? { commits: Object.fromEntries([...remote].filter(([k]) => (evidence || []).some((e) => String(e).includes(k)))) } : {}), kind: parsed.kind, keys: parsed.keys, ...(by === 'agent' && (state.answerMode === 'agent' || state.answerMode === 'lead') && rationale && String(rationale).trim() ? { rationale: String(rationale) } : {}), ...(overruled ? { overruled: true } : {}) } },
    log: [...next.log, { ev: 'answer', qid, by }],
  };
  if (orphan) {
    const what = orphan.label ? `the box "${orphan.label}" is no longer in the graph` : 'the part this question was about is no longer in the graph';
    next = {
      ...next,
      orphans: { ...(next.orphans || {}), [qid]: { ...orphan, answer: parsed.text, by, note: `${what}: the answer is kept as an orphan answer` } },
      log: [...next.log, { ev: 'orphan-answer', qid, by, ...(orphan.label ? { box: orphan.label } : {}) }],
    };
  }
  next = rememberQuestions(next, probeQuestions(next)); // the probes shown so far stay answerable if their requirement goes
  // B4: an answer that opens new ground spawns a follow-up question.
  for (const k of parsed.keys) {
    const o = q.options.find((x) => x.key === k);
    if (o && o.opens && !next.pendingFollowUps.some((f) => f.id === o.opens.id)) {
      next = { ...next, pendingFollowUps: [...next.pendingFollowUps, { id: o.opens.id, prompt: o.opens.prompt }], followUpMeta: { ...next.followUpMeta, [o.opens.id]: qid } };
    }
  }
  if (qid === 'f-stakes') { // spec 007 B3: the answer sets the dial; a change re-opens the review rounds
    const lvl = stakesFromAnswer(parsed.text, parsed.keys);
    if (lvl) next = setStakes(next, lvl, by);
  }
  return next.optionsFailed ? { ...next, optionsFailed: {} } : next; // a new answer lets a failed options call be retried (FR-696)
}

// B3: drive agent-routed questions through the model until a human question is
// next. An answer with no evidence is rejected and logged, never stored.
// Limits on model use (FR-615). Usage is kept in the state so the caps hold
// across separate `spec next` runs. Cost is estimated from the token usage the
// provider returns; the next call is estimated at the dearest call so far.
// maxCalls follows where the model runs (T-1902): 150 on a self-hosted model, 200 on a paid API (unchanged); an explicit max_model_calls wins.
// max_cost_usd stays the real guard.
export const DEFAULT_BUDGET = { maxCalls: API_CALLS, maxCostUsd: 2.0, pricing: { in: 3, out: 15 } }; // USD per million tokens
export class BudgetError extends Error {}
// The budget a settings file asks for: ONE shared call cap and cost cap, with each role's own prices (FR-907).
export function budgetOf(c = {}, env = process.env) {
  // T-1902: what a model charges follows where it runs (src/config/price.mjs): 0 on our own hosts unless the settings give a price.
  const shared = sharedPricing(c, DEFAULT_BUDGET.pricing, env);
  const note = priceNote(c, DEFAULT_BUDGET.pricing, env);
  return { maxCalls: effectiveCalls(c, env).value, maxCostUsd: c.max_cost_usd ?? DEFAULT_BUDGET.maxCostUsd, pricing: { in: shared.in, out: shared.out }, rolePricing: rolePricing(c, DEFAULT_BUDGET.pricing, env), ...(note ? { priceNote: note } : {}) };
}
const round6 = (n) => Math.round(n * 1e6) / 1e6;

// The spend so far, priced at the CURRENT pricing (FR-710). metered() starts from this, and anything that adds
// several metered() results together (the parallel stack challenge, FR-711) must use it as the base too.
export function pricedUsage(usage, budget) {
  const b = { ...DEFAULT_BUDGET, ...(budget || {}) };
  const pin = b.pricing?.in ?? 0; const pout = b.pricing?.out ?? 0;
  const costOf = (use) => (use ? ((use.input_tokens || 0) * pin + (use.output_tokens || 0) * pout) / 1e6 : 0);
  // Spend is priced from stored token counts at the CURRENT pricing, so changing price_in/out_per_mtok (for example
  // to 0 for a free local model) re-prices everything already spent. A state saved before token counts were kept
  // has only a dollar figure: that figure stands, except that it counts as 0 when the current pricing is free.
  const free = pin === 0 && pout === 0;
  const u0 = usage || { calls: 0, usd: 0, maxCall: 0 };
  const hasTok = Number.isFinite(u0.inTok) && Number.isFinite(u0.outTok);
  const u = {
    ...u0,
    usd: hasTok ? round6(costOf({ input_tokens: u0.inTok, output_tokens: u0.outTok })) : (free ? 0 : u0.usd),
    maxCall: hasTok ? costOf({ input_tokens: u0.maxInTok || 0, output_tokens: u0.maxOutTok || 0 }) : (free ? 0 : u0.maxCall),
  };
  // Spec 009 FR-907: when calls were made through roles, each role's tokens are priced with that role's own prices.
  if (hasTok && u0.byRole && Object.keys(u0.byRole).length) {
    let usd = 0; let maxCall = 0;
    for (const [role, r] of Object.entries(u0.byRole)) {
      const p = rolePrice(b, role);
      usd += ((r.inTok || 0) * p.in + (r.outTok || 0) * p.out) / 1e6;
      maxCall = Math.max(maxCall, ((r.maxInTok || 0) * p.in + (r.maxOutTok || 0) * p.out) / 1e6);
    }
    u.usd = round6(usd); u.maxCall = maxCall;
  }
  return u;
}

// What one role charges: its own price (budget.rolePricing), else the shared price.
export function rolePrice(budget, role) {
  const b = { ...DEFAULT_BUDGET, ...(budget || {}) };
  const own = b.rolePricing && b.rolePricing[role];
  return { in: own?.in ?? b.pricing?.in ?? 0, out: own?.out ?? b.pricing?.out ?? 0 };
}

// Calls and cost per role, for the dashboard status (FR-907): { interviewer: { calls, usd }, ... }; {} when no role was used.
export function roleUsage(usage, budget) {
  const out = {};
  for (const [role, r] of Object.entries((usage && usage.byRole) || {})) {
    const p = rolePrice(budget, role);
    out[role] = { calls: r.calls || 0, usd: round6(((r.inTok || 0) * p.in + (r.outTok || 0) * p.out) / 1e6) };
  }
  return out;
}

// `retry: false` marks a call that is itself a retry (a content retry): its own timeout or cut-off is not retried again.
// FR-2080: two model steps that start from the same state and run together each return their own copy of it. This puts them back
// into one: `a` is kept whole, and from `b` it takes only what b is allowed to change (`fields`), its calls (usage) and its log lines.
export function mergeBranches(base, a, b, fields = []) {
  const ub = base.usage || {}; const ua = a.usage || ub; const uc = b.usage || ub;
  const sum = (k) => (ub[k] || 0) + ((ua[k] || 0) - (ub[k] || 0)) + ((uc[k] || 0) - (ub[k] || 0));
  const top = (k) => Math.max(ub[k] || 0, ua[k] || 0, uc[k] || 0);
  let usage = a.usage || b.usage ? { ...ua, calls: sum('calls'), usd: round6(sum('usd')), inTok: sum('inTok'), outTok: sum('outTok'), maxCall: top('maxCall'), maxInTok: top('maxInTok'), maxOutTok: top('maxOutTok') } : base.usage;
  const roles = new Set([...Object.keys(ua.byRole || {}), ...Object.keys(uc.byRole || {})]);
  if (roles.size) {
    const z = { calls: 0, inTok: 0, outTok: 0, maxInTok: 0, maxOutTok: 0 };
    const at = (u, r) => ((u.byRole || {})[r]) || z;
    usage = { ...usage, byRole: Object.fromEntries([...roles].map((r) => {
      const o = at(ub, r); const x = at(ua, r); const y = at(uc, r);
      return [r, { calls: o.calls + (x.calls - o.calls) + (y.calls - o.calls), inTok: o.inTok + (x.inTok - o.inTok) + (y.inTok - o.inTok), outTok: o.outTok + (x.outTok - o.outTok) + (y.outTok - o.outTok), maxInTok: Math.max(o.maxInTok, x.maxInTok, y.maxInTok), maxOutTok: Math.max(o.maxOutTok, x.maxOutTok, y.maxOutTok) }];
    })) };
  }
  const merged = { ...a, log: [...(a.log || []), ...(b.log || []).slice((base.log || []).length)] };
  if (usage) merged.usage = usage;
  for (const f of fields) merged[f] = b[f];
  return merged;
}

export async function metered(state, model, task, input, budget, { retry = true } = {}) {
  const b = { ...DEFAULT_BUDGET, ...(budget || {}) };
  const pin = b.pricing?.in ?? 0; const pout = b.pricing?.out ?? 0;
  const costOf = (use) => (use ? ((use.input_tokens || 0) * pin + (use.output_tokens || 0) * pout) / 1e6 : 0);
  const u0 = state.usage || { calls: 0, usd: 0, maxCall: 0 };
  const hasTok = Number.isFinite(u0.inTok) && Number.isFinite(u0.outTok);
  const u = pricedUsage(state.usage, budget);
  if (u.calls >= b.maxCalls) throw new BudgetError(`stopped before the next model call: max_model_calls (${b.maxCalls}) reached; a human takes over`);
  if (u.usd + u.maxCall > b.maxCostUsd || u.usd >= b.maxCostUsd) throw new BudgetError(`stopped before the next model call: it would pass max_cost_usd (${b.maxCostUsd}); spent about $${u.usd.toFixed(4)}; a human takes over`);
  let usage = { calls: u.calls, usd: u.usd, maxCall: u.maxCall, inTok: hasTok ? u0.inTok : 0, outTok: hasTok ? u0.outTok : 0, maxInTok: hasTok ? (u0.maxInTok || 0) : 0, maxOutTok: hasTok ? (u0.maxOutTok || 0) : 0 };
  if (u0.byRole) usage.byRole = Object.fromEntries(Object.entries(u0.byRole).map(([k, v]) => [k, { ...v }]));
  // One call, billed from the usage the provider returned. A cut-off reply was billed too.
  const once = async (opts) => {
    let result = null; let err = null;
    try { result = await model.run(task, input, opts); } catch (e) { err = e; }
    const use = err && !err.truncated ? null : model.lastUsage;
    // Spec 009 FR-907: a router names the role that served the call (lastRole; null for a task no role owns), and the
    // call is priced with that role's prices and counted under that role. A single model has no lastRole: nothing changes.
    const role = model.lastRole === undefined ? undefined : (model.lastRole || 'model');
    const p = role === undefined ? { in: pin, out: pout } : rolePrice(b, role);
    const inT = (use && use.input_tokens) || 0; const outT = (use && use.output_tokens) || 0;
    const cost = (inT * p.in + outT * p.out) / 1e6;
    usage = {
      calls: usage.calls + 1, usd: round6(usage.usd + cost), maxCall: Math.max(usage.maxCall, cost),
      inTok: usage.inTok + inT, outTok: usage.outTok + outT,
      maxInTok: Math.max(usage.maxInTok, inT), maxOutTok: Math.max(usage.maxOutTok, outT),
      ...(usage.byRole ? { byRole: usage.byRole } : {}),
      ...(b.priceNote ? { priceNote: b.priceNote } : {}),
    };
    if (role !== undefined) {
      const r = (usage.byRole = usage.byRole || {})[role] || { calls: 0, inTok: 0, outTok: 0, maxInTok: 0, maxOutTok: 0 };
      usage.byRole[role] = { calls: r.calls + 1, inTok: r.inTok + inT, outTok: r.outTok + outT, maxInTok: Math.max(r.maxInTok, inT), maxOutTok: Math.max(r.maxOutTok, outT) };
    }
    return { result, err };
  };
  let { result, err } = await once();
  // FR-702: a reply cut off at the token limit is retried once with double the limit, under the same caps.
  // T-1902: a TIMEOUT is never retried. The shared gate may be holding the request in its queue, and an abort-and-retry would
  // put the work at the back of the line and stack load; the request is cancelled (closed) and the failure is shown plainly.
  if (retry && err && err.truncated && usage.calls < b.maxCalls && usage.usd + usage.maxCall <= b.maxCostUsd && usage.usd < b.maxCostUsd) {
    ({ result, err } = await once({ maxTokens: err.limit * 2 }));
  }
  return { state: { ...state, usage }, result, err };
}

export async function autoAnswer(state, model, budget, { root, evidenceRoots, save = null, remoteVerifier = null } = {}) {
  const events = [];
  let cur = state;
  let saved = state;
  for (let guard = 0; guard < 500; guard++) {
    // FR-704: hand every step's state to the caller, so a crash or a cap part-way loses nothing
    if (save && cur !== saved) { save(cur); saved = cur; }
    const item = nextItem(cur);
    if (item.kind !== 'question' || item.route !== 'agent') break;
    let q = item.q;
    const decline = (type, why) => {
      events.push({ type, qid: q.id, message: why });
      cur = { ...cur, agentDeclined: [...(cur.agentDeclined || []), q.id], log: [...cur.log, { ev: type, qid: q.id, why }] };
    };
    if (!model) { decline('skipped', NO_MODEL_MESSAGE); continue; }
    if (OPTION_IDS.includes(q.id)) {
      // FR-690: the agent picks from the tailored options too; a failed options call leaves the generic ones.
      cur = (await ensureOptions(cur, model, budget, q.id)).state;
      q = findQuestion(cur, q.id) || q;
    }
    // FR-698, FR-700: in agent mode the agent answers every question; what evidence cannot prove is a judgment
    // call with a rationale. Returns 'stop' when the budget ends the run, else 'next'.
    const judge = async (prefix = '') => {
      let jm;
      try {
        jm = await metered(cur, model, 'judgment-answer', { idea: cur.idea, question: { id: q.id, prompt: q.prompt, options: q.options, recommended: q.recommended }, answered: answersForPrompt(cur.answers) }, budget);
      } catch (e) {
        if (e instanceof BudgetError) { decline('budget', e.message); return 'stop'; }
        throw e;
      }
      cur = jm.state;
      if (jm.err) { decline('agent-declined', `model error: ${jm.err.message}`); return 'next'; }
      const jr = jm.result;
      const pick = jr && (jr.choice || jr.text);
      let why = jr && typeof jr.rationale === 'string' ? plain(jr.rationale) : '';
      if (!pick || !why) { decline('agent-declined', 'the judgment gave no answer or no rationale'); return 'next'; }
      const assumed = (Array.isArray(jr.assumptions) ? jr.assumptions : []).map((a) => plain(a)).filter(Boolean);
      if (assumed.length) why = `${why} ASSUMED (unverified): ${assumed.join('; ')}`;
      why = trimTo(`${prefix}${why}`, 800);
      try {
        cur = applyAnswer(cur, q.id, pick, { by: 'agent', rationale: why });
      } catch (e) {
        if (!(e instanceof RefusalError)) throw e;
        cur = { ...e.state, agentDeclined: [...(e.state.agentDeclined || []), q.id] };
        events.push({ type: 'agent-rejected', qid: q.id, message: e.message });
        return 'next';
      }
      events.push({ type: 'agent-answered', qid: q.id, evidence: [], rationale: why, judgment: true });
      return 'next';
    };
    const agentMode = cur.answerMode === 'agent';
    if (agentMode && q.owner === 'human') { if (await judge() === 'stop') break; continue; }
    let m;
    try {
      m = await metered(cur, model, 'evidence-answer', { idea: cur.idea, question: { id: q.id, prompt: q.prompt, options: q.options, recommended: q.recommended }, answered: answersForPrompt(cur.answers) }, budget);
    } catch (e) {
      if (e instanceof BudgetError) { decline('budget', e.message); break; }
      throw e;
    }
    cur = m.state;
    if (m.err) { decline('agent-declined', `model error: ${m.err.message}`); continue; }
    const r = m.result;
    if (!r || !r.answerable) {
      if (agentMode) { if (await judge('No evidence found; ') === 'stop') break; continue; }
      decline('agent-declined', 'could not prove an answer from evidence'); continue;
    }
    const ev = (r.evidence || []).filter((e) => String(e).trim());
    // Spec 009 FR-953: owner/name@ref:path[:line] evidence is checked against GitHub first (read only), then counted like any other.
    const rv = remoteVerifier ? await remoteVerifier(ev) : { verified: new Map(), notes: [] };
    for (const n of rv.notes) events.push({ type: 'evidence-unverified', qid: q.id, message: n });
    if (!ev.some((x) => isCitation(x, { root, evidenceRoots, remote: rv.verified }))) {
      if (agentMode) { if (await judge('No evidence found; ') === 'stop') break; continue; }
      decline('agent-rejected', 'answer cited no evidence that looks like a path, URL, ticket id or commit sha'); continue;
    }
    try {
      cur = applyAnswer(cur, q.id, r.choice || r.text, { by: 'agent', evidence: ev, root, evidenceRoots, remote: rv.verified });
    } catch (e) {
      if (!(e instanceof RefusalError)) throw e;
      cur = { ...e.state, agentDeclined: [...(e.state.agentDeclined || []), q.id] };
      events.push({ type: 'agent-rejected', qid: q.id, message: e.message });
      continue;
    }
    events.push({ type: 'agent-answered', qid: q.id, evidence: ev });
  }
  return { state: cur, events };
}

// The live spec: the engine's rendering plus the v2 record of who decided what.
export function renderV2(state) {
  const base = renderSpec(state);
  const cut = base.indexOf('\n## Open questions');
  const head = cut === -1 ? base : base.slice(0, cut);
  const contra = base.indexOf('\n## Contradictions');
  let head2 = head.replace(/## Full scope\n[^\n]*\n\n/, '');
  head2 = head2.replace('## Requirements', `## Final form\n${state.answers.fullScope || '_(not answered yet: the final form comes first)_'}\n\n## v1 slice\n${state.answers.v1slice || '_(not named yet)_'}\n\n## Requirements`);
  const tail = contra === -1 ? '' : base.slice(contra);
  if (state.approved && state.approvedBy) head2 = head2.replace(/^(Status: APPROVED.*)$/m, `$1\nAPPROVED: ${state.approvedBy} ${state.approvedOn}`);
  const L = [head2, '', '## Decisions and who made them'];
  const qs = v2Questions(state);
  const answered = qs.filter((q) => q.id in state.answers);
  if (!answered.length) L.push('- _(nothing answered yet)_');
  for (const q of answered) {
    const m = state.meta[q.id] || { by: 'human' };
    const who = m.by === 'agent'
      ? (m.rationale ? `answered by agent (judgment), because: ${m.rationale}` : `answered by agent, because: ${(m.evidence || []).join('; ')}`)
      : `answered by human${m.overruled ? ' (overruled the agent)' : ''}`;
    L.push(`- **${q.id}**: ${state.answers[q.id]}`, `  - _${who}_`);
  }
  if (state.reopened.length) {
    L.push('', '## Reopened by an overrule');
    for (const r of state.reopened) L.push(`- ${r.qid} (because ${r.because} changed)`);
  }
  if (stakesOf(state)) L.push('', '## What is at stake', `- ${STAKES_LABEL[stakesOf(state)]}`);
  const f = estimateFloor(state);
  L.push('', '## Size', `- floor: ${f.tier} (${f.reasons.join('; ') || 'nothing raises it'}); chosen: ${effectiveTier(state)}${state.tierReason ? `; reason for going below: ${state.tierReason}` : ''}`);
  const stepSection = (title, rec, line) => {
    L.push('', `## ${title}`);
    if (!rec) L.push('- _(not run)_');
    else if (rec.status !== 'recorded') L.push(`- ${rec.status.toUpperCase()}: ${rec.note}`);
    else rec.items.forEach((it, i) => L.push(`- #${i + 1} ${line(it)}: ${it.decision ? `${it.decision} (${it.why})` : 'UNDECIDED'}`));
  };
  stepSection('Ambition pass', state.ambition, (it) => it.text);
  stepSection('Compared to the best', state.compare, (it) => `${it.product}: ${it.gap}`);
  if (state.usage) L.push('', '## Model use', `- ${state.usage.calls} model call(s), about $${state.usage.usd.toFixed(4)} estimated from returned token usage${state.usage.priceNote ? ` (${state.usage.priceNote})` : ''}`);
  const thin = Object.entries(state.thinAllow);
  if (thin.length) L.push('', '## Thin-word allowances', ...thin.map(([, v]) => `- "${v.term}" in ${v.qid}: ${v.reason} (follow-up ${v.ticket})`));
  const open = qs.filter((q) => q.required && !(q.id in state.answers) && !state.contextAnswers.includes(q.id));
  L.push('', '## Open questions', open.length ? open.map((q) => `- ${q.id}: ${q.prompt}`).join('\n') : '- None: every required question is answered.');
  return L.join('\n') + (tail ? '\n' + tail : '') + '\n\n' + cutsSection(state);
}

// ---------------------------------------------------------------------------
// B4 — the size floor. Tiers: none (one-line fix), paragraph, full (pages).
// The estimate only sets a FLOOR; going up is free, going below needs a reason.
// ---------------------------------------------------------------------------
export const TIERS = ['none', 'paragraph', 'full'];
const MONEY_IDEA = /\b(pay|payment|payments|paying|billing|price|prices|pricing|charge|charges|invoice|refund|refunds|checkout|stripe|subscription|spend)\b/i;
const IRREVERSIBLE = /irreversib|cannot be undone|can't be undone|no undo|permanent/i;

// T-2095 (FR-2060): a free-text answer that opens with a negation (none, no, nothing, not, n/a, nobody) says "there is none of
// this", whatever words follow ("None personal; chat goes to our model backend"). It never counts as sensitive.
export const NEGATED = /^\s*(?:none|no|nothing|not|nope|nil|nobody|n\/a|na)\b/i;

export function estimateFloor(state) {
  const reasons = [];
  let score = 0;
  const add = (n, why) => { score += n; reasons.push(`${why} (+${n})`); };
  const a = (id) => state.answers[id];
  const keys = (id) => state.meta[id]?.keys || [];
  const custom = (id) => a(id) !== undefined && keys(id).length === 0;

  if (MONEY_IDEA.test(state.idea || '')) add(3, 'the idea touches money');
  else if (keys('f-money').includes('C') || (custom('f-money') && !NEGATED.test(a('f-money')))) add(3, 'it moves money');
  else if (keys('f-money').includes('B')) add(1, 'it displays money');

  if (keys('f-data').includes('C') || (custom('f-data') && !NEGATED.test(a('f-data')))) add(2, 'secret or regulated data');
  else if (keys('f-data').includes('B')) add(1, 'personal data');

  if (keys('f-eyes').includes('C')) add(2, 'customer-visible');
  else if (keys('f-eyes').includes('B') || (custom('f-eyes') && !NEGATED.test(a('f-eyes')))) add(1, 'user-visible');

  if (keys('f-failure').includes('C') || (custom('f-failure') && IRREVERSIBLE.test(a('f-failure')))) add(2, 'hard to undo');

  for (const id of ['f-env', 'surfaces']) {
    if (custom(id) || (id === 'surfaces' && a(id))) {
      const n = String(a(id)).split(/,|;|\band\b/i).map((x) => x.trim()).filter(Boolean).length;
      if (n >= 3) { add(2, `touches ${n} systems`); break; }
    }
  }
  const words = String(state.idea || '').trim().split(/\s+/).filter(Boolean).length;
  const tier = score >= 2 ? 'full' : score === 1 ? 'paragraph' : words <= 12 ? 'none' : 'paragraph';
  return { tier, score, reasons };
}

export function effectiveTier(state) {
  return state.tier || estimateFloor(state).tier;
}

export function setTier(state, tier, reason = null, by = 'human') {
  assertOpen(state, 'change its size tier');
  if (!TIERS.includes(tier)) throw new Error(`unknown tier "${tier}": use ${TIERS.join(', ')}`);
  const has = reason && String(reason).trim();
  return { ...state, tier, tierReason: has ? String(reason).trim() : null, tierReasonFloor: has ? estimateFloor(state).tier : null, log: [...state.log, { ev: 'tier', tier, reason: reason || '', by }] };
}

// ---------------------------------------------------------------------------
// B5.2 / B5.4 — ambition pass and compare-to-best: model-backed steps whose
// outputs are RECORDED and every item decided with a reason. A missing model
// records a loud skip and the gate stays closed; it never passes by absence.
// ---------------------------------------------------------------------------
const STEP_LABEL = { ambition: 'ambition proposal', compare: 'compare gap' };

// A re-run APPENDS. The record a human has decided on is never replaced: new proposals go after the
// existing items, repeats are ignored, and a skipped or failed re-run leaves a recorded record as it was.
const sameText = (a, b) => String(a).trim().toLowerCase() === String(b).trim().toLowerCase();
const hasItems = (rec) => rec?.status === 'recorded' && rec.items.length > 0;

export async function runAmbition(state, model, budget) {
  const prev = state.ambition;
  if (!model) {
    if (hasItems(prev)) return { ...state, log: [...state.log, { ev: 'ambition-skipped', note: NO_MODEL_MESSAGE, kept: prev.items.length }] };
    return { ...state, ambition: { status: 'skipped', note: NO_MODEL_MESSAGE, items: [] }, log: [...state.log, { ev: 'ambition-skipped', note: NO_MODEL_MESSAGE }] };
  }
  try {
    const m = await metered(state, model, 'ambition', { idea: state.idea, answers: state.answers }, budget);
    if (m.err) throw m.err;
    const old = hasItems(prev) ? prev.items : [];
    const fresh = (m.result.proposals || []).map(String).filter((t, i, all) => !old.some((o) => sameText(o.text, t)) && all.findIndex((x) => sameText(x, t)) === i)
      .map((text) => ({ text, decision: null, why: null, by: 'model' }));
    const rec = hasItems(prev) ? { ...prev, items: [...old, ...fresh] } : { status: 'recorded', source: 'model', items: fresh };
    return { ...m.state, ambition: rec, log: [...state.log, { ev: 'ambition-recorded', count: fresh.length, kept: old.length }] };
  } catch (e) {
    if (hasItems(prev)) return { ...state, log: [...state.log, { ev: 'ambition-failed', note: e.message, kept: prev.items.length }] };
    return { ...state, ambition: { status: 'failed', note: e.message, items: [] }, log: [...state.log, { ev: 'ambition-failed', note: e.message }] };
  }
}

// Additions APPEND: an existing record (a model pass, with or without decisions) is never
// replaced and a decided item is never touched. Each item records its real author.
export function addAmbition(state, text, by = 'human') {
  assertOpen(state, 'take an ambition item');
  const cur = state.ambition?.status === 'recorded' ? state.ambition : { status: 'recorded', source: 'human', items: [] };
  return { ...state, ambition: { ...cur, items: [...cur.items, { text: String(text), decision: null, why: null, by }] }, log: [...state.log, { ev: 'ambition-added', by }] };
}

export async function runCompare(state, model, budget) {
  const prev = state.compare;
  if (!model) {
    if (hasItems(prev)) return { ...state, log: [...state.log, { ev: 'compare-skipped', note: NO_MODEL_MESSAGE, kept: prev.items.length }] };
    return { ...state, compare: { status: 'skipped', note: NO_MODEL_MESSAGE, products: [], items: [] }, log: [...state.log, { ev: 'compare-skipped', note: NO_MODEL_MESSAGE }] };
  }
  try {
    const m = await metered(state, model, 'compare', { idea: state.idea, answers: state.answers }, budget);
    if (m.err) throw m.err;
    const r = m.result;
    state = m.state;
    const got = (r.products || []).map((p) => ({ name: String(p.name), gaps: (p.gaps || []).map(String) }));
    // Existing products and gaps stay as they are; a re-run adds new gaps, and a new product only while
    // an existing record has fewer than three (the gate wants two or three; a first run is recorded as given
    // so the gate can refuse a wrong count).
    const products = hasItems(prev) ? prev.products.map((p) => ({ ...p, gaps: [...p.gaps] })) : [];
    const items = hasItems(prev) ? [...prev.items] : [];
    for (const g of got) {
      let p = products.find((x) => sameText(x.name, g.name));
      if (!p) { if (hasItems(prev) && products.length >= 3) continue; p = { name: g.name, gaps: [] }; products.push(p); }
      for (const gap of g.gaps) {
        if (items.some((it) => sameText(it.product, p.name) && sameText(it.gap, gap))) continue;
        p.gaps.push(gap);
        items.push({ product: p.name, gap, decision: null, why: null });
      }
    }
    return { ...state, compare: { status: 'recorded', products, items }, log: [...state.log, { ev: 'compare-recorded', products: products.length, kept: hasItems(prev) ? prev.items.length : 0 }] };
  } catch (e) {
    if (hasItems(prev)) return { ...state, log: [...state.log, { ev: 'compare-failed', note: e.message, kept: prev.items.length }] };
    return { ...state, compare: { status: 'failed', note: e.message, products: [], items: [] }, log: [...state.log, { ev: 'compare-failed', note: e.message }] };
  }
}

export function decideItem(state, step, n, decision, why, by = 'human') {
  assertOpen(state, 'decide an item');
  const rec = state[step];
  const item = rec?.items?.[n - 1];
  if (!item) throw new Error(`no such ${STEP_LABEL[step] || step} #${n}`);
  if (!['accepted', 'rejected'].includes(decision)) throw new Error('decision must be accepted or rejected');
  if (!String(why || '').trim()) throw new Error('a decision needs a written reason');
  const items = rec.items.map((it, i) => (i === n - 1 ? { ...it, decision, why: String(why).trim() } : it));
  return { ...state, [step]: { ...rec, items }, log: [...state.log, { ev: 'decide', step, n, decision, by }] };
}

function stepBlockers(state) {
  const out = [];
  const a = state.ambition;
  if (!a) out.push('ambition pass not run');
  else if (a.status === 'skipped') out.push(`ambition pass ${a.note}`);
  else if (a.status === 'failed') out.push(`ambition pass failed: ${a.note}`);
  else {
    if (a.items.length < 5) out.push(`ambition pass needs 5 proposals, has ${a.items.length}`);
    a.items.forEach((it, i) => { if (!it.decision) out.push(`ambition proposal #${i + 1} undecided`); });
  }
  const c = state.compare;
  if (!c) out.push('compare-to-best not run');
  else if (c.status === 'skipped') out.push(`compare-to-best ${c.note}`);
  else if (c.status === 'failed') out.push(`compare-to-best failed: ${c.note}`);
  else {
    if (c.products.length < 2 || c.products.length > 3) out.push(`compare needs 2 or 3 products, has ${c.products.length}`);
    if (!c.items.length) out.push('compare lists no gaps (what the best do that the plan does not)');
    c.items.forEach((it, i) => { if (!it.decision) out.push(`compare gap #${i + 1} undecided`); });
  }
  return out;
}

// ---------------------------------------------------------------------------
// B5.5 — thin-spec gate
// ---------------------------------------------------------------------------
export const MIN_WORDS = { none: 5, paragraph: 40, full: 250 };
const THIN_TERMS = ['basic', 'v1', 'later', 'mvp', 'todo'];
const wordCount = (t) => String(t).split(/\s+/).filter(Boolean).length;

export function bodyWords(state) {
  return Object.values(state.answers).reduce((n, t) => n + wordCount(t), 0);
}

// An allowance covers ONE answer (key `term@qid`) and only while that answer's text is unchanged. A note without
// --answer writes one allowance per answer that carries the word NOW (FR-749); an answer that gains the word later
// has no allowance and still blocks.
const SLICE_IDS = ['v1slice', 'fullScope'];
// An answer that defines the slice: the slice answers themselves, or one the engine recorded as covering them.
function definesSlice(state, qid) {
  if (SLICE_IDS.includes(qid)) return true;
  const mine = [].concat(state.meta?.[qid]?.coveredBy || []);
  if (mine.some((id) => SLICE_IDS.includes(id))) return true;
  return SLICE_IDS.some((id) => [].concat(state.meta?.[id]?.coveredBy || []).includes(qid));
}
// "todo" as a noun for a queue or list is a feature, not unfinished work.
function todoIsThin(text) {
  const t = String(text);
  if (/\bTODO\b/.test(t)) return true;
  for (const m of t.matchAll(/\btodo\b/gi)) {
    const after = t.slice(m.index + 4);
    const before = t.slice(0, m.index);
    if (/^\s*:/.test(after) || /\b(?:left|leave|leaving|as)\s+$/i.test(before)) return true;
    const noun = /\b(?:a|an|the|each|every|per|its|their|owner'?s?|agent'?s?)\s+$/i.test(before)
      || /^\s+(?:queue|list|item|items|board|for|entry|entries)\b/i.test(after);
    if (!noun) return true;
  }
  return false;
}
function thinHits(state) {
  const found = {};
  for (const [qid, text] of Object.entries(state.answers)) {
    if (qid === 'v1slice') continue; // v1 is allowed to be named here: it is the explicit slice
    for (const term of THIN_TERMS) {
      if (!new RegExp(`\\b${term}\\b`, 'i').test(String(text))) continue;
      if ((term === 'v1' || term === 'v2') && definesSlice(state, qid)) continue;
      if (term === 'todo' && !todoIsThin(text)) continue;
      (found[term] ||= []).push(qid);
    }
  }
  return found;
}
const covered = (state, term, qid) => state.thinAllow[`${term}@${qid}`]?.text === state.answers[qid];

export function thinFindings(state) {
  return Object.entries(thinHits(state))
    .map(([term, qids]) => ({ term, where: qids.filter((q) => !covered(state, term, q)) }))
    .filter((f) => f.where.length);
}

const TICKET = /^(?:[A-Z][A-Z0-9]*-\d+|#\d+|https?:\/\/\S+)$/;

export function allowThin(state, term, reason, ticket, qid = null, by = 'human') {
  assertOpen(state, 'allow a thin word');
  const t = String(term).toLowerCase();
  if (!THIN_TERMS.includes(t)) throw new Error(`not a thin-spec word: ${term}`);
  if (!String(reason || '').trim()) throw new Error('allowing a thin word needs a written reason');
  if (!String(ticket || '').trim()) throw new Error('allowing a thin word needs a follow-up ticket');
  if (!TICKET.test(String(ticket).trim())) throw new Error(`"${ticket}" is not a ticket id: use something like VAL-123, #123 or a URL`);
  const open = (thinHits(state)[t] || []).filter((q) => !covered(state, t, q));
  const base = { term: t, reason: String(reason).trim(), ticket: String(ticket).trim() };
  let targets;
  if (qid) {
    if (!open.includes(qid)) throw new Error(`no uncovered answer carries "${t}" in ${qid}`);
    targets = [qid];
  } else {
    if (!open.length) throw new Error(`no uncovered answer carries "${t}"`);
    targets = open;
  }
  const thinAllow = { ...state.thinAllow };
  for (const q of targets) thinAllow[`${t}@${q}`] = { ...base, qid: q, text: state.answers[q] };
  return { ...state, thinAllow, log: [...state.log, { ev: 'allow-thin', term: t, qid: targets[0], qids: targets, ticket, by }] };
}

// ---------------------------------------------------------------------------
// Approval blockers (grown per gate below)
// ---------------------------------------------------------------------------
export function approvalBlockers(state) {
  const blockers = [];
  for (const q of v2Questions(state)) {
    if (q.group === 'shape') continue; // named per box below
    if (q.required && !isAnswered(state, q.id) && !state.contextAnswers.includes(q.id)) blockers.push(`unanswered: ${q.id}`);
  }
  blockers.push(...shapeBlockers(state));
  const floor = estimateFloor(state);
  if (TIERS.indexOf(effectiveTier(state)) < TIERS.indexOf(floor.tier)) {
    if (!state.tierReason) blockers.push(`tier ${effectiveTier(state)} is below the floor (${floor.tier}: ${floor.reasons.join(', ')}): a written reason is required`);
    else if (TIERS.indexOf(state.tierReasonFloor ?? 'none') < TIERS.indexOf(floor.tier)) {
      blockers.push(`tier ${effectiveTier(state)} is below the floor (${floor.tier}: ${floor.reasons.join(', ')}): the reason was written against floor ${state.tierReasonFloor ?? 'none'}; write a new one`);
    }
  }
  for (const q of v2Questions(state)) {
    const m = state.meta[q.id];
    // FR-743: in lead mode the lead agent answers person-owned questions by design (FR-731); the named person who
    // presses Done ratifies them (approve() records it), so they are not blockers there.
    if (m?.by === 'agent' && q.owner === 'human' && state.answerMode !== 'agent' && state.answerMode !== 'lead') blockers.push(`${q.id} is a human-owned question answered by an agent: a human must answer it`);
  }
  if ('f-stakes' in state.answers && !stakesOf(state)) blockers.push('the stakes answer is unclear: say internal, customer-facing, or money/health/personal data');
  blockers.push(...cutBlockers(state));
  blockers.push(...stepBlockers(state));
  if (state.stack?.blocker) blockers.push(`stack challenge: ${state.stack.blocker.message}`);
  for (const f of thinFindings(state)) blockers.push(`thin word "${f.term}" in ${f.where.join(', ')} needs a written reason and a follow-up ticket`);
  const tier = effectiveTier(state);
  if (bodyWords(state) < MIN_WORDS[tier]) blockers.push(`spec body is ${bodyWords(state)} words; tier ${tier} needs at least ${MIN_WORDS[tier]}`);
  const nc = countNeedsClarification(state);
  if (nc) blockers.push(`${nc} [NEEDS CLARIFICATION] marker(s) remain`);
  return blockers;
}

// B8 + FR-103/FR-107: approval is a named human's act, allowed only when no
// blocker remains. A refused approval changes nothing.
export function approve(state, by, { date = new Date().toISOString().slice(0, 10) } = {}) {
  if (isClosed(state)) return { approved: false, blockers: [new LockedError(state, 'be approved again').message], state };
  const blockers = approvalBlockers(state);
  const who = String(by || '').trim();
  if (!who) blockers.unshift('approval needs the name of the human approving it');
  else if (/^(agent|ai|claude|model|bot)$/i.test(who) && state.answerMode !== 'agent') blockers.unshift(`the agent may not approve unless answer_mode is agent (it is ${state.answerMode}): a named human approves`);
  if (blockers.length) return { approved: false, blockers, state };
  const ratified = state.answerMode === 'lead' ? v2Questions(state).filter((q) => q.owner === 'human' && state.meta[q.id]?.by === 'agent').map((q) => q.id) : [];
  const next = { ...state, approved: true, approvedBy: who, approvedOn: date, ...(ratified.length ? { ratifiedBy: who, ratified } : {}), log: [...state.log, { ev: 'approved', by: who, date, ...(ratified.length ? { ratified: ratified.length } : {}) }] };
  const gate = checkApproval(next);
  if (!gate.approved) return { approved: false, blockers: [gate.reason], state };
  return { approved: true, blockers: [], state: next };
}

export { renderSpec };
