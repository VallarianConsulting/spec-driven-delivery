import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { rmSync, writeFileSync, readFileSync, existsSync, readdirSync, mkdirSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { tmp, snapshot, standIn, install, goodFolder } from './helpers/install-fixture.mjs';

const REPO = join(dirname(fileURLToPath(import.meta.url)), '..');
let dir;
beforeEach(() => { dir = tmp(); });
afterEach(() => { rmSync(dir, { recursive: true, force: true }); });

// every FAIL block is three lines at most: a FAIL line, why, fix; no stack
const blocks = (text) => text.split('\n').reduce((acc, l) => { if (l.startsWith('FAIL ')) acc.push([l]); else if (acc.length && l.startsWith('     ')) acc[acc.length - 1].push(l); return acc; }, []);

describe('all checks run and are reported before anything is written (spec 012 FR-1201)', () => {
  // R: FR-1201
  it('prints the result of every check, ok or the problem, and a failed one stops with exit 2 and an unchanged folder', async () => {
    const before = snapshot(dir);
    const r = await install(['install'], { cwd: dir, exec: standIn({ git: false }), nodeVersion: '18.20.4' });
    expect(r.code).toBe(2);
    for (const id of ['node', 'git', 'npm', 'writable', 'package.json', 'links', 'config']) expect(r.out, id).toMatch(new RegExp(`^(ok   |FAIL )${id.replace('.', '\\.')}:`, 'm'));
    expect(r.out).toMatch(/^FAIL node:.*18\.20\.4/m);
    expect(r.out).toMatch(/^FAIL git:/m);
    expect(r.out).toMatch(/^FAIL package\.json:/m);
    expect(snapshot(dir)).toEqual(before);
  });
  // R: FR-1201
  it('runs the checks BEFORE any program that changes anything: with a failed check, npm install is never called', async () => {
    goodFolder(dir);
    const ex = standIn({ git: false });
    const r = await install([], { cwd: dir, exec: ex });
    expect(r.code).toBe(2);
    expect(ex.calls.filter((c) => /^npm/.test(c.cmd)).every((c) => c.args[0] === '--version')).toBe(true);
    expect(readdirSync(dir)).toEqual(['package.json']);
  });
  // R: FR-1201
  it('with the real programs: an empty folder that is not a git repo ends exit 2 with the `git init` fix and writes nothing', () => {
    const r = spawnSync(process.execPath, [join(REPO, 'kit/install.mjs'), 'install'], { cwd: dir, encoding: 'utf8' });
    const text = r.stdout + r.stderr;
    expect(r.status).toBe(2);
    expect(text).toContain('git init');
    expect(text).toMatch(/^FAIL git:/m);
    expect(readdirSync(dir)).toEqual([]);
  });
});

describe('a failed install never leaves half of one behind (spec 012 FR-1201, FR-1205)', () => {
  // R: FR-1201
  it('with every check failing at once, the folder is byte for byte as it was', async () => {
    mkdirSync(join(dir, 'docs'));
    writeFileSync(join(dir, 'docs/mine.md'), 'mine');
    writeFileSync(join(dir, 'spec.config.json'), '{ broken');
    const before = snapshot(dir);
    const r = await install([], { cwd: dir, exec: standIn({ git: false, npm: false }), nodeVersion: '16.0.0', canWrite: () => { throw new Error('EACCES'); } });
    expect(r.code).toBe(2);
    expect(blocks(r.out).map((b) => b[0].split(':')[0].replace('FAIL ', ''))).toEqual(['node', 'git', 'npm', 'writable', 'package.json', 'config']);
    expect(snapshot(dir)).toEqual(before);
  });
  // R: FR-1205
  it('every failure block of the install is found, why, fix on at most three lines, with no stack', async () => {
    const r = await install([], { cwd: dir, exec: standIn({ git: false, npm: false }), nodeVersion: '16.0.0' });
    const bs = blocks(r.out);
    expect(bs.length).toBeGreaterThanOrEqual(4);
    for (const b of bs) {
      expect(b.length, b.join('|')).toBe(3);
      expect(b[2], b.join('|')).toMatch(/Fix: /);
    }
    expect(r.all).not.toMatch(/\n\s+at \S+ \(|node:internal|\.mjs:\d+:\d+|TypeError|ReferenceError|Error:/);
  });
});

describe('nothing outside the folder, no network but npm, no key, no secret (spec 012 FR-1207)', () => {
  // R: FR-1207
  it('a full run writes only inside the folder it ran in: HOME, the XDG folders and the parent are untouched', async () => {
    const parent = tmp('spec-install-parent-'); const home = join(parent, 'home'); const work = join(parent, 'work');
    mkdirSync(home); mkdirSync(work); goodFolder(work);
    const saved = { HOME: process.env.HOME, XDG_STATE_HOME: process.env.XDG_STATE_HOME, XDG_CONFIG_HOME: process.env.XDG_CONFIG_HOME };
    Object.assign(process.env, { HOME: home, XDG_STATE_HOME: join(home, 'state'), XDG_CONFIG_HOME: join(home, 'config') });
    try {
      const before = snapshot(home); const parentBefore = Object.keys(snapshot(parent)).filter((k) => !k.startsWith('work')).sort();
      const r = await install([], { cwd: work });
      expect(r.code).toBe(0);
      expect(snapshot(home)).toEqual(before);
      expect(Object.keys(snapshot(parent)).filter((k) => !k.startsWith('work')).sort()).toEqual(parentBefore);
      expect(existsSync(join(work, 'spec.config.json'))).toBe(true);
    } finally { for (const [k, v] of Object.entries(saved)) { if (v === undefined) delete process.env[k]; else process.env[k] = v; } rmSync(parent, { recursive: true, force: true }); }
  });
  // R: FR-1207
  it('makes no network call of its own: fetch is never called, and the only programs it starts are git and npm', async () => {
    goodFolder(dir);
    const realFetch = globalThis.fetch; let fetched = 0;
    globalThis.fetch = (...a) => { fetched++; return realFetch(...a); };
    const ex = standIn();
    try { const r = await install([], { cwd: dir, exec: ex }); expect(r.code).toBe(0); } finally { globalThis.fetch = realFetch; }
    expect(fetched).toBe(0);
    expect([...new Set(ex.calls.map((c) => c.cmd.replace(/\.cmd$/, '')))].sort()).toEqual(['git', 'npm']);
  });
  // R: FR-1207
  it('the installer\'s source imports no network module and reads no input, so it can be read in full before it is run', () => {
    for (const f of ['kit/install.mjs', 'kit/checks.mjs', 'kit/manifest.mjs', 'kit/uninstall.mjs', 'kit/init.mjs', 'kit/guard.mjs']) {
      if (!existsSync(join(REPO, f))) continue;
      const t = readFileSync(join(REPO, f), 'utf8');
      expect(t, f).not.toMatch(/from 'node:(https?|net|tls|dns|dgram|readline(\/promises)?)'|\bfetch\(|\bXMLHttpRequest|process\.stdin|\bundici\b/);
    }
  });
  // R: FR-1207
  it('asks for no key and no password, and writes no secret: what it writes holds no key-shaped text and the run reads no environment secret', async () => {
    goodFolder(dir);
    const saved = process.env.ANTHROPIC_API_KEY; process.env.ANTHROPIC_API_KEY = 'sk-ant-install-test-canary-0123456789';
    let all = '';
    try { const r = await install([], { cwd: dir }); all = r.all; expect(r.code).toBe(0); } finally { if (saved === undefined) delete process.env.ANTHROPIC_API_KEY; else process.env.ANTHROPIC_API_KEY = saved; }
    const snap = snapshot(dir);
    const text = Object.entries(snap).filter(([, v]) => v !== 'dir').map(([k, v]) => `${k}\n${Buffer.from(v, 'base64').toString('utf8')}`).join('\n');
    expect(text + all).not.toContain('install-test-canary');
    expect(all).not.toMatch(/password|api key|enter your/i);
  });
});
