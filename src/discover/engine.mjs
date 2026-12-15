// Discovery agent engine — the testable core of the `discover` skill.
//
// Implements the idea -> ticket scoping protocol (the model lives in the
// constitution at .specify/memory/constitution.md and the skill at
// .claude/skills/discover/SKILL.md):
//
//   classify the type -> scope it one question at a time -> flag contradictions
//   -> never guess -> produce a maximal-information spec -> refuse handoff
//   without a human APPROVED marker.
//
// Key invariants carried over from the protocol:
//   - behavior-verbs, not implementation-nouns ("When <trigger>, the system
//     <does Y> and <who> gets <Z>");
//   - full scope at final form, never a silent v1/MVP;
//   - anything not answered with confidence becomes an open question, never a
//     guess;
//   - contradictory answers are surfaced, not silently resolved.
//
// This module is pure (no I/O) so a scripted interview fixture can exercise it
// in tests and the CLI / Claude Code skill can drive it interactively.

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

export function createInterview({ type = 'build', idea = null, repoContext = null } = {}) {
  return {
    type,
    idea,
    repoContext,
    answers: {},
    askedOrder: [],
    skipped: [],
    pendingFollowUps: [],
    contradictions: [],
    approved: false,
  };
}

// One question at a time: a pending follow-up first, then the next unanswered
// core question. Returns null when the interview is complete.
export function askNext(state) {
  for (const f of state.pendingFollowUps) {
    if (!(f.id in state.answers)) return f;
  }
  for (const q of QUESTION_BANK) {
    if (!(q.id in state.answers) && !state.skipped.includes(q.id)) return q;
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
  return QUESTION_BANK
    .filter((q) => !(q.id in state.answers) && !state.skipped.includes(q.id))
    .map((q) => q.prompt);
}

function field(state, id) {
  const v = state.answers[id];
  return v && String(v).trim() ? String(v).trim() : '_(not answered yet)_';
}

// The spec, in the Build form, behavior-framed, every field present.
export function renderSpec(state) {
  const L = [];
  L.push(`# ${state.idea || 'Feature specification'}`);
  L.push('');
  L.push(`Status: ${state.approved ? 'APPROVED' : 'DRAFT — handoff refused until a human writes the APPROVED marker.'}`);
  L.push(`Type: ${state.type}`);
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

// The human approval gate: handoff is refused without an APPROVED marker.
export function checkApproval(state) {
  if (state.approved) {
    return { approved: true, reason: 'Human APPROVED marker present — handoff allowed.' };
  }
  return { approved: false, reason: 'Spec is not APPROVED. A human must write the APPROVED marker before this hands off.' };
}

// Process a scripted interview fixture end to end: build the spec, surface
// open decisions and contradictions, and report the approval gate.
export function runFixture(fixture) {
  const state = createInterview({ type: fixture.type, idea: fixture.idea, repoContext: fixture.repoContext });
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