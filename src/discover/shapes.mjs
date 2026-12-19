// Spec 007 B1, B2, B5 — typed boxes, their must-answer checklists and "who runs it".
// Pure functions over the spec state; the checklists themselves are data in shapes.json.
// The graph's boxes are mirrored into state.shapes (by draftArch) so every gate here stays pure.
import { readFileSync } from 'node:fs';
import { assertOpen } from './lock.mjs';
import { isOneOff } from './scope.mjs';
import { suggestionFor } from './level.mjs';

export const SHAPES = JSON.parse(readFileSync(new URL('./shapes.json', import.meta.url), 'utf8')).kinds;
export const KINDS = Object.keys(SHAPES).filter((k) => k !== 'unknown');
export const ALL_KINDS = [...KINDS, 'unknown'];
export const isKind = (k) => KINDS.includes(k);

const opt = (key, text) => ({ key, text });
const qid = (box, kind, item) => `shape:${box}:${kind}:${item}`;
export const kindQid = (box) => `shape:${box}:kind`; // `box` is the box KEY (see keyOf), never a raw graph id
// T-2040: a box has a stable KEY that survives a redraw (the model may rename ids or reorder boxes). Every question id
// is built from the key. A state saved before keys existed has none, and its key is the id it was asked under.
export const keyOf = (state, id) => state.shapes?.boxes?.[id]?.key || id;
export const RUNS_IT = 'shape:runs-it';

const answered = (state, id) => id in state.answers || (state.contextAnswers || []).includes(id);

// The first kind name found in free text ("service: our own code", "outside_service", "file store").
export function kindFromText(text) {
  const t = String(text || '').toLowerCase();
  let best = null;
  for (const k of KINDS) {
    const names = [k, k.replace(/_/g, ' '), SHAPES[k].label];
    for (const n of names) {
      const m = new RegExp(`(^|[^a-z_])${n.replace(/[ _]/g, '[ _]')}($|[^a-z_])`).exec(t);
      if (m && (best === null || m.index < best.at || (m.index === best.at && k.length > best.k.length))) best = { k, at: m.index };
    }
  }
  return best ? best.k : null;
}

// The kind a box really has: a person's choice wins, then the draft's valid kind, then the answer to the kind question.
export function boxKind(state, id) {
  const b = state.shapes?.boxes?.[id];
  if (!b) return 'unknown';
  const key = keyOf(state, id);
  if (isKind(state.kindSet?.[key])) return state.kindSet[key];
  if (isKind(b.kind)) return b.kind;
  return kindFromText(state.answers?.[kindQid(key)]) || 'unknown';
}

// Plain keyword guess so the kind question can lead with the likeliest kind.
function guessKind(label) {
  const l = String(label).toLowerCase();
  if (/(sql|postgres|mysql|database|\bdb\b|supabase|redis|mongo)/.test(l)) return 'database';
  if (/(queue|kafka|rabbit|\bjobs?\b)/.test(l)) return 'queue';
  if (/(stripe|twilio|openai|api|saas|smtp|email provider)/.test(l)) return 'outside_service';
  if (/(agent|bot\b|assistant)/.test(l)) return 'agent';
  if (/(bucket|s3|storage|files?\b|blob)/.test(l)) return 'file_store';
  if (/(cron|schedul|timer)/.test(l)) return 'schedule';
  if (/(browser|playwright|puppeteer)/.test(l)) return 'browser';
  if (/(page|screen|dashboard|\bui\b|app\b|site)/.test(l)) return 'screen';
  return 'service';
}

const AGENT_SOURCE = (state, id) => {
  const sid = qid(keyOf(state, id), 'agent', 'source');
  if (!(sid in state.answers)) return [];
  const keys = state.meta?.[sid]?.keys || [];
  const modes = new Set();
  if (keys.includes('A')) modes.add('build');
  if (keys.includes('B')) modes.add('exists');
  if (keys.includes('C')) modes.add('person');
  if (!keys.length) {
    const t = String(state.answers[sid]).toLowerCase();
    if (/(we build|build it|write it|build)/.test(t)) modes.add('build');
    if (/(exist|already|repo)/.test(t)) modes.add('exists');
    if (/(person|human|by hand)/.test(t)) modes.add('person');
  }
  return [...modes];
};

