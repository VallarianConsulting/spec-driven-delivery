// Discovery v2 (spec 006), stage 1 — the question engine upgrades. This module
// EXTENDS src/discover/engine.mjs (spec 002): it reuses createInterview, answer
// (follow-up rules, contradictions), questionSet (core bank + packs),
// deriveRequirements, countNeedsClarification and renderSpec, and layers on the
// v2 behaviour: B1 format, B2 forced questions, B3 answer modes, B4 live spec
// and floor, B5 five expansion steps, B8 approval. Pure: no I/O (store.mjs and
// the CLI do the I/O; model.mjs is the only door to a language model).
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
import { parseAnswer } from './answer-format.mjs';
import { NO_MODEL_MESSAGE } from './model.mjs';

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
function genericOptions(q, idea) {
  const broad = q.id === 'fullScope';
  return {
    options: [
      opt('A', `Take it from the idea as written: "${idea}"`),
      opt('B', 'Narrower than the idea: only the part the idea names explicitly'),
      opt('C', 'Broader than the idea: include the adjacent needs the idea implies'),
    ],
    recommended: broad ? 'C' : 'A',
    reason: broad ? 'the final form should be the ambitious one; the slice that ships first is chosen separately' : 'staying with the idea as written is the least surprising starting point',
  };
}

export function decorate(q, state) {
  if (q.options) return q;
  const base = { ...q, ...genericOptions(q, state.idea || 'this idea') };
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
export function startSpec({ idea, answerMode = 'human', packText = null, paths = null, repoContext = null, contextText = null } = {}) {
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
    req('fullScope'), { ...V1SLICE },
    req('goal'), req('behavior'), req('who'),
    ...forced, ...packQs, ...optionalCore.map((q) => ({ ...q, required: false })),
  ];
  const followUps = state.pendingFollowUps.map((f) => ({ ...f, group: 'followup', required: true, owner: 'human' }));
  return [...ordered.map((q) => decorate(q, state)), ...followUps.map((q) => decorate(q, state)), ...probeQuestions(state)];
}

export function findQuestion(state, qid) {
  return v2Questions(state).find((q) => q.id === qid) || null;
}

const isAnswered = (state, id) => id in state.answers;

// Which side answers a question, by answer_mode (B3).
export function routeFor(state, q) {
  if ((state.agentDeclined || []).includes(q.id)) return 'human';
  if (state.answerMode === 'agent') return 'agent';
  if (state.answerMode === 'evidence' && q.owner === 'evidence') return 'agent';
  return 'human';
}

export function nextItem(state) {
  const qs = v2Questions(state);
  const q = qs.find((x) => !isAnswered(state, x.id) && !state.contextAnswers.includes(x.id) && (x.required || x.group === 'core'));
  if (q) return { kind: 'question', q, route: routeFor(state, q) };
  return { kind: 'done' };
}

// ---------------------------------------------------------------------------
// Answering
// ---------------------------------------------------------------------------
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

export class NoEvidenceError extends Error {
  constructor(qid) {
    super(`agent answer to ${qid} refused: it cites no evidence (an agent answer must say why)`);
    this.code = 'NO_EVIDENCE';
  }
}

export function applyAnswer(state, qid, input, { by = 'human', evidence = [] } = {}) {
  const q = findQuestion(state, qid);
  if (!q) throw new Error(`unknown question: ${qid}`);
  if (by === 'agent' && !(Array.isArray(evidence) && evidence.some((e) => String(e).trim()))) throw new NoEvidenceError(qid);
  const parsed = parseAnswer(q, input);
  if (q.group === 'probe' && parsed.kind === 'custom' && parsed.text.split(/\s+/).filter(Boolean).length < 4) {
    throw new Error(`probe answer must be substantive (a reason, not just "${parsed.text}"): say why in at least a sentence`);
  }
  let cur = state;
  const prevText = state.answers[qid];
  const prevMeta = state.meta[qid];
  const changed = prevText !== undefined && prevText !== parsed.text;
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
  if (changed || prevText === undefined) next = { ...next, approved: false };
  const overruled = prevMeta?.by === 'agent' && by === 'human' && changed;
  next = {
    ...next,
    meta: { ...next.meta, [qid]: { by, evidence, kind: parsed.kind, keys: parsed.keys, ...(overruled ? { overruled: true } : {}) } },
    log: [...next.log, { ev: 'answer', qid, by }],
  };
  // B4: an answer that opens new ground spawns a follow-up question.
  for (const k of parsed.keys) {
    const o = q.options.find((x) => x.key === k);
    if (o && o.opens && !next.pendingFollowUps.some((f) => f.id === o.opens.id)) {
      next = { ...next, pendingFollowUps: [...next.pendingFollowUps, { id: o.opens.id, prompt: o.opens.prompt }], followUpMeta: { ...next.followUpMeta, [o.opens.id]: qid } };
    }
  }
  return next;
}

