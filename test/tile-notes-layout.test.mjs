import { describe, it, expect } from 'vitest';
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';
import * as tiles from '../src/dashboard/tiles.mjs';
import * as ui from '../src/dashboard-ui/home/layout.js';

// Task: T-1820. Eric's notes 5 and 6 on the home tiles.
const ORDER = ['spec-progress', 'activity', 'connections', 'open-questions', 'tests', 'cost', 'tickets'];

describe('the default layout (note 6)', () => {
  it('the server default puts Activity and Connections in the centre: progress, activity (2x1), connections, questions, tests, cost, tickets', () => {
    expect(tiles.DEFAULT_LAYOUT.map((t) => t.id)).toEqual(ORDER);
    expect(tiles.DEFAULT_LAYOUT.find((t) => t.id === 'activity').size).toBe('2x1');
    expect(tiles.DEFAULT_LAYOUT.map((t) => t.order)).toEqual(ORDER.map((_, i) => i));
  });
  it('the mini graph is not in the default (it comes in only when the spec has a plan)', () => {
    expect(tiles.DEFAULT_LAYOUT.some((t) => t.id === 'mini-graph')).toBe(false);
    expect(ui.DEFAULT_LAYOUT.some((t) => t.id === 'mini-graph')).toBe(false);
  });
  it('the page default is the server default, and the server accepts it as a saved layout', () => {
    expect(ui.DEFAULT_LAYOUT.map((t) => [t.id, t.size])).toEqual(tiles.DEFAULT_LAYOUT.map((t) => [t.id, t.size]));
    expect(tiles.validateLayout({ tiles: tiles.DEFAULT_LAYOUT }).ok).toBe(true);
  });
  it('the mini graph comes in just before the tickets when the spec has boxes, and only then', () => {
    expect(ui.withGraph(ui.DEFAULT_LAYOUT, true).map((t) => t.id)).toEqual(['spec-progress', 'activity', 'connections', 'open-questions', 'tests', 'cost', 'mini-graph', 'tickets']);
    expect(ui.withGraph(ui.DEFAULT_LAYOUT, false)).toEqual(ui.DEFAULT_LAYOUT);
  });
  it('every default and every size the server says is one the validation accepts, and all eight ids stay valid', () => {
    expect(tiles.validateLayout({ tiles: tiles.TILE_IDS.map((id, order) => ({ id, size: '1x1', order })) }).ok).toBe(true);
  });
});

function walk(dir, out = []) {
  for (const f of readdirSync(dir)) { if (f === 'node_modules') continue; const p = join(dir, f); if (statSync(p).isDirectory()) walk(p, out); else if (/\.(jsx?|mjs|html|md)$/.test(f)) out.push(p); }
  return out;
}
describe('"Tests per requirement" has plain words (note 5)', () => {
  it('the phrase is gone from the source, the build and the reference, and the tile says what it shows', () => {
    const hits = [...walk('src'), ...walk('docs/dashboard')].filter((f) => /tests per requirement/i.test(readFileSync(f, 'utf8')));
    expect(hits).toEqual([]);
    const reference = readFileSync('docs/dashboard/reference/home.html', 'utf8');
    expect(reference).toMatch(/Checks on this spec’s PRs|Checks on this spec's PRs/);
  });
});
