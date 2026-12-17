import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { rmSync, writeFileSync, readFileSync, unlinkSync, existsSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { main } from '../src/discover/spec-cli.mjs';
import { tmp, snapshot, standIn, install, goodFolder } from './helpers/install-fixture.mjs';

const REPO = join(dirname(fileURLToPath(import.meta.url)), '..');
let dir;
beforeEach(() => { dir = tmp(); });
afterEach(() => { rmSync(dir, { recursive: true, force: true }); });
const doctor = async (opts = {}) => {
  const out = []; const err = [];
  const exec = opts.exec || standIn();
  const code = await main(['doctor'], { cwd: dir, out: (s) => out.push(s), err: (s) => err.push(s), checkExec: exec, ...opts, env: { ...process.env, ...(opts.env || {}) } });
  return { code, out: out.join('\n'), err: err.join('\n'), exec };
};
const installed = async () => { goodFolder(dir); expect((await install([], { cwd: dir })).code).toBe(0); };

describe('spec doctor checks an installed repo at any time (spec 012 FR-1212)', () => {
  // R: FR-1212
  it('prints one line per check, the seven checks of the install and one for each file in the manifest, all ok on a healthy install', async () => {
    await installed();
    const r = await doctor();
    expect(r.code).toBe(0);
    const lines = r.out.split('\n').filter(Boolean);
    const m = JSON.parse(readFileSync(join(dir, '.spec-install.json'), 'utf8'));
    expect(lines.filter((l) => /^ok   (node|git|npm|writable|package\.json|links|config):/.test(l))).toHaveLength(7);
    for (const f of m.files) expect(lines.filter((l) => l.startsWith(`ok   file ${f.path}:`)), f.path).toHaveLength(1);
    expect(lines.some((l) => /^FAIL/.test(l))).toBe(false);
  });
  // R: FR-1212
  it('a manifest file that is gone is a problem with its fix, and exits 2; a file the team edited is noted and is not a problem', async () => {
    await installed();
    unlinkSync(join(dir, 'docs/spec-model.md'));
    writeFileSync(join(dir, 'spec.config.json'), '{"answer_mode":"evidence"}\n');
    const r = await doctor();
    expect(r.code).toBe(2);
    expect(r.out).toMatch(/^FAIL file docs\/spec-model\.md: .*missing/m);
    expect(r.out).toMatch(/Fix: run the install command again/);
    expect(r.out).toMatch(/^ok   file spec\.config\.json: changed since the install/m);
  });
  // R: FR-1212
  it('runs the checks of the install again: a repo that has lost its git folder says so with the git init fix', async () => {
    await installed();
    const r = await doctor({ exec: standIn({ git: false }) });
    expect(r.code).toBe(2);
    expect(r.out).toMatch(/^FAIL git:/m);
    expect(r.out).toContain('`git init`');
  });
  // R: FR-1212
  it('runs even when spec.config.json is broken, because that is one of the things it checks', async () => {
    await installed();
    writeFileSync(join(dir, 'spec.config.json'), '{ "answer_mode": ');
    const r = await doctor();
    expect(r.code).toBe(2);
    expect(r.out).toMatch(/^FAIL config: spec\.config\.json is not valid JSON \(line 1/m);
    expect(r.err).not.toMatch(/SPEC_SAFE_MODE/);
  });
  // R: FR-1212
  it('without a manifest it says so and the fix, and exits 2', async () => {
    goodFolder(dir);
    const r = await doctor();
    expect(r.code).toBe(2);
    expect(r.out).toMatch(/^FAIL manifest: .*\.spec-install\.json/m);
    expect(r.out).toMatch(/Fix: run the install/);
  });
  // R: FR-1212
  it('changes nothing and runs offline: the folder is byte for byte as it was, fetch is never called and npm is only asked its version', async () => {
    await installed();
    const before = snapshot(dir);
    const realFetch = globalThis.fetch; let fetched = 0; globalThis.fetch = (...a) => { fetched++; return realFetch(...a); };
    let r;
    try { r = await doctor(); } finally { globalThis.fetch = realFetch; }
    expect(fetched).toBe(0);
    expect(snapshot(dir)).toEqual(before);
    for (const c of r.exec.calls) expect(['--version', 'rev-parse']).toContain(c.args[0]);
  });
  // R: FR-1212
  it('is a verb of the CLI: it is in the usage line, and with the real programs it runs from a real checkout', () => {
    const r = spawnSync(process.execPath, [join(REPO, 'src/discover/spec-cli.mjs'), 'nonsense'], { cwd: dir, encoding: 'utf8' });
    expect(r.stderr).toMatch(/usage: spec .*\bdoctor\b/);
    const real = spawnSync(process.execPath, [join(REPO, 'src/discover/spec-cli.mjs'), 'doctor'], { cwd: dir, encoding: 'utf8' });
    expect(real.status).toBe(2); // an empty folder: not a git repo, no package.json, no manifest
    expect(real.stdout).toMatch(/^FAIL git:/m);
    expect(real.stdout).not.toMatch(/\n\s+at /);
    expect(existsSync(join(dir, 'spec.config.json'))).toBe(false);
  });
});
