import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { mkdtempSync, rmSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { main } from '../src/discover/spec-cli.mjs';
import { FakeModel } from '../src/discover/model.mjs';
import { v2Questions } from '../src/discover/v2.mjs';
import { buildTickets, writeTicketFiles } from '../src/discover/tickets.mjs';
import { SCRIPT, IDEA } from './fixtures/v2-scenario.mjs';

// T-1406 (spec 015 FR-1404, FR-1405): every ticket of a screen says its front end. Red first.
const GRAPH = { components: [
  { id: 'portal', label: 'customer portal', kind: 'screen', new: true },
  { id: 'admin', label: 'old admin page', kind: 'screen', new: false },
  { id: 'api', label: 'orders api', kind: 'service' },
], edges: [['portal', 'api'], ['admin', 'api']] };
const STACK_B = 'React + Vite, a component kit, Motion for small transitions and for page and list motion, a chart library, illustrated empty and loading states';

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
const asked = [];
async function answered() {
  asked.length = 0;
  const m = new FakeModel({ ...SCRIPT, 'arch-draft': GRAPH });
  await spec(['start', IDEA, '--stakes', 'customer'], m);
  for (const id of v2Questions(state()).map((q) => q.id).filter((i) => i.startsWith('shape:') && i !== 'shape:runs-it')) { asked.push(id); await spec(['answer', id, id.endsWith(':level') ? 'B' : 'R'], m); }
  return state();
}

describe('every ticket of a screen carries its front end (FR-1404)', () => {
  // R: FR-1404
  it('a new screen\'s tickets say "Front end: <level> (<stack>)", under the box line', async () => {
    const st = await answered();
    const set = buildTickets(st, dir());
    const mine = set.tickets.filter((t) => t.box === 'portal');
    expect(mine.length).toBeGreaterThan(0);
    for (const t of mine) {
      expect(t.body).toContain(`Front end: Graphical (${STACK_B})`);
      const lines = t.body.split('\n');
      expect(lines[lines.findIndex((l) => l.startsWith('Box: '))]).toMatch(/customer portal/);
      expect(lines.findIndex((l) => l.startsWith('Front end:'))).toBe(lines.findIndex((l) => l.startsWith('Box: ')) + 1);
    }
    writeTicketFiles(set, dir());
    expect(readFileSync(join(dir(), 'report', 'tickets', `${mine[0].id}.md`), 'utf8')).toContain('Front end: Graphical');
  });

  // R: FR-1404
  it('a plan task on the screen\'s component carries it too, and a task on another component does not', async () => {
    const st = await answered();
    writeFileSync(join(dir(), 'plan.json'), JSON.stringify({
      components: [{ id: 'portal', name: 'customer portal', tool: 'React' }, { id: 'api', name: 'orders api', tool: 'Node' }], connections: [{ from: 'portal', to: 'api' }],
      tasks: [{ id: 'T-001', title: 'Portal page', fr: ['FR-001'], component: 'portal', test: 'a test' }, { id: 'T-002', title: 'Orders endpoint', fr: ['FR-001'], component: 'api', test: 'a test' }],
    }));
    const set = buildTickets(st, dir());
    expect(set.tickets.find((t) => t.id === 'T-001').body).toContain(`Front end: Graphical (${STACK_B})`);
    expect(set.tickets.find((t) => t.id === 'T-002').body).not.toMatch(/Front end:/);
  });

  // R: FR-1404
  it('uses the stack of the level that was answered', async () => {
    const m = new FakeModel({ ...SCRIPT, 'arch-draft': GRAPH });
    await spec(['start', IDEA, '--stakes', 'customer'], m);
    await spec(['answer', 'shape:portal:screen:actions', 'R'], m);
    await spec(['answer', 'shape:portal:screen:level', 'C'], m);
    const t = buildTickets(state(), dir()).tickets.find((x) => x.id === 'S-portal-actions');
    expect(t.body).toMatch(/Front end: Immersive \(.*three\.js through React Three Fiber/);
  });
});

describe('an existing screen keeps its look (FR-1405)', () => {
  // R: FR-1405
  it('its tickets say "Front end: keep the existing look", and its level was never asked', async () => {
    const st = await answered();
    expect(asked.filter((i) => i.startsWith('shape:admin:'))).toEqual(['shape:admin:screen:users', 'shape:admin:screen:actions']);
    const mine = buildTickets(st, dir()).tickets.filter((t) => t.box === 'admin');
    expect(mine.length).toBeGreaterThan(0);
    for (const t of mine) { expect(t.body).toContain('Front end: keep the existing look'); expect(t.body).not.toMatch(/React Three|Graphical/); }
  });
});
