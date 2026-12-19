// Spec 019 FR-1801, FR-1802: the tile layout as plain data, and the few pure moves a person can make on it. The server keeps the list as
// [{ id, size, order }]; here it is an ordered array of { id, size } and `toWire` numbers it 0..n-1 again.

export const SIZES = ['1x1', '2x1', '2x2'];

// The server's ids, and the names the approved reference gives each tile (its data-testid is tile-<ref>).
export const TILES = [
  { id: 'spec-progress', ref: 'progress', title: 'Spec progress', blurb: 'How far each open spec is', size: '1x1' },
  { id: 'open-questions', ref: 'questions', title: 'Open questions', blurb: 'What is waiting for an answer', size: '1x1' },
  { id: 'mini-graph', ref: 'graph', title: 'Mini graph', blurb: 'The architecture, small and live', size: '1x1' },
  { id: 'tickets', ref: 'tickets', title: 'Tickets', blurb: 'The tickets an approved spec made', size: '1x1' },
  { id: 'cost', ref: 'cost', title: 'Cost', blurb: 'Spend against the budget', size: '1x1' },
  { id: 'connections', ref: 'connections', title: 'Connections', blurb: 'Which connectors answer', size: '1x1' },
  { id: 'tests', ref: 'tests', title: 'Tests', blurb: 'The checks on the spec’s pull requests', size: '1x1' },
  { id: 'activity', ref: 'activity', title: 'Activity', blurb: 'What changed, by whom, when', size: '2x1' },
];
export const tileOf = (id) => TILES.find((t) => t.id === id);

// What the server answers when nobody has saved a layout (src/dashboard/tiles.mjs DEFAULT_LAYOUT, FR-1802). Eric's notes of 2026-12-19: Activity and
// Connections, the two he likes best, sit in the centre, higher and larger. The mini graph is left out: it is drawn from the spec's plan, so `withGraph`
// puts it just before Tickets only when the spec has boxes to draw.
export const DEFAULT_LAYOUT = [
  { id: 'spec-progress', size: '1x1' },
  { id: 'activity', size: '2x1' },
  { id: 'connections', size: '1x1' },
  { id: 'open-questions', size: '1x1' },
  { id: 'tests', size: '1x1' },
  { id: 'cost', size: '1x1' },
  { id: 'tickets', size: '1x1' },
];
/** The default set with the mini graph in (before Tickets) when the spec has a plan; the list unchanged when it has none or already shows the graph. */
export function withGraph(list, hasPlan) {
  if (!hasPlan || list.some((t) => t.id === 'mini-graph')) return list;
  const at = list.findIndex((t) => t.id === 'tickets');
  const out = list.slice();
  out.splice(at < 0 ? out.length : at, 0, { id: 'mini-graph', size: '1x1' });
  return out;
}

const known = (id) => TILES.some((t) => t.id === id);

/** The server's answer to the list the page shows: known ids once each, in `order`. */
export function fromWire(tiles) {
  const seen = new Set();
  return (Array.isArray(tiles) ? tiles : [])
    .filter((t) => t && known(t.id) && SIZES.includes(t.size) && !seen.has(t.id) && seen.add(t.id))
    .sort((a, b) => (a.order || 0) - (b.order || 0))
    .map(({ id, size }) => ({ id, size }));
}
export const toWire = (list) => ({ tiles: list.map((t, order) => ({ id: t.id, size: t.size, order })) });

export const missing = (list) => TILES.filter((t) => !list.some((x) => x.id === t.id));
export const add = (list, id) => (known(id) && !list.some((x) => x.id === id) ? [...list, { id, size: tileOf(id).size }] : list);
export const remove = (list, id) => list.filter((x) => x.id !== id);
export const resize = (list, id, size) => (SIZES.includes(size) ? list.map((x) => (x.id === id ? { ...x, size } : x)) : list);
/** Move one tile by `by` places (move up is -1, move down is +1), staying inside the list. */
export function shift(list, id, by) {
  const i = list.findIndex((x) => x.id === id);
  const j = i + by;
  if (i < 0 || j < 0 || j >= list.length) return list;
  const out = list.slice();
  [out[i], out[j]] = [out[j], out[i]];
  return out;
}
/** Drag: put `id` where `before` is (or at the end when `before` is null). */
export function moveBefore(list, id, before) {
  const item = list.find((x) => x.id === id);
  if (!item || id === before) return list;
  const rest = list.filter((x) => x.id !== id);
  const at = before === null ? rest.length : rest.findIndex((x) => x.id === before);
  if (at < 0) return list;
  rest.splice(at, 0, item);
  return rest;
}
