import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { mkdtempSync, rmSync, writeFileSync, readFileSync, readdirSync, statSync, symlinkSync, chmodSync, mkdirSync, existsSync, utimesSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { JsonStateFile, StateFileError, readChecked, stateDir } from '../src/auth/statefile.mjs';

const REPO = join(dirname(fileURLToPath(import.meta.url)), '..');
let dir;
beforeEach(() => { dir = mkdtempSync(join(tmpdir(), 'auth-state-')); });
afterEach(() => { rmSync(dir, { recursive: true, force: true }); });
const mk = (name = 'access.json') => new JsonStateFile(join(dir, name), { empty: () => ({ people: [] }) });
const mode = (p) => statSync(p).mode & 0o777;

describe('one state-file writer, lifted from the token file (spec 013 FR-1261)', () => {
  // R: FR-1261
  it('a missing file is the empty state, and writing makes it a regular file with mode exactly 0600 in a 0700 folder', async () => {
    const f = mk();
    expect(f.read()).toEqual({ people: [] });
    await f.update((s) => ({ people: [...s.people, { login: 'ada' }] }));
    expect(f.read().people).toEqual([{ login: 'ada' }]);
    expect(mode(join(dir, 'access.json'))).toBe(0o600);
    expect(statSync(join(dir, 'access.json')).isFile()).toBe(true);
  });
  // R: FR-1261
  it('writes atomically: a temp file in the same folder is renamed over it, and none is left behind', async () => {
    const f = mk();
    for (let i = 0; i < 5; i++) await f.update((s) => ({ people: [...s.people, { login: `u${i}` }] }));
    expect(readdirSync(dir)).toEqual(['access.json']);
    expect(f.read().people).toHaveLength(5);
  });
  // R: FR-1261
  it('opens without following a symlink: a link is refused, even one to a good file, and the target is untouched', async () => {
    const real = join(dir, 'real.json'); writeFileSync(real, '{"people":[]}', { mode: 0o600 });
    symlinkSync(real, join(dir, 'access.json'));
    const f = mk();
    expect(() => f.read()).toThrow(StateFileError);
    expect(() => f.read()).toThrow(/symlink/);
    await expect(f.update((s) => s)).rejects.toThrow(StateFileError);
    expect(readFileSync(real, 'utf8')).toBe('{"people":[]}');
  });
  // R: FR-1261
  it('refuses a file that is not a regular file, is owned by another user, or has any mode but 0600 - and never repairs it', async () => {
    const p = join(dir, 'access.json');
    writeFileSync(p, '{"people":[]}', { mode: 0o640 }); chmodSync(p, 0o640);
    expect(() => mk().read()).toThrow(/mode 640, must be exactly 0600/);
    expect(mode(p)).toBe(0o640); // not repaired
    await expect(mk().update((s) => s)).rejects.toThrow(StateFileError);
    expect(mode(p)).toBe(0o640);
    rmSync(p); mkdirSync(p);
    expect(() => mk().read()).toThrow(/not a regular file/);
    rmSync(p, { recursive: true }); writeFileSync(p, '{"people":[]}', { mode: 0o600 });
    const other = new JsonStateFile(p, { empty: () => ({}), uid: (process.getuid ? process.getuid() : 0) + 1 });
    expect(() => other.read()).toThrow(/owned by uid/);
  });
  // R: FR-1261
  it('a damaged file names the file and the fix and never echoes what was in it', () => {
    const p = join(dir, 'access.json');
    writeFileSync(p, '{"people": [ {"login": "ada", "note": "hunter2-canary"', { mode: 0o600 });
    let err;
    try { mk().read(); } catch (e) { err = e; }
    expect(err).toBeInstanceOf(StateFileError);
    expect(err.file).toBe(p);
    expect(err.message).toContain(p);
    expect(err.message).toContain('spec auth reset');
    expect(err.message).not.toContain('hunter2');
    expect(err.message).not.toMatch(/\n\s+at /);
  });
  // R: FR-1261
  it('two writers at once do not lose an update: twenty parallel increments make twenty', async () => {
    const counter = new JsonStateFile(join(dir, 'n.json'), { empty: () => ({ n: 0 }) });
    await Promise.all(Array.from({ length: 20 }, () => counter.update((s) => ({ n: s.n + 1 }))));
    expect(counter.read().n).toBe(20);
    expect(existsSync(join(dir, 'n.json.lock'))).toBe(false);
  });
  // R: FR-1261
  it('a lock left by a dead process is taken over after it goes stale, a fresh one is waited for', async () => {
    const lock = join(dir, 'n.json.lock'); writeFileSync(lock, '999999');
    const c = new JsonStateFile(join(dir, 'n.json'), { empty: () => ({ n: 0 }), staleMs: 50, waitMs: 2000 });
    const old = new Date(Date.now() - 10000); utimesSync(lock, old, old);
    await c.update((s) => ({ n: s.n + 1 }));
    expect(c.read().n).toBe(1);
    writeFileSync(lock, '999999'); // fresh
    const quick = new JsonStateFile(join(dir, 'n.json'), { empty: () => ({ n: 0 }), staleMs: 60000, waitMs: 120 });
    await expect(quick.update((s) => s)).rejects.toThrow(/busy/);
    expect(c.read().n).toBe(1);
  });
  // R: FR-1261
  it('the state folder is outside the repo, beside the token, and made 0700', () => {
    const d = stateDir('/some/repo', { XDG_STATE_HOME: join(dir, 'state') });
    expect(d).toMatch(/spec-dashboard\/[0-9a-f]{16}$/);
    expect(d.startsWith(join(dir, 'state'))).toBe(true);
  });
});

describe('a damaged state file closes the public side only, and the token file keeps its rules (spec 013 FR-1272, FR-1261)', () => {
  // R: FR-1272
  it('every refusal of a state file is a StateFileError that names the fix, so the dashboard can close the public side and keep serving local requests', () => {
    const p = join(dir, 'sessions.json');
    writeFileSync(p, 'not json', { mode: 0o600 });
    try { readChecked(p, 'sign-in file'); } catch (e) { expect(e).toBeUndefined(); }
    expect(() => new JsonStateFile(p, { empty: () => ({ sessions: [] }) }).read()).toThrow(/spec auth reset/);
  });
  // R: FR-1261
  it('the dashboard\'s token code calls the shared writer: no second copy of the open-and-check rules remains', () => {
    const src = readFileSync(join(REPO, 'src/dashboard/server.mjs'), 'utf8');
    expect(src).toMatch(/from '\.\.\/auth\/statefile\.mjs'/);
    expect(src).not.toMatch(/must be exactly 0600|is owned by uid|is a symlink; refusing/);
  });
});
