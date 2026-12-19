// Spec 006 stage 3 — the architecture behind the diagram.
// With stack.json (and plan.json) the diagram comes from the plan. Without it
// the model task `arch-draft` redraws it from the spec so far after each
// answer, inside the same budget as every other model task, and the result is
// cached as arch.json. Nothing here ever invents a component.
import { readFileSync, existsSync } from 'node:fs';
import { join } from 'node:path';
import { safeWrite } from '../discover/safe-write.mjs';
import { metered, BudgetError } from '../discover/v2.mjs';
import { NO_MODEL_MESSAGE } from '../discover/model.mjs';
import { validShort, shortOf } from '../discover/short.mjs';
import { answersForPrompt, chatForPrompt } from '../discover/prompt-context.mjs';
import { KINDS, isKind, syncShapes, runnerBoxes } from '../discover/shapes.mjs';
import { ensureLevelSuggestions } from '../discover/level.mjs';

const readJson = (f) => { try { return JSON.parse(readFileSync(f, 'utf8')); } catch { return null; } };
const ID = /^[a-z0-9][a-z0-9-]{0,63}$/;

export const readArch = (dir) => {
  const a = readJson(join(dir, 'arch.json'));
  return a && Array.isArray(a.components) ? a : null;
};

// Returns the cleaned {components, edges} or null when the reply is not the shape.
export function validateArch(r) {
  if (!r || !Array.isArray(r.components) || !Array.isArray(r.edges)) return null;
  const comps = [];
  for (const c of r.components) {
    if (!c || typeof c.id !== 'string' || !ID.test(c.id) || typeof c.label !== 'string' || !c.label.trim() || comps.some((x) => x.id === c.id)) return null;
    const line = (v) => (typeof v === 'string' && v.trim() ? v.trim().slice(0, 120) : null);
    comps.push({ id: c.id, label: c.label.trim().slice(0, 60), new: c.new === true, external: c.external === true, assumed: c.assumed === true, why: line(c.why), alternative: line(c.alternative), kind: isKind(c.kind) ? c.kind : null, short: validShort(c.short) ? c.short.trim() : null });
  }
  const ids = new Set(comps.map((c) => c.id));
  const edges = [];
  for (const e of r.edges) {
    if (!Array.isArray(e) || e.length !== 2) return null;
    if (ids.has(e[0]) && ids.has(e[1]) && e[0] !== e[1] && !edges.some((x) => x[0] === e[0] && x[1] === e[1])) edges.push([e[0], e[1]]);
  }
  return { components: comps, edges };
}

// Runs arch-draft once. Returns {state, note} and writes arch.json on success.
// `qid` is the answer that triggered it. Never throws for a model problem.
export async function draftArch({ state, dir, model, budget, qid }) {
  if (existsSync(join(dir, 'stack.json'))) return { state, note: null };
  if (!model) return { state, note: NO_MODEL_MESSAGE };
  const prev = readArch(dir);
  let m; let input0;
  try {
    input0 = { idea: state.idea, answers: answersForPrompt(state.answers), chat: chatForPrompt((state.chat || []).slice(-20).map(({ from, text }) => ({ from, text }))), previous: prev ? { components: prev.components.map(({ id, label, kind }) => ({ id, label, kind })), edges: prev.edges } : null };
    m = await metered(state, model, 'arch-draft', input0, budget);
  } catch (e) {
    if (e instanceof BudgetError) return { state, note: `diagram not redrawn: ${e.message}` };
    throw e;
  }
  if (m.err) return { state: m.state, note: `diagram not redrawn: the model failed (${m.err.message})` };
  let ok = validateArch(m.result);
  // B1: a box with no valid kind is refused; the draft is retried once, and a box still without a kind becomes "unknown" (a question).
  const noKind = (r) => r.components.filter((c) => !c.kind).map((c) => c.id);
  if (ok && noKind(ok).length) {
    try {
      const again = await metered(m.state, model, 'arch-draft', { ...input0, retry: { problem: 'these boxes have no valid kind', boxes: noKind(ok), kinds: KINDS } }, budget, { retry: false });
      m = again;
      const ok2 = !again.err && validateArch(again.result);
      if (ok2) ok = ok2;
    } catch (e) {
      if (!(e instanceof BudgetError)) throw e;
    }
  }
  if (!ok) return { state: m.state, note: 'diagram not redrawn: the model reply was malformed (not valid components and edges)' };
  const next = m.state;
  const prevIds = new Set((prev?.components || []).map((c) => c.id));
  const added = prev?.addedBy || {};
  const components = ok.components.map((c) => {
    const isNew = prevIds.size ? !prevIds.has(c.id) : c.new;
    if (!prevIds.has(c.id)) added[c.id] = qid;
    // Spec 015: `new` only marks what the latest drawing added; whether a box is something we build (so its checklist asks the new-box items) is decided once, when it is first drawn.
    const before = (prev?.components || []).find((p) => p.id === c.id);
    const isNewBuild = before ? (before.isNewBuild ?? before.new) === true : c.new;
    return { id: c.id, label: c.label, kind: c.kind || 'unknown', short: shortOf(c), new: isNew, isNewBuild, external: c.external === true, assumed: c.assumed === true, why: c.why, alternative: c.alternative, addedBy: added[c.id] || null };
  });
  // B5: "who runs it" answered agent, schedule or person puts that box on the graph.
  const edges = [...ok.edges];
  for (const r of runnerBoxes(next, components)) {
    components.push({ id: r.id, label: r.label, kind: r.kind, new: true, external: false, assumed: false, why: r.why, alternative: null, addedBy: qid });
    added[r.id] = qid;
    const entry = components.find((c) => !c.id.startsWith('runner-'));
    if (entry) edges.push([r.id, entry.id]);
  }
  const arch = { components, edges, addedBy: added, updatedBy: qid, updatedAt: new Date().toISOString() };
  try { safeWrite(dir, 'arch.json', JSON.stringify(arch, null, 2) + '\n'); } catch (e) { return { state: next, note: `diagram not redrawn: ${e.message}` }; }
  // Spec 015 FR-1401: each new screen gets the spec model's suggestion for how rich it should be.
  return { state: (await ensureLevelSuggestions(syncShapes(next, components), model, budget)).state, note: null };
}