const itemShown = (state, id, kind, item) => {
  if (item.operate && isOneOff(state)) return false; // T-2080: a one-off task is not asked how to operate it day to day
  const w = item.when;
  if (!w) return true;
  if (w.source && !(kind === 'agent' && AGENT_SOURCE(state, id).includes(w.source))) return false;
  if (w.isNew && !state.shapes.boxes[id]?.new) return false;
  return true;
};

const hasPath = (raw) => /[\w.~-]+\/[\w./~-]*/.test(raw) || /\b[\w-]+\.[a-z]{1,5}\b/i.test(raw);

// Spec 015: how rich a new screen is. The three levels and their stacks are data on the `level` item of the screen checklist.
export const LEVELS = SHAPES.screen.items.find((i) => i.id === 'level').levels;
const REACT_STACK = /\b(react|next\.?js|remix|gatsby|r3f)\b/i;
const NOT_A_SCREEN = /\b(plain|static|vanilla|raw|simple)\s+html\b|\bjust\s+html\b|\bhtml\s+(only|pages?|templates?|and\s+css)\b|\bserver[- ]?(side|rendered)?[- ]?templat|\b(jinja2?|handlebars|mustache|ejs|pug|erb|blade|thymeleaf|twig|liquid|jsp)\b|\bhand[- ]?(written|rolled|coded)\s+(web)?gl\b|\b(raw|direct)\s+webgl\b/i;
const levelRefusal = (item) => `a new screen is built on a React-based stack, never plain HTML, server templates without a component framework or hand-written WebGL: pick ${item.levels.map((l, i) => `${'ABC'[i]}, ${l.label} (${l.stack})`).join('; ')}; or name a React-based stack of your own`;
function levelCheck(item) {
  return (parsed, raw) => {
    if (parsed.kind === 'combo') return levelRefusal(item);
    const said = parsed.kind === 'custom' ? parsed.text : String(raw).replace(/^[\s(]*[A-C][\s).:]*/i, '');
    if (NOT_A_SCREEN.test(said)) return levelRefusal(item);
    if (parsed.kind === 'custom' && !REACT_STACK.test(said)) return levelRefusal(item);
    return null;
  };
}

function itemQuestion(state, id, kind, item) {
  const b = state.shapes.boxes[id];
  const base = {
    id: qid(keyOf(state, id), kind, item.id), group: 'shape', required: true, owner: 'human', box: id, boxKind: kind, item: item.id,
    prompt: `${b.label} (${SHAPES[kind].label}): ${item.ask}`,
    options: item.options.map((o, i) => opt('ABC'[i], o.text)),
    recommended: item.recommended, reason: item.reason,
  };
  if (kind === 'agent' && item.id === 'source') {
    base.check = (parsed, raw) => (parsed.keys.includes('B') && !hasPath(String(raw).replace(/^[\s(]*B[\s).:]*/i, '')) ? 'an agent that already exists needs its path: answer for example "B: agents/triage/"' : null);
  }
  if (kind === 'screen' && item.id === 'level') {
    base.check = levelCheck(item);
    // FR-1401: what the spec model (or, failing that, the rule) suggests is shown as the recommended option.
    const sg = suggestionFor(state, id);
    if (sg) { base.recommended = 'ABC'[item.levels.findIndex((l) => l.id === sg.level)]; base.reason = sg.reason; }
  }
  return base;
}

