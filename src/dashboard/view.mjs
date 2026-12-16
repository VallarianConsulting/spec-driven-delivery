// Spec 006 stage 3 — everything the page shows, derived from the plain files.
import { readFileSync, existsSync } from 'node:fs';
import { join, basename } from 'node:path';
import {
  v2Questions, nextItem, estimateFloor, effectiveTier, MIN_WORDS, bodyWords, approvalBlockers,
} from '../discover/v2.mjs';

const readJson = (f) => { try { return JSON.parse(readFileSync(f, 'utf8')); } catch { return null; } };

// The question the page shows. `skipped` ids go to the back of the line.
export function pickQuestion(state) {
  const skipped = state.skipped || [];
  const qs = v2Questions(state).filter((q) => q.required && !(q.id in state.answers) && !state.contextAnswers.includes(q.id));
  const q = qs.find((x) => !skipped.includes(x.id)) || qs[0] || null;
  if (!q) return null;
  const all = v2Questions(state).filter((x) => x.required);
  return {
    id: q.id, prompt: q.prompt, group: q.group || 'core', owner: q.owner || 'human',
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
      answered: answeredIds.length, total: qs.length,
      stackRounds: stack?.challenge?.rounds?.length || 0,
      usd: u.usd || 0, maxUsd: config.max_cost_usd ?? 2.0, calls: u.calls || 0, maxCalls: config.max_model_calls ?? 60,
      human: human || null,
    },
    question: pickQuestion(state),
    done: item.kind === 'done',
    blockers: item.kind === 'done' ? approvalBlockers(state) : [],
    answerLog,
    chat: (state.chat || []).slice(-30).map(({ from, who, text, at }) => ({ from, who: who || null, text, at })),
    open: qs.filter((q) => !(q.id in state.answers)).map((q) => q.id),
    arch,
    stack: { rows },
    spec: { ...parseSpec(spec), words: bodyWords(state), minWords: MIN_WORDS[tier] },
    ...ephemeral,
  };
}
