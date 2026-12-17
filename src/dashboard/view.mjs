// Spec 006 stage 3 — everything the page shows, derived from the plain files.
import { readFileSync, existsSync } from 'node:fs';
import { join, basename } from 'node:path';
import { REVIEW_KINDS } from '../discover/reviews.mjs';
import { stakesOf, STAKES, STAKES_LABEL } from '../discover/stakes.mjs';
import { SHAPES, ALL_KINDS, boxKind, openCount } from '../discover/shapes.mjs';
import {
  v2Questions, nextItem, estimateFloor, effectiveTier, MIN_WORDS, bodyWords, approvalBlockers, DEFAULT_BUDGET,
} from '../discover/v2.mjs';

const readJson = (f) => { try { return JSON.parse(readFileSync(f, 'utf8')); } catch { return null; } };

// The question the page shows. `skipped` ids go to the back of the line.
export function pickQuestion(state) {
  const skipped = state.skipped || [];
  // One ordering for every surface: the engine's (chat questions, then the AI question, then the checklist).
  const item = nextItem(state);
  const q = item.kind === 'question' ? item.q : null;
  if (!q) return null;
  const all = v2Questions(state).filter((x) => x.required);
  return {
    id: q.id, prompt: q.prompt, group: q.group || 'core', owner: q.owner || 'human', box: q.box || null,
    options: q.options.map((o) => ({ key: o.key, text: o.text })),
    recommended: q.recommended, reason: String(q.reason || '').replace(/^because\s+/i, ''),
    index: all.filter((x) => x.id in state.answers).length + 1, total: all.length,
    skipped: skipped.includes(q.id), generic: !!q.generic,
  };
}

const WAIT = /^_\((?:not answered|not named|none derived)/;

// spec.md -> title plus sections; a section whose body is only a placeholder is "waiting on you".
export function parseSpec(md) {
  const text = String(md).replace(/^---\n[\s\S]*?\n---\n/, '');
  const lines = text.split('\n');
  let title = '';
  const sections = [];
  let cur = null;
  const intro = [];
  for (const l of lines) {
    const h1 = /^# (.+)$/.exec(l);
    const h2 = /^## (.+)$/.exec(l);
    if (h1 && !title) { title = h1[1]; continue; }
    if (h2) { cur = { heading: h2[1], lines: [] }; sections.push(cur); continue; }
    (cur ? cur.lines : intro).push(l);
  }
  const clean = (ls) => ls.join('\n').trim();
  return {
    title,
    intro: clean(intro),
    sections: sections.map((s) => {
      const body = clean(s.lines);
      return { heading: s.heading, body, waiting: !body || WAIT.test(body) || (body.startsWith('- _(none derived') && body.split('\n').length === 1) };
    }),
  };
}

// B1/B2: each box carries its kind (label and shape) and how many checklist questions are still open.
export function withShapes(arch, state) {
  if (!arch || !Array.isArray(arch.components)) return arch;
  return { ...arch, components: arch.components.map((c) => {
    const known = !!state.shapes?.boxes?.[c.id];
    const kind = known ? boxKind(state, c.id) : (SHAPES[c.kind] ? c.kind : null);
    return { ...c, kind, kindLabel: kind ? SHAPES[kind].label : null, shape: kind ? SHAPES[kind].shape : null, open: known ? openCount(state, c.id) : 0 };
  }) };
}

export function buildView({ root, dir, state, config, human, arch, rows, ephemeral = {} }) {
  const qs = v2Questions(state).filter((q) => q.required);
  const answeredIds = qs.filter((q) => q.id in state.answers).map((q) => q.id);
  const floor = estimateFloor(state);
  const tier = effectiveTier(state);
  const spec = existsSync(join(dir, 'spec.md')) ? readFileSync(join(dir, 'spec.md'), 'utf8') : '';
  const stack = readJson(join(dir, 'stack.json'));
  const u = state.usage || { calls: 0, usd: 0 };
  const item = nextItem(state);
  const answerLog = Object.entries(state.answers).map(([qid, text]) => {
    const m = state.meta[qid] || { by: 'human' };
    const q = qs.find((x) => x.id === qid) || v2Questions(state).find((x) => x.id === qid);
    const keys = (m.keys || []).join('+');
    return { by: m.by === 'agent' ? 'agent' : 'human', qid, choice: keys || String(text).slice(0, 40), because: m.by === 'agent' ? (m.rationale || (m.evidence || []).join(', ')) : '' };
  });
  return {
    name: basename(dir),
    header: {
      status: state.approved ? 'approved' : 'draft', approvedBy: state.approvedBy || null,
      tier, floor: floor.tier, floorWhy: floor.reasons.join('; '),
      mode: state.answerMode,
      stakes: stakesOf(state), stakesLabel: stakesOf(state) ? STAKES_LABEL[stakesOf(state)] : null, stakesChoices: STAKES.map((k) => ({ key: k, label: STAKES_LABEL[k] })),
      answered: answeredIds.length, total: qs.length,
      stackRounds: stack?.challenge?.rounds?.length || 0,
      usd: u.usd || 0, maxUsd: config.max_cost_usd ?? DEFAULT_BUDGET.maxCostUsd, calls: u.calls || 0, maxCalls: config.max_model_calls ?? DEFAULT_BUDGET.maxCalls,
      human: human || null,
    },
    question: pickQuestion(state),
    done: item.kind === 'done',
    blockers: item.kind === 'done' ? approvalBlockers(state) : [],
    answerLog,
    reviews: {
      suggested: (state.reviews?.suggested || []).map((x) => ({ kind: x.kind, label: REVIEW_KINDS[x.kind]?.label || x.kind, reason: x.reason })),
      run: (state.reviews?.run || []).map((x) => ({ kind: x.kind, label: REVIEW_KINDS[x.kind]?.label || x.kind, questions: x.questions.length })),
      menu: Object.entries(REVIEW_KINDS).map(([kind, v]) => ({ kind, label: v.label })),
    },
    approved: !!state.approved,
    cuts: (state.proportionality?.cuts || []).map(({ id, what, why, decision }) => ({ id, what, why, decision: decision || null })),
    chat: (state.chat || []).slice(-30).map(({ from, who, text, at }) => ({ from, who: who || null, text, at })),
    open: qs.filter((q) => !(q.id in state.answers)).map((q) => q.id),
    arch: withShapes(arch, state),
    kinds: ALL_KINDS.map((k) => ({ kind: k, label: SHAPES[k].label, shape: SHAPES[k].shape })),
    stack: { rows },
    spec: { ...parseSpec(spec), words: bodyWords(state), minWords: MIN_WORDS[tier] },
    ...ephemeral,
  };
}