// What the page draws: { source, status, components, edges, note, newIds }.
export function archView(dir, { hasModel, note = null }) {
  const stack = readJson(join(dir, 'stack.json'));
  if (stack && Array.isArray(stack.components) && stack.components.length) {
    const plan = readJson(join(dir, 'plan.json')) || {};
    // A frozen graph keeps the kind, short and why its drawn boxes (arch.json) carry, so `spec kinds` shows on the plan's boxes too.
    const drawn = Object.fromEntries((readArch(dir)?.components || []).map((c) => [c.id, c]));
    const components = stack.components.map((c) => ({ id: c.id, label: c.name || c.id, short: shortOf({ short: c.short || drawn[c.id]?.short, label: c.name || c.id }), kind: isKind(drawn[c.id]?.kind) ? drawn[c.id].kind : null, why: drawn[c.id]?.why || null, new: false, external: c.external === true }));
    const ids = new Set(components.map((c) => c.id));
    const edges = (plan.connections || []).filter((c) => ids.has(c.from) && ids.has(c.to)).map((c) => [c.from, c.to]);
    return { source: 'stack', status: 'ok', components, edges, note: null };
  }
  const a = readArch(dir);
  if (a) {
    return { source: hasModel ? 'model' : 'cache', status: 'ok', components: a.components.map((c) => ({ id: c.id, label: c.label, short: shortOf(c), kind: c.kind || null, new: !!c.new, external: c.external === true, assumed: c.assumed === true, why: c.why || null, alternative: c.alternative || null, addedBy: c.addedBy || null })), edges: a.edges || [], note: note || (hasModel ? null : NO_MODEL_MESSAGE) };
  }
  if (!hasModel) return { source: 'none', status: 'no-model', components: [], edges: [], note: NO_MODEL_MESSAGE };
  return { source: 'none', status: 'empty', components: [], edges: [], note: note || 'no diagram yet: it is drawn when the spec starts' };
}

// Rows of the running tech-stack table.
export function stackRows(dir, arch) {
  const stack = readJson(join(dir, 'stack.json'));
  if (stack && Array.isArray(stack.components) && stack.components.length) {
    const ch = stack.challenge;
    const status = ch?.quiescent ? 'passed' : ch?.rounds?.length ? `round ${ch.rounds.length}` : 'pending';
    return stack.components.map((c) => ({ component: c.name || c.id, chosen: c.tool || '[to choose]', why: c.reason || '', challenge: status }));
  }
  return arch.components.map((c) => ({ component: c.label, chosen: '[to choose]', why: c.addedBy ? `added by ${c.addedBy}` : '', challenge: 'pending' }));
}

// The graph as plain text, for the CLI and the connector (FR-715): each piece, assumed or confirmed, why, the alternative.
export function graphText(dir) {
  const a = archView(dir, { hasModel: true });
  if (!a.components.length) return a.note || 'no diagram yet';
  const L = [`Graph (${a.source}${readArch(dir)?.updatedBy ? `, last drawn after ${readArch(dir).updatedBy}` : ''}):`];
  for (const c of a.components) {
    L.push(`- ${c.id}: ${c.label} (${c.kind || 'no kind'}) [${c.assumed ? 'assumed' : 'confirmed'}${c.external ? ', outside service' : ''}${c.new ? ', new' : ''}]${c.why ? ` because ${c.why}` : ''}${c.alternative ? `; alternative: ${c.alternative}` : ''}`);
  }
  if (a.edges.length) L.push('Connections:', ...a.edges.map(([f, t]) => `- ${f} -> ${t}`));
  return L.join('\n');
}
