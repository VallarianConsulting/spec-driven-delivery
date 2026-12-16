// FR-738..740 (Eric 2026-12-16): one level inside each box of the graph, and machines as roles.
// A contract card per graph piece says what it does, what goes in and out, who calls it, what it keeps and
// its key choices; files and folders stay the builder's call. Which real machine fills a role is a binding,
// recorded separately so the spec itself works on any setup.
import { readArch } from '../dashboard/arch.mjs';
import { metered, BudgetError } from './v2.mjs';
import { NO_MODEL_MESSAGE } from './model.mjs';

const line = (v, n = 300) => (typeof v === 'string' && v.trim() ? v.trim().slice(0, n) : null);
const list = (v) => (Array.isArray(v) ? v.map((x) => line(x, 200)).filter(Boolean).slice(0, 12) : []);

export function validateCard(c) {
  if (!c || typeof c !== 'object') return null;
  const does = line(c.does);
  if (!does) return null;
  return { does, inputs: list(c.inputs), outputs: list(c.outputs), calledBy: list(c.calledBy), keeps: line(c.keeps) || 'nothing', choices: list(c.choices) };
}

// Runs card-draft once over the current graph. Returns { state, note, missing, ok }.
export async function draftCards({ state, dir, model, budget }) {
  if (!model) return { state, ok: false, note: NO_MODEL_MESSAGE, missing: [] };
  const arch = readArch(dir);
  if (!arch || !arch.components.length) return { state, ok: false, note: 'no graph yet: cards are drafted from the graph', missing: [] };
  let m;
  try {
    m = await metered(state, model, 'card-draft', {
      idea: state.idea, answers: state.answers,
      graph: { components: arch.components.map(({ id, label, why }) => ({ id, label, why: why || null })), edges: arch.edges },
      chat: (state.chat || []).slice(-10).map(({ from, text }) => ({ from, text })),
    }, budget);
  } catch (e) {
    if (e instanceof BudgetError) return { state, ok: false, note: `no cards drafted: ${e.message}`, missing: [] };
    throw e;
  }
  if (m.err) return { state: m.state, ok: false, note: `no cards drafted: the model failed (${m.err.message})`, missing: [] };
  const raw = m.result && typeof m.result.cards === 'object' && m.result.cards ? m.result.cards : null;
  if (!raw) return { state: m.state, ok: false, note: 'no cards drafted: the model reply was malformed', missing: [] };
  const byId = {};
  for (const c of arch.components) { const v = validateCard(raw[c.id]); if (v) byId[c.id] = v; }
  if (!Object.keys(byId).length) return { state: m.state, ok: false, note: 'no cards drafted: no usable card in the reply', missing: arch.components.map((c) => c.id) };
  const missing = arch.components.map((c) => c.id).filter((id) => !byId[id]);
  const cards = { byId, archAt: arch.updatedAt || null, at: new Date().toISOString() };
  return { state: { ...m.state, cards, log: [...m.state.log, { ev: 'cards', n: Object.keys(byId).length, missing }] }, ok: true, note: null, missing };
}

// True when the graph was redrawn after the cards were drafted.
export function cardsStale(state, dir) {
  const a = readArch(dir);
  return !!(state.cards && a && a.updatedAt && state.cards.archAt && a.updatedAt > state.cards.archAt);
}

const labelOf = (arch, id) => (arch?.components || []).find((c) => c.id === id)?.label || id;

// The "Build components" section body, or null when there are no cards.
export function cardsMarkdown(state, arch) {
  const byId = state.cards?.byId;
  if (!byId || !Object.keys(byId).length) return null;
  const ids = (arch?.components || []).map((c) => c.id).filter((id) => byId[id]);
  for (const id of Object.keys(byId)) if (!ids.includes(id)) ids.push(id);
  const L = [];
  for (const id of ids) {
    const c = byId[id];
    L.push(`### ${labelOf(arch, id)}`);
    L.push(`- **Does:** ${c.does}`);
    if (c.inputs.length) L.push(`- **In:** ${c.inputs.join('; ')}`);
    if (c.outputs.length) L.push(`- **Out:** ${c.outputs.join('; ')}`);
    if (c.calledBy.length) L.push(`- **Called by:** ${c.calledBy.map((x) => labelOf(arch, x)).join(', ')}`);
    L.push(`- **Keeps:** ${c.keeps}`);
    if (c.choices.length) L.push(`- **Choices:** ${c.choices.join('; ')}`);
    L.push('');
  }
  return L.join('\n').trimEnd();
}

// FR-740: role -> the real machine or service that fills it in this setup.
export function applyBinding(state, dir, id, where) {
  const arch = readArch(dir);
  if (!arch || !arch.components.some((c) => c.id === id)) throw new Error(`no piece "${id}" in the graph: bind a graph piece id (spec graph lists them)`);
  const w = line(where, 200);
  if (!w) throw new Error('say where it runs, e.g. "basement-backend-server"');
  return { ...state, bindings: { ...(state.bindings || {}), [id]: w }, log: [...state.log, { ev: 'bind', id, where: w }] };
}

export function bindingsMarkdown(state, arch) {
  const b = state.bindings || {};
  const ids = Object.keys(b);
  if (!ids.length) return null;
  return ids.map((id) => `- ${labelOf(arch, id)}: ${b[id]}`).join('\n');
}

export function cardsText(state, dir) {
  const arch = readArch(dir);
  const md = cardsMarkdown(state, arch);
  if (!md) return 'no cards yet: run spec cards';
  return (cardsStale(state, dir) ? '!! these cards are out of date: the graph changed after they were drafted (run spec cards again)\n\n' : '') + md;
}

// Fills the spec's "Build components" section from the cards, and adds "Where it runs (this setup)" after it.
export function withCards(md, state, dir) {
  const arch = readArch(dir);
  const cards = cardsMarkdown(state, arch);
  const binds = bindingsMarkdown(state, arch);
  if (!cards && !binds) return md;
  return md.replace(/## Build components\n[\s\S]*?(?=\n## |$)/, () => {
    const body = cards || '_(no cards yet: run spec cards)_';
    const stale = cards && cardsStale(state, dir) ? '\n\n_These cards were drafted before the graph last changed: run spec cards again._' : '';
    return `## Build components\n${body}${stale}\n${binds ? `\n## Where it runs (this setup)\n${binds}\n` : ''}`;
  });
}