// Every checklist question the current graph asks, in order: who runs it, then each box's own.
export function shapeQuestions(state) {
  const boxes = state.shapes?.boxes;
  if (!boxes || !Object.keys(boxes).length) return [];
  const out = isOneOff(state) ? [] : [{
    id: RUNS_IT, group: 'shape', required: true, owner: 'human', box: null, item: 'runs-it',
    prompt: 'Who runs this day to day: a person, an agent, or a schedule?',
    options: [opt('A', 'A person runs it by hand, so the graph needs a person box'), opt('B', 'An agent runs it, so the graph needs an agent box'), opt('C', 'A schedule runs it on a timer, so the graph needs a schedule box')],
    recommended: 'C', reason: 'a timer is the simplest thing that runs without anyone remembering',
    check: (parsed) => (runnerKinds(parsed.text, parsed.keys).length ? null : 'say who runs it: a person, an agent, or a schedule'),
  }];
  for (const id of Object.keys(boxes)) {
    const kind = boxKind(state, id);
    if (kind === 'unknown') {
      const g = guessKind(boxes[id].label);
      const rest = ['service', 'outside_service', 'database', 'agent'].filter((k) => k !== g).slice(0, 2);
      out.push({
        id: kindQid(keyOf(state, id)), group: 'shape', required: true, owner: 'human', box: id, boxKind: 'unknown', item: 'kind',
        prompt: `${boxes[id].label}: what kind of box is this? (the draft did not say)`,
        options: [g, ...rest].map((k, i) => opt('ABC'[i], `${k}: ${SHAPES[k].description}`)),
        recommended: 'A', reason: 'the name of the box points to it',
        check: (parsed) => (kindFromText(parsed.text) ? null : `name one kind: ${KINDS.join(', ')}`),
      });
      continue;
    }
    for (const item of SHAPES[kind].items) if (itemShown(state, id, kind, item)) out.push(itemQuestion(state, id, kind, item));
  }
  return out;
}

// Which kinds the "who runs it" answer asks for.
export function runnerKinds(text, keys = []) {
  const out = new Set();
  for (const k of keys) out.add({ A: 'person', B: 'agent', C: 'schedule' }[k]);
  if (!keys.length) { const t = String(text).toLowerCase(); for (const k of ['person', 'agent', 'schedule']) if (new RegExp(`\\b${k}`).test(t)) out.add(k); }
  return [...out].filter(Boolean);
}
export function wantedRunners(state) {
  if (isOneOff(state)) return [];
  if (!(RUNS_IT in state.answers)) return [];
  return runnerKinds(state.answers[RUNS_IT], state.meta?.[RUNS_IT]?.keys || []);
}

export const humanKind = (k) => SHAPES[k]?.label || k;

// Open checklist items by box: [{ box, label, kind, items: [item ids], open }]
export function openByBox(state) {
  const boxes = state.shapes?.boxes || {};
  const qs = shapeQuestions(state);
  const out = [];
  for (const id of Object.keys(boxes)) {
    const open = qs.filter((q) => q.box === id && !answered(state, q.id)).map((q) => q.item);
    out.push({ box: id, label: boxes[id].label, kind: boxKind(state, id), items: open, open: open.length });
  }
  return out;
}
export const openCount = (state, id) => openByBox(state).find((x) => x.box === id)?.open || 0;

// Approval blockers (B2): each names the box and the missing items.
export function shapeBlockers(state) {
  const out = [];
  if (!state.shapes?.boxes || !Object.keys(state.shapes.boxes).length) return out;
  if (isOneOff(state)) { /* T-2080: nobody runs a one-off day to day */ }
  else if (!answered(state, RUNS_IT)) out.push('who runs it is unanswered: say whether a person, an agent or a schedule runs this day to day');
  else {
    const have = new Set(Object.keys(state.shapes.boxes).map((id) => boxKind(state, id)));
    for (const k of wantedRunners(state)) if (!have.has(k)) out.push(`who runs it says a ${k}, but the graph has no ${k} box`);
  }
  for (const b of openByBox(state)) {
    if (b.open) out.push(`box "${b.label}" (${humanKind(b.kind)}) has ${b.open} open checklist item${b.open === 1 ? '' : 's'}: ${b.items.join(', ')}`);
  }
  return out;
}

const dropBoxAnswers = (state, id) => {
  const key = keyOf(state, id);
  const answers = { ...state.answers }; const meta = { ...state.meta };
  for (const k of Object.keys(answers)) if (k.startsWith(`shape:${key}:`) && k !== kindQid(key)) { delete answers[k]; delete meta[k]; }
  return { ...state, answers, meta, askedOrder: (state.askedOrder || []).filter((x) => answers[x] !== undefined || !String(x).startsWith(`shape:${key}:`)) };
};