// B3: drive agent-routed questions through the model until a human question is
// next. An answer with no evidence is rejected and logged, never stored.
export async function autoAnswer(state, model) {
  const events = [];
  let cur = state;
  for (let guard = 0; guard < 500; guard++) {
    const item = nextItem(cur);
    if (item.kind !== 'question' || item.route !== 'agent') break;
    const q = item.q;
    const decline = (type, why) => {
      events.push({ type, qid: q.id, message: why });
      cur = { ...cur, agentDeclined: [...(cur.agentDeclined || []), q.id], log: [...cur.log, { ev: type, qid: q.id, why }] };
    };
    if (!model) { decline('skipped', NO_MODEL_MESSAGE); continue; }
    let r;
    try {
      r = await model.run('evidence-answer', { idea: cur.idea, question: { id: q.id, prompt: q.prompt, options: q.options, recommended: q.recommended }, answered: cur.answers });
    } catch (e) { decline('agent-declined', `model error: ${e.message}`); continue; }
    if (!r || !r.answerable) { decline('agent-declined', 'could not prove an answer from evidence'); continue; }
    const ev = (r.evidence || []).filter((e) => String(e).trim());
    if (!ev.length) { decline('agent-rejected', 'answer cited no evidence'); continue; }
    cur = applyAnswer(cur, q.id, r.choice || r.text, { by: 'agent', evidence: ev });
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
      ? `answered by agent, because: ${m.evidence.join('; ')}`
      : `answered by human${m.overruled ? ' (overruled the agent)' : ''}`;
    L.push(`- **${q.id}**: ${state.answers[q.id]}`, `  - _${who}_`);
  }
  if (state.reopened.length) {
    L.push('', '## Reopened by an overrule');
    for (const r of state.reopened) L.push(`- ${r.qid} (because ${r.because} changed)`);
  }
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
  const thin = Object.entries(state.thinAllow);
  if (thin.length) L.push('', '## Thin-word allowances', ...thin.map(([t, v]) => `- "${t}": ${v.reason} (follow-up ${v.ticket})`));
  const open = qs.filter((q) => q.required && !(q.id in state.answers) && !state.contextAnswers.includes(q.id));
  L.push('', '## Open questions', open.length ? open.map((q) => `- ${q.id}: ${q.prompt}`).join('\n') : '- None: every required question is answered.');
  return L.join('\n') + (tail ? '\n' + tail : '');
}

// ---------------------------------------------------------------------------
// B4 — the size floor. Tiers: none (one-line fix), paragraph, full (pages).
// The estimate only sets a FLOOR; going up is free, going below needs a reason.
// ---------------------------------------------------------------------------
export const TIERS = ['none', 'paragraph', 'full'];
const MONEY_IDEA = /\b(pay|payment|payments|paying|billing|price|prices|pricing|charge|charges|invoice|refund|refunds|checkout|stripe|subscription|spend)\b/i;
const IRREVERSIBLE = /irreversib|cannot be undone|can't be undone|no undo|permanent/i;

