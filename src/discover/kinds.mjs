// T-769 (FR-760): one-shot kind classification for a graph drawn before spec 007 (or any box still without a kind).
// A frozen graph (stack.json exists) is never redrawn, so no answer would ever add kinds. This asks the spec model ONCE
// for a kind per box that lacks one. It only sets `kind` (and `short`, when missing); it never adds, removes or renames
// a box and never touches an edge. Each kind it sets goes through setKind, so that kind's checklist opens as usual.
import { readFileSync, existsSync } from 'node:fs';
import { join } from 'node:path';
import { assertOpen } from './lock.mjs';
import { metered, BudgetError } from './v2.mjs';
import { NO_MODEL_MESSAGE } from './model.mjs';
import { KINDS, SHAPES, isKind, boxKind, setKind, syncShapes } from './shapes.mjs';
import { shortOf, validShort } from './short.mjs';
import { safeWrite } from './safe-write.mjs';
import { readArch, archView } from '../dashboard/arch.mjs';

const readJson = (f) => { try { return JSON.parse(readFileSync(f, 'utf8')); } catch { return null; } };

// The kind a box really has right now, or 'unknown'.
export const kindNow = (state, c) => (state.shapes?.boxes?.[c.id] ? boxKind(state, c.id) : (isKind(c.kind) ? c.kind : 'unknown'));
export const lacksKind = (state, c) => kindNow(state, c) === 'unknown';

// The boxes the graph draws (from the plan when frozen, else arch.json), with the why a builder would read.
function graphBoxes(dir) {
  const v = archView(dir, { hasModel: true });
  const stackWhy = Object.fromEntries(((readJson(join(dir, 'stack.json')) || {}).components || []).map((c) => [c.id, c.reason || null]));
  return v.components.map((c) => ({ ...c, why: c.why || stackWhy[c.id] || null }));
}

export const missingKindCount = (state, dir) => graphBoxes(dir).filter((c) => lacksKind(state, c)).length;

// -> { state, note, set: [{id, kind}], unknown: [id] }. Never throws for a model problem.
export async function classifyKinds({ state, dir, model, budget, by = 'human', name = null, rationale = null }) {
  assertOpen(state, 'add shapes to its graph'); // spec 008: a closed spec is locked, before any model call
  const none = (note) => ({ state, note, set: [], unknown: [] });
  const boxes = graphBoxes(dir);
  if (!boxes.length) return none('no graph yet: there are no boxes to give a kind');
  const todo = boxes.filter((c) => lacksKind(state, c));
  if (!todo.length) return none('every box already has a kind: nothing to add');
  if (!model) return none(NO_MODEL_MESSAGE);
  const cards = state.cards?.byId || {};
  const input = {
    kinds: KINDS.map((k) => ({ kind: k, meaning: SHAPES[k].description })),
    components: todo.map((c) => ({ id: c.id, label: c.label, why: c.why || null, card: cards[c.id] || null })),
  };
  let m;
  try { m = await metered(state, model, 'kind-classify', input, budget); } catch (e) {
    if (e instanceof BudgetError) return none(`no kinds added: ${e.message}`);
    throw e;
  }
  if (m.err) return { state: m.state, note: `no kinds added: the model failed (${m.err.message})`, set: [], unknown: [] };
  const raw = m.result && typeof m.result.kinds === 'object' && m.result.kinds && !Array.isArray(m.result.kinds) ? m.result.kinds : null;
  if (!raw) return { state: m.state, note: 'no kinds added: the model reply was malformed', set: [], unknown: [] };

  // Validate against the fixed list: anything else becomes unknown.
  const picked = new Map(todo.map((c) => [c.id, isKind(raw[c.id]) ? raw[c.id] : 'unknown']));
  // The boxes must be in state.shapes before setKind can name them.
  let next = syncShapes(m.state, boxes);
  const set = []; const unknown = [];
  for (const c of todo) {
    const kind = picked.get(c.id);
    if (kind === 'unknown') { unknown.push(c.id); continue; }
    next = setKind(next, c.id, kind, by); // lane A's setKind: it opens that kind's checklist
    set.push({ id: c.id, kind });
  }
  next = { ...next, log: [...next.log, { ev: 'kinds-added', by, ...(name ? { name } : {}), ...(rationale ? { rationale } : {}), boxes: todo.map((c) => ({ id: c.id, kind: picked.get(c.id) })) }] };

  // Write only kind (and short, when missing) onto the drawn boxes in arch.json; components, labels and edges stay as they are.
  const a = readArch(dir);
  if (a) {
    const comps = a.components.map((c) => {
      if (!picked.has(c.id)) return c;
      return { ...c, kind: picked.get(c.id), short: validShort(c.short) ? c.short : shortOf(c) };
    });
    try { safeWrite(dir, 'arch.json', JSON.stringify({ ...a, components: comps }, null, 2) + '\n'); } catch (e) { return { state: m.state, note: `no kinds added: ${e.message}`, set: [], unknown: [] }; }
  }
  const note = `${set.length} kind${set.length === 1 ? '' : 's'} added${unknown.length ? `; ${unknown.length} left unknown (${unknown.join(', ')})` : ''}`;
  return { state: next, note, set, unknown };
}