// A box changed kind: its checklist is asked afresh and approval is withdrawn.
function reopen(state, id, from, to, by) {
  const key = keyOf(state, id);
  const had = Object.keys(state.answers).some((k) => k.startsWith(`shape:${key}:`) && k !== kindQid(key));
  const next = dropBoxAnswers(state, id);
  return { ...next, approved: false, reopened: [...(next.reopened || []), { qid: `shape:${id}`, because: `kind ${from} -> ${to}` }], log: [...next.log, { ev: 'kind-changed', box: id, from, to, by, ...(had ? { reopened: true } : {}) }] };
}

// A person (or a script) sets a box's kind. Changing it re-opens that box's checklist.
export function setKind(state, id, kind, by = 'human') {
  assertOpen(state, 'change what kind of box a part is');
  if (!state.shapes?.boxes?.[id]) throw new Error(`no box "${id}" in the graph`);
  if (!isKind(kind)) throw new Error(`kind must be one of: ${KINDS.join(', ')}`);
  const from = boxKind(state, id);
  const next = { ...state, kindSet: { ...(state.kindSet || {}), [keyOf(state, id)]: kind } };
  return from === kind ? next : reopen(next, id, from, kind, by);
}

const slug = (t) => String(t || '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();

// T-2040: give each drawn box its stable key. A box the model redraws under a new id or in a new place keeps the key
// it was first asked under: matched by its name first (the model reuses ids for other boxes), then by its id (a
// renamed box). A box seen before and dropped keeps its key too, so it finds its answers again if it returns.
function assignKeys(state, components) {
  const known = { ...(state.shapes?.known || {}) }; // key -> { label }
  const idKey = {}; // previous graph id -> key
  for (const [id, b] of Object.entries(state.shapes?.boxes || {})) { idKey[id] = b.key || id; known[b.key || id] = { label: b.label }; }
  const taken = new Set(); const out = {};
  const claim = (c, key) => { taken.add(key); out[c.id] = key; };
  for (const c of components) {
    const hit = Object.keys(known).find((k) => !taken.has(k) && slug(known[k].label) === slug(c.label));
    if (hit) claim(c, hit);
  }
  for (const c of components) {
    if (c.id in out) continue;
    if (idKey[c.id] && !taken.has(idKey[c.id])) claim(c, idKey[c.id]);
  }
  for (const c of components) {
    if (c.id in out) continue;
    let k = c.id; let n = 2;
    while (taken.has(k) || known[k]) k = `${c.id}-${n++}`;
    claim(c, k);
  }
  return { keys: out, known };
}

// Remember every graph-derived question by id with what is needed to take an answer later (T-2040): an answer to a
// question that was shown still lands after its box left the graph. `qs` defaults to the box checklists.
export function rememberQuestions(state, qs = shapeQuestions(state)) {
  const reg = { ...(state.qreg || {}) };
  let changed = false;
  for (const q of qs) {
    if (!q.id || reg[q.id]) continue;
    reg[q.id] = { prompt: q.prompt, group: q.group, owner: q.owner, options: (q.options || []).map(({ key, text }) => ({ key, text })), recommended: q.recommended, reason: q.reason, box: q.box ? keyOf(state, q.box) : null, label: q.box ? state.shapes?.boxes?.[q.box]?.label || null : null };
    changed = true;
  }
  return changed ? { ...state, qreg: reg } : state;
}

// Mirrors the drawn graph's boxes into the state. A box whose kind changed has its checklist re-opened.
export function syncShapes(state, components) {
  const { keys, known } = assignKeys(state, components);
  const old = rememberQuestions(state); // what the old graph asked stays answerable
  const boxes = {};
  for (const c of components) {
    boxes[c.id] = { label: c.label, why: c.why || null, kind: isKind(c.kind) ? c.kind : null, new: (c.isNewBuild ?? c.new) === true, external: c.external === true, key: keys[c.id] };
    known[keys[c.id]] = { label: c.label };
  }
  let cur = { ...old, shapes: { boxes, known } };
  for (const id of Object.keys(boxes)) {
    const oldId = Object.keys(old.shapes?.boxes || {}).find((o) => keyOf(old, o) === keys[id]);
    const before = oldId ? boxKind(old, oldId) : null;
    const after = boxKind(cur, id);
    if (before && before !== after) cur = reopen(cur, id, before, after, 'draft');
  }
  return rememberQuestions(cur);
}

// The runner box the "who runs it" answer asks for, when the graph has none of that kind (B5).
export function runnerBoxes(state, components) {
  const have = new Set(components.map((c) => (isKind(c.kind) ? c.kind : boxKind(state, c.id))));
  return wantedRunners(state).filter((k) => !have.has(k)).map((k) => ({ id: `runner-${k}`, label: `day-to-day ${k}`, kind: k, new: true, external: false, assumed: false, why: 'you said this runs day to day', alternative: null }));
}

const trim = (t, n = 160) => String(t).replace(/\s+/g, ' ').trim().slice(0, n);

// One ticket per answered checklist item that implies work, linked to its box (B2).
export function shapeTickets(state) {
  const out = [];
  for (const q of shapeQuestions(state)) {
    if (!q.item || q.item === 'kind' || q.item === 'runs-it' || !answered(state, q.id)) continue;
    const item = SHAPES[q.boxKind]?.items.find((i) => i.id === q.item);
    if (!item?.work) continue;
    const keys = state.meta?.[q.id]?.keys || [];
    if (keys.length && keys.every((k) => item.options['ABC'.indexOf(k)]?.noWork)) continue;
    const b = state.shapes.boxes[q.box];
    const work = item.work.replace('{box}', b.label);
    const fe = frontEndOf(state, q.box);
    out.push({
      id: `S-${q.box}-${item.id}`, title: trim(`Build ${work}`, 120), component: q.box, box: q.box, dependsOn: [],
      body: [`${b.label} needs ${work}: this ticket builds it.`, '', `Box: ${b.label} (${humanKind(q.boxKind)})`, ...(fe ? [frontEndLine(fe)] : []), `Question: ${item.ask}`, `Answer: ${trim(state.answers[q.id], 300)}`, '', `Done when (prove it, red first): a test shows ${work} behaving as the answer says, and a second check shows what happens when it is missing.`].join('\n'),
    });
  }
  return out;
}

// Spec 015 FR-1403..1405: the front end of one screen box. null for a box that is not a screen or whose level is still open,
// { keep: true } for a screen that already exists, otherwise { id, label, stack } from the answered level (a custom React answer is its own stack).
export function frontEndOf(state, id) {
  if (boxKind(state, id) !== 'screen') return null;
  if (!state.shapes.boxes[id]?.new) return { keep: true };
  const qid = qid_(id);
  if (!(qid in state.answers)) return null;
  const keys = state.meta?.[qid]?.keys || [];
  const l = keys.length === 1 ? LEVELS['ABC'.indexOf(keys[0])] : null;
  if (l) return { id: l.id, label: l.label, stack: l.stack };
  return { id: 'custom', label: 'Custom', stack: trim(state.answers[qid], 200) };
}
const qid_ = (id) => qid(id, 'screen', 'level');
export const frontEndLine = (fe) => (fe.keep ? 'Front end: keep the existing look' : `Front end: ${fe.label} (${fe.stack})`);
// What a replacement for a screen's component must still name: React, and React Three Fiber for an Immersive screen.
export const frontEndNeeds = (fe) => (fe?.id === 'immersive' ? /react[- ]three[- ]fiber|\br3f\b/i : REACT_STACK);

// Every screen of the spec with its front end, for the plan: [{ box, label, keep } | { box, label, level, levelLabel, stack }].
export function frontEnds(state) {
  const out = [];
  for (const [id, b] of Object.entries(state.shapes?.boxes || {})) {
    const fe = frontEndOf(state, id);
    if (!fe) continue;
    out.push(fe.keep ? { box: id, label: b.label, keep: true } : { box: id, label: b.label, level: fe.id, levelLabel: fe.label, stack: fe.stack });
  }
  return out;
}
