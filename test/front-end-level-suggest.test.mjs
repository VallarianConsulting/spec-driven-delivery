import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { mkdtempSync, rmSync, readFileSync, readdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { main } from '../src/discover/spec-cli.mjs';
import { FakeModel } from '../src/discover/model.mjs';
import { v2Questions } from '../src/discover/v2.mjs';
import { renderQuestion } from '../src/discover/answer-format.mjs';
import { suggestLevel, validateLevelReply } from '../src/discover/level.mjs';
import { SCRIPT } from './fixtures/v2-scenario.mjs';

// T-1403 (spec 015 FR-1401): the spec model suggests a level for each new screen and says why. Red first.
const VIEWER = 'a 3D product viewer where a shopper turns the product around';
const TABLE = 'an admin table of orders';
const graph = (label) => ({ components: [{ id: 'screen1', label, kind: 'screen', new: true }, { id: 'old', label: 'old settings page', kind: 'screen', new: false }, { id: 'api', label: 'orders api', kind: 'service' }], edges: [['screen1', 'api'], ['old', 'api']] });
const LEVEL = 'shape:screen1:screen:level';

let root;
beforeEach(() => { root = mkdtempSync(join(tmpdir(), 'lvl-')); });
afterEach(() => { rmSync(root, { recursive: true, force: true }); });
async function spec(args, model) {
  const out = [];
  const code = await main(['--root', root, ...args], { cwd: root, env: {}, model, out: (s) => out.push(s), err: (s) => out.push(s) });
  return { code, text: out.join('\n') };
}
const dir = () => join(root, 'specs', readdirSync(join(root, 'specs'))[0]);
const state = () => JSON.parse(readFileSync(join(dir(), 'state.json'), 'utf8'));
const q = () => v2Questions(state()).find((x) => x.id === LEVEL);
// The stand-in spec model: it decides from what the screen is for, like the real one is asked to.
const standIn = (label, extra = {}) => new FakeModel({ ...SCRIPT, 'arch-draft': graph(label), 'level-suggest': (input) => {
  const t = `${input.idea} ${input.screen.label}`.toLowerCase();
  if (/3d|scene|game|physics/.test(t)) return { level: 'Immersive', reason: 'the idea is a 3D scene the shopper moves through' };
  if (/admin|staff|table/.test(t)) return { level: 'Clean', reason: 'staff read a table; it needs to be tidy, not showy' };
  return { level: 'Graphical', reason: 'a customer-facing page should feel alive' };
}, ...extra });

describe('the rule that backs the suggestion (FR-1401)', () => {
  // R: FR-1401
  it('says Immersive for a 3D product viewer, Clean for an admin table of orders, Graphical for a customer page', () => {
    expect(suggestLevel({ idea: VIEWER, label: 'product viewer' }).level).toBe('immersive');
    expect(suggestLevel({ idea: TABLE, label: 'orders table' }).level).toBe('clean');
    expect(suggestLevel({ idea: 'a booking site for a bakery', label: 'booking page' }).level).toBe('graphical');
    for (const t of ['a game', 'a physics playground', 'a scene you walk through', 'a particle show']) expect(suggestLevel({ idea: t, label: 'main screen' }).level, t).toBe('immersive');
    for (const t of ['staff back office list', 'internal tool for staff']) expect(suggestLevel({ idea: 'shop', label: t }).level, t).toBe('clean');
    expect(suggestLevel({ idea: TABLE, label: 'orders table' }).reason).toMatch(/\S/);
  });

  // R: FR-1401
  it('accepts a model reply that names one of the three levels with a reason, and nothing else', () => {
    expect(validateLevelReply({ level: 'Immersive', reason: 'a 3D scene.' })).toEqual({ level: 'immersive', reason: 'a 3D scene.' });
    for (const bad of [null, {}, { level: 'plain html', reason: 'x' }, { level: 'clean' }, { level: 'clean', reason: '' }, { level: ['clean'], reason: 'x' }]) expect(validateLevelReply(bad), JSON.stringify(bad)).toBeNull();
  });
});

describe('the suggestion is the recommended option (FR-1401)', () => {
  // R: FR-1401
  it('the stand-in model suggests Immersive for the 3D product viewer, with its one-line reason', async () => {
    await spec(['start', VIEWER, '--stakes', 'customer'], standIn('product viewer'));
    expect(q().recommended).toBe('C');
    expect(q().reason).toBe('the idea is a 3D scene the shopper moves through');
    expect(renderQuestion(q())).toMatch(/C\) Immersive[^\n]*\n\s+Recommended because the idea is a 3D scene/);
  });

  // R: FR-1401
  it('the stand-in model suggests Clean for the admin table of orders', async () => {
    await spec(['start', TABLE, '--stakes', 'customer'], standIn('orders table'));
    expect(q().recommended).toBe('A');
    expect(q().reason).toMatch(/staff read a table/);
  });

  // R: FR-1401
  it('asks the model once for each new screen only, however often the graph is drawn again', async () => {
    const m = standIn('orders table');
    await spec(['start', TABLE, '--stakes', 'customer'], m);
    await spec(['answer', 'shape:screen1:screen:users', 'A'], m);
    await spec(['answer', 'shape:screen1:screen:actions', 'A'], m);
    const calls = m.calls.filter((c) => c.task === 'level-suggest');
    expect(calls).toHaveLength(1);
    expect(calls[0].input.screen.id).toBe('screen1');
    expect(calls[0].input.levels.map((l) => l.id)).toEqual(['clean', 'graphical', 'immersive']);
  });

  // R: FR-1401
  it('falls back to the rule when the model fails or names a level that does not exist, and never recommends plain HTML', async () => {
    for (const reply of [() => { throw new Error('model down'); }, { level: 'plain html', reason: 'simple' }, 'nonsense']) {
      rmSync(root, { recursive: true, force: true }); root = mkdtempSync(join(tmpdir(), 'lvl-'));
      await spec(['start', VIEWER, '--stakes', 'customer'], standIn('product viewer', { 'level-suggest': reply }));
      expect(q().recommended).toBe('C');
      expect(q().options.map((o) => o.text).join(' ')).not.toMatch(/plain html/i);
    }
  });

  // R: FR-1401
  it('with no model at all the rule still gives the recommended option', async () => {
    await spec(['start', TABLE, '--stakes', 'customer'], new FakeModel({ ...SCRIPT, 'arch-draft': graph('orders table') }));
    expect(q().recommended).toBe('A');
  });

  // R: FR-1401
  it('the person\'s answer wins over the suggestion', async () => {
    const m = standIn('product viewer');
    await spec(['start', VIEWER, '--stakes', 'customer'], m);
    expect(q().recommended).toBe('C');
    const r = await spec(['answer', LEVEL, 'A'], m);
    expect(r.code).toBe(0);
    expect(state().answers[LEVEL]).toMatch(/^Clean/);
    expect(state().meta[LEVEL].keys).toEqual(['A']);
  });
});
