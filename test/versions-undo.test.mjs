import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { mkdtempSync, rmSync, readFileSync, readdirSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { main } from '../src/discover/spec-cli.mjs';
import { FakeModel } from '../src/discover/model.mjs';
import { SCRIPT, IDEA } from './fixtures/v2-scenario.mjs';

// Every turn is saved as a numbered version; undo steps back, and the undo is itself a version,
// so nothing is ever lost (Eric 2026-12-16: "as long as the spec model can roll back").
const G1 = { components: [{ id: 'web', kind: 'service', label: 'next.js site', assumed: true, why: 'a web page', alternative: 'remix' }], edges: [] };
const G2 = { components: [...G1.components, { id: 'pay', kind: 'service', label: 'stripe', assumed: false }], edges: [['web', 'pay']] };

let root;
beforeEach(() => { root = mkdtempSync(join(tmpdir(), 'ver-')); });
afterEach(() => { rmSync(root, { recursive: true, force: true }); });
async function spec(args, model) {
  const out = [];
  const code = await main(['--root', root, ...args], { cwd: root, env: {}, model, out: (s) => out.push(s), err: (s) => out.push(s) });
  return { code, text: out.join('\n') };
}
const dir = () => join(root, 'specs', readdirSync(join(root, 'specs'))[0]);
const read = (f) => JSON.parse(readFileSync(join(dir(), f), 'utf8'));
const versions = () => readdirSync(join(dir(), 'versions')).sort();
async function started() {
  let n = 0;
  const m = new FakeModel({ ...SCRIPT, 'arch-draft': () => (n++ === 0 ? G1 : G2) });
  await spec(['start', IDEA], m);
  await spec(['answer', 'fullScope', 'A'], m);
  return m;
}

describe('versions and undo (FR-716..718)', () => {
  // R: FR-716
  it('start and every answer each save a numbered version with the graph, the trigger and what changed', async () => {
    const m = await started();
    expect(versions()).toEqual(['0001.json', '0002.json']);
    const v1 = read('versions/0001.json'); const v2 = read('versions/0002.json');
    expect(v1.n).toBe(1); expect(v1.trigger).toBe('start');
    expect(v1.arch.components.map((c) => c.id)).toEqual(['web']);
    expect(v2.trigger).toBe('answer fullScope');
    expect(v2.changes.added).toEqual([]); // T-2070: an answer only records; the redraw waits for the next `spec next`
    await spec(['next'], m);
    expect(versions()).toEqual(['0001.json', '0002.json', '0003.json']);
    const v3 = read('versions/0003.json');
    expect(v3.trigger).toBe('refresh after 1 answer');
    expect(v3.changes.added).toEqual(['pay']);
    expect(v3.changes.removed).toEqual([]);
  });

  // R: FR-717
  it('spec undo steps back one version, and the undo is saved as a new version', async () => {
    const m = await started();
    const r = await spec(['undo'], m);
    expect(r.code).toBe(0);
    expect(read('arch.json').components.map((c) => c.id)).toEqual(['web']);
    expect(read('state.json').answers.fullScope).toBeUndefined();
    expect(versions()).toEqual(['0001.json', '0002.json', '0003.json']);
    expect(read('versions/0003.json').trigger).toBe('undo to 1');
    expect(read('state.json').log.at(-1)).toMatchObject({ ev: 'undo', to: 1 });
  });

  // R: FR-717
  it('spec undo --to N returns to any version, including forward again after an undo', async () => {
    const m = await started();
    await spec(['next'], m); // T-2070: version 3 holds the redrawn graph
    await spec(['undo'], m);
    await spec(['undo', '--to', '3'], m);
    expect(read('arch.json').components.map((c) => c.id)).toEqual(['web', 'pay']);
    expect(read('state.json').answers.fullScope).toBeDefined();
  });

  // R: FR-718
  it('spec versions lists each version with its trigger and changes', async () => {
    const m = await started();
    const r = await spec(['versions'], m);
    expect(r.text).toMatch(/1 .*start/);
    expect(r.text).toMatch(/2 .*answer fullScope/);
    await spec(['next'], m);
    expect((await spec(['versions'], m)).text).toMatch(/3 .*refresh after 1 answer.*added pay/);
  });

  // R: FR-717
  it('undo with nothing to go back to is refused', async () => {
    const m = new FakeModel({ ...SCRIPT, 'arch-draft': () => G1 });
    await spec(['start', IDEA], m);
    const r = await spec(['undo'], m);
    expect(r.code).toBe(1);
    expect(existsSync(join(dir(), 'versions', '0002.json'))).toBe(false);
  });
});

describe('undo is safe (FR-717, FR-652)', () => {
  // R: FR-717
  it('the question log is never shortened by an undo: the undo is appended to the current log', async () => {
    const m = await started();
    const before = read('state.json').log.length;
    await spec(['undo'], m);
    const log = read('state.json').log;
    expect(log.length).toBe(before + 1);
    expect(log.at(-1)).toMatchObject({ ev: 'undo', to: 1, from: 2 });
  });

  // R: FR-717
  it('an approval is never restored from a version: after any undo the spec is unapproved', async () => {
    const m = await started();
    const { writeFileSync } = await import('node:fs');
    // Make version 1 look approved, as an old approved snapshot would.
    const f = join(dir(), 'versions', '0001.json');
    const v1 = JSON.parse(readFileSync(f, 'utf8'));
    v1.state.approved = true; v1.state.approvedBy = 'Eric'; v1.state.approvedOn = '2026-12-16';
    writeFileSync(f, JSON.stringify(v1));
    await spec(['undo'], m);
    const st = read('state.json');
    expect(st.approved).toBe(false);
    expect(st.approvedBy).toBeNull();
  });

  // R: FR-652
  it('an agent (the connector) may not undo a person\'s work outside agent mode', async () => {
    const m = await started();
    const out = [];
    const code = await main(['--root', root, 'undo'], { cwd: root, env: {}, model: m, forcedBy: 'agent', out: (s) => out.push(s), err: (s) => out.push(s) });
    expect(code).toBe(1);
    expect(out.join('\n')).toMatch(/agent may not undo/);
    expect(versions()).toEqual(['0001.json', '0002.json']);
  });
});
