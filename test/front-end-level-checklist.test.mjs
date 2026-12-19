import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { mkdtempSync, rmSync, readFileSync, readdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { main } from '../src/discover/spec-cli.mjs';
import { FakeModel } from '../src/discover/model.mjs';
import { v2Questions } from '../src/discover/v2.mjs';
import { SCRIPT, IDEA } from './fixtures/v2-scenario.mjs';

// T-1401 (spec 015 FR-1400, FR-1405): the `level` item on the screen checklist. Red first.
export const SCREENS = { components: [
  { id: 'portal', label: 'customer portal', kind: 'screen', new: true },
  { id: 'admin', label: 'old admin page', kind: 'screen', new: false },
  { id: 'api', label: 'orders api', kind: 'service' },
], edges: [['portal', 'api'], ['admin', 'api']] };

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
const mk = (arch = SCREENS, extra = {}) => new FakeModel({ ...SCRIPT, 'arch-draft': arch, ...extra });
const q = (id) => v2Questions(state()).find((x) => x.id === id);
const LEVEL = 'shape:portal:screen:level';

describe('the level item (FR-1400)', () => {
  // R: FR-1400
  it('is asked of a new screen with three levels, Graphical recommended, and the stated reason', async () => {
    await spec(['start', IDEA, '--stakes', 'customer'], mk());
    const lv = q(LEVEL);
    expect(lv).toBeTruthy();
    expect(lv.owner).toBe('human');
    expect(lv.options.map((o) => o.key)).toEqual(['A', 'B', 'C']);
    expect(lv.options.map((o) => o.text.split(':')[0])).toEqual(['Clean', 'Graphical', 'Immersive']);
    expect(lv.recommended).toBe('B');
    expect(lv.reason).toBe('a richer screen costs little more with an agent building it and reads as a finished product');
    expect(lv.options[0].text).toMatch(/React \+ Vite/);
    expect(lv.options[2].text).toMatch(/React Three Fiber/);
  });

  // R: FR-1400
  it('takes a custom answer that names a React-based stack', async () => {
    const m = mk();
    await spec(['start', IDEA, '--stakes', 'customer'], m);
    const r = await spec(['answer', LEVEL, 'D: Next.js with React and Motion, charts on the home page'], m);
    expect(r.code).toBe(0);
    expect(state().answers[LEVEL]).toMatch(/Next\.js/);
  });

  // R: FR-1400
  it.each([
    'D: plain HTML pages',
    'D: just static HTML and a little CSS',
    'D: server templates, no component framework',
    'D: Jinja templates rendered on the server',
    'D: hand-written WebGL',
    'D: a Svelte app',
    'D: React but with hand-written WebGL',
    'A+C',
  ])('refuses %s with one sentence and the three levels again', async (answer) => {
    const m = mk();
    await spec(['start', IDEA, '--stakes', 'customer'], m);
    const r = await spec(['answer', LEVEL, answer], m);
    expect(r.code).not.toBe(0);
    expect(r.text).toMatch(/never plain HTML, server templates without a component framework or hand-written WebGL/);
    for (const level of ['Clean', 'Graphical', 'Immersive']) expect(r.text).toContain(level);
    expect(LEVEL in state().answers).toBe(false);
  });

  // R: FR-1400
  it('takes A, B and C as they are', async () => {
    const m = mk();
    await spec(['start', IDEA, '--stakes', 'customer'], m);
    expect((await spec(['answer', LEVEL, 'C'], m)).code).toBe(0);
    expect(state().answers[LEVEL]).toMatch(/^Immersive/);
  });
});

describe('an existing screen is never asked (FR-1405)', () => {
  // R: FR-1405
  it('asks users and actions of both screens, signoff and level of the new one only', async () => {
    await spec(['start', IDEA, '--stakes', 'customer'], mk());
    const ids = v2Questions(state()).map((x) => x.id).filter((i) => i.startsWith('shape:'));
    expect(ids.filter((i) => i.startsWith('shape:admin:'))).toEqual(['shape:admin:screen:users', 'shape:admin:screen:actions']);
    expect(ids.filter((i) => i.startsWith('shape:portal:'))).toEqual(['shape:portal:screen:users', 'shape:portal:screen:actions', 'shape:portal:screen:signoff', LEVEL]);
  });
});

describe('a new screen stays new when the graph is redrawn (FR-1405)', () => {
  // R: FR-1405
  it('still asks signoff and level after an answer made the model draw the graph again, and still never asks the old screen', async () => {
    const m = mk();
    await spec(['start', IDEA, '--stakes', 'customer'], m);
    await spec(['answer', 'shape:portal:screen:users', 'A'], m);
    await spec(['next'], m); // T-2070: answers only record; `next` runs the model work they owe
    expect(m.calls.filter((c) => c.task === 'arch-draft').length).toBeGreaterThan(1);
    const ids = v2Questions(state()).map((x) => x.id).filter((i) => i.startsWith('shape:'));
    expect(ids).toContain('shape:portal:screen:signoff');
    expect(ids).toContain(LEVEL);
    expect(ids.filter((i) => i.startsWith('shape:admin:'))).toEqual(['shape:admin:screen:users', 'shape:admin:screen:actions']);
  });
});
