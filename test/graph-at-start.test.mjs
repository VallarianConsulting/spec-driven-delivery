import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { mkdtempSync, rmSync, readFileSync, readdirSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { main } from '../src/discover/spec-cli.mjs';
import { FakeModel, SYSTEM_PROMPTS } from '../src/discover/model.mjs';
import { SCRIPT, IDEA } from './fixtures/v2-scenario.mjs';

// Graph first (Eric 2026-12-16): the spec model draws the literal pieces the moment a spec starts,
// and redraws after every answer whichever surface answered, so a lead agent on the connector
// sees the same graph a person sees on the dashboard.
const FIRST = { components: [
  { id: 'web', label: 'next.js site', assumed: true, why: 'a booking page is a web page', alternative: 'remix' },
  { id: 'db', label: 'postgres', assumed: true, why: 'slots and bookings need storage', alternative: 'supabase' },
], edges: [['web', 'db']] };
const SECOND = { components: [...FIRST.components, { id: 'pay', label: 'stripe', new: true, assumed: false }], edges: [['web', 'db'], ['web', 'pay']] };

let root;
beforeEach(() => { root = mkdtempSync(join(tmpdir(), 'graph-')); });
afterEach(() => { rmSync(root, { recursive: true, force: true }); });
async function spec(args, model) {
  const out = [];
  const code = await main(['--root', root, ...args], { cwd: root, env: {}, model, out: (s) => out.push(s), err: (s) => out.push(s) });
  return { code, text: out.join('\n') };
}
const dir = () => join(root, 'specs', readdirSync(join(root, 'specs'))[0]);
const arch = () => JSON.parse(readFileSync(join(dir(), 'arch.json'), 'utf8'));

describe('the graph is drawn from the first message (FR-713..715)', () => {
  // R: FR-713
  it('spec start draws the assumed pieces before any answer', async () => {
    const m = new FakeModel({ ...SCRIPT, 'arch-draft': () => FIRST });
    await spec(['start', IDEA], m);
    expect(existsSync(join(dir(), 'arch.json'))).toBe(true);
    const a = arch();
    expect(a.components.map((c) => c.id)).toEqual(['web', 'db']);
    expect(a.components.every((c) => c.assumed === true && c.why && c.alternative)).toBe(true);
    expect(a.updatedBy).toBe('start');
  });

  // R: FR-713
  it('the drawing prompt tells the model to draw the pieces the idea implies, marked assumed with why and one alternative', () => {
    expect(SYSTEM_PROMPTS['arch-draft']).toMatch(/assumed/);
    expect(SYSTEM_PROMPTS['arch-draft']).toMatch(/alternative/);
  });

  // R: FR-714
  it('an answer given through the CLI (the connector runs the same code) redraws the graph', async () => {
    let n = 0;
    const m = new FakeModel({ ...SCRIPT, 'arch-draft': () => (n++ === 0 ? FIRST : SECOND) });
    await spec(['start', IDEA], m);
    await spec(['answer', 'fullScope', 'A'], m);
    await spec(['next'], m); // T-2070: answers only record; `next` runs the model work they owe
    const a = arch();
    expect(a.components.map((c) => c.id)).toEqual(['web', 'db', 'pay']);
    expect(a.updatedBy).toBe('fullScope');
  });

  // R: FR-715
  it('spec graph shows each piece, whether it is assumed, why, and its alternative', async () => {
    const m = new FakeModel({ ...SCRIPT, 'arch-draft': () => FIRST });
    await spec(['start', IDEA], m);
    const r = await spec(['graph'], m);
    expect(r.code).toBe(0);
    expect(r.text).toMatch(/next\.js site/);
    expect(r.text).toMatch(/assumed/);
    expect(r.text).toMatch(/remix/);
    expect(r.text).toMatch(/web -> db/);
  });
});