export function estimateFloor(state) {
  const reasons = [];
  let score = 0;
  const add = (n, why) => { score += n; reasons.push(`${why} (+${n})`); };
  const a = (id) => state.answers[id];
  const keys = (id) => state.meta[id]?.keys || [];
  const custom = (id) => a(id) !== undefined && keys(id).length === 0;

  if (MONEY_IDEA.test(state.idea || '')) add(3, 'the idea touches money');
  else if (keys('f-money').includes('C') || (custom('f-money') && !/^no\b/i.test(a('f-money')))) add(3, 'it moves money');
  else if (keys('f-money').includes('B')) add(1, 'it displays money');

  if (keys('f-data').includes('C') || (custom('f-data') && !/^no\b/i.test(a('f-data')))) add(2, 'secret or regulated data');
  else if (keys('f-data').includes('B')) add(1, 'personal data');

  if (keys('f-eyes').includes('C')) add(2, 'customer-visible');
  else if (keys('f-eyes').includes('B') || (custom('f-eyes') && !/^nobody|^no\b/i.test(a('f-eyes')))) add(1, 'user-visible');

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

export function setTier(state, tier, reason = null) {
  if (!TIERS.includes(tier)) throw new Error(`unknown tier "${tier}": use ${TIERS.join(', ')}`);
  return { ...state, tier, tierReason: reason && String(reason).trim() ? String(reason).trim() : null, log: [...state.log, { ev: 'tier', tier, reason: reason || '' }] };
}

// ---------------------------------------------------------------------------
// B5.2 / B5.4 — ambition pass and compare-to-best: model-backed steps whose
// outputs are RECORDED and every item decided with a reason. A missing model
// records a loud skip and the gate stays closed; it never passes by absence.
// ---------------------------------------------------------------------------
const STEP_LABEL = { ambition: 'ambition proposal', compare: 'compare gap' };

export async function runAmbition(state, model) {
  if (!model) {
    return { ...state, ambition: { status: 'skipped', note: NO_MODEL_MESSAGE, items: [] }, log: [...state.log, { ev: 'ambition-skipped', note: NO_MODEL_MESSAGE }] };
  }
  try {
    const r = await model.run('ambition', { idea: state.idea, answers: state.answers });
    const items = (r.proposals || []).map((text) => ({ text: String(text), decision: null, why: null }));
    return { ...state, ambition: { status: 'recorded', source: 'model', items }, log: [...state.log, { ev: 'ambition-recorded', count: items.length }] };
  } catch (e) {
    return { ...state, ambition: { status: 'failed', note: e.message, items: [] }, log: [...state.log, { ev: 'ambition-failed', note: e.message }] };
  }
}

export function addAmbition(state, text) {
  const cur = state.ambition?.source === 'human' ? state.ambition : { status: 'recorded', source: 'human', items: [] };
  return { ...state, ambition: { ...cur, items: [...cur.items, { text: String(text), decision: null, why: null }] }, log: [...state.log, { ev: 'ambition-added', by: 'human' }] };
}

export async function runCompare(state, model) {
  if (!model) {
    return { ...state, compare: { status: 'skipped', note: NO_MODEL_MESSAGE, products: [], items: [] }, log: [...state.log, { ev: 'compare-skipped', note: NO_MODEL_MESSAGE }] };
  }
  try {
    const r = await model.run('compare', { idea: state.idea, answers: state.answers });
    const products = (r.products || []).map((p) => ({ name: String(p.name), gaps: (p.gaps || []).map(String) }));
    const items = products.flatMap((p) => p.gaps.map((gap) => ({ product: p.name, gap, decision: null, why: null })));
    return { ...state, compare: { status: 'recorded', products, items }, log: [...state.log, { ev: 'compare-recorded', products: products.length }] };
  } catch (e) {
    return { ...state, compare: { status: 'failed', note: e.message, products: [], items: [] }, log: [...state.log, { ev: 'compare-failed', note: e.message }] };
  }
}

export function decideItem(state, step, n, decision, why) {
  const rec = state[step];
  const item = rec?.items?.[n - 1];
  if (!item) throw new Error(`no such ${STEP_LABEL[step] || step} #${n}`);
  if (!['accepted', 'rejected'].includes(decision)) throw new Error('decision must be accepted or rejected');
  if (!String(why || '').trim()) throw new Error('a decision needs a written reason');
  const items = rec.items.map((it, i) => (i === n - 1 ? { ...it, decision, why: String(why).trim() } : it));
  return { ...state, [step]: { ...rec, items }, log: [...state.log, { ev: 'decide', step, n, decision }] };
}

function stepBlockers(state) {
  const out = [];
  const a = state.ambition;
  if (!a) out.push('ambition pass not run');
  else if (a.status === 'skipped') out.push(`ambition pass ${a.note}`);
  else if (a.status === 'failed') out.push(`ambition pass failed: ${a.note}`);
  else {
    if (a.items.length !== 5) out.push(`ambition pass needs 5 proposals, has ${a.items.length}`);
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

export function thinFindings(state) {
  const found = {};
  for (const [qid, text] of Object.entries(state.answers)) {
    if (qid === 'v1slice') continue; // v1 is allowed to be named here: it is the explicit slice
    for (const term of THIN_TERMS) {
      if (new RegExp(`\\b${term}\\b`, 'i').test(String(text))) (found[term] ||= []).push(qid);
    }
  }
  return Object.entries(found)
    .filter(([term]) => !state.thinAllow[term])
    .map(([term, where]) => ({ term, where }));
}

export function allowThin(state, term, reason, ticket) {
  const t = String(term).toLowerCase();
  if (!THIN_TERMS.includes(t)) throw new Error(`not a thin-spec word: ${term}`);
  if (!String(reason || '').trim()) throw new Error('allowing a thin word needs a written reason');
  if (!String(ticket || '').trim()) throw new Error('allowing a thin word needs a follow-up ticket');
  return { ...state, thinAllow: { ...state.thinAllow, [t]: { reason: String(reason).trim(), ticket: String(ticket).trim() } }, log: [...state.log, { ev: 'allow-thin', term: t, ticket }] };
}

// ---------------------------------------------------------------------------
// Approval blockers (grown per gate below)
// ---------------------------------------------------------------------------
export function approvalBlockers(state) {
  const blockers = [];
  for (const q of v2Questions(state)) {
    if (q.required && !isAnswered(state, q.id) && !state.contextAnswers.includes(q.id)) blockers.push(`unanswered: ${q.id}`);
  }
  const floor = estimateFloor(state);
  if (TIERS.indexOf(effectiveTier(state)) < TIERS.indexOf(floor.tier) && !state.tierReason) {
    blockers.push(`tier ${effectiveTier(state)} is below the floor (${floor.tier}: ${floor.reasons.join(', ')}): a written reason is required`);
  }
  blockers.push(...stepBlockers(state));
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
  const blockers = approvalBlockers(state);
  const who = String(by || '').trim();
  if (!who) blockers.unshift('approval needs the name of the human approving it');
  if (blockers.length) return { approved: false, blockers, state };
  const next = { ...state, approved: true, approvedBy: who, approvedOn: date, log: [...state.log, { ev: 'approved', by: who, date }] };
  const gate = checkApproval(next);
  if (!gate.approved) return { approved: false, blockers: [gate.reason], state };
  return { approved: true, blockers: [], state: next };
}

export { renderSpec };
