import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { mkdtempSync, rmSync, writeFileSync, symlinkSync, unlinkSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { MESSAGES, ENGINES_NODE, OWN_PACKAGE, CHECK_ORDER, checkNode, checkGit, checkNpm, checkWritable, checkPackageJson, checkLinks, checkConfig, runChecks, formatCheck, formatFailure } from '../kit/checks.mjs';

let dir;
beforeEach(() => { dir = mkdtempSync(join(tmpdir(), 'spec-checks-')); });
afterEach(() => { rmSync(dir, { recursive: true, force: true }); });
const exec = (answers) => { const calls = []; const f = async (cmd, args) => { calls.push([cmd, ...args]); const a = answers[cmd] || { code: 0, stdout: '' }; return { stderr: '', stdout: '', ...a }; }; f.calls = calls; return f; };

describe('the Node check (spec 012 FR-1202)', () => {
  // R: FR-1202
  it('reads the minimum from the package\'s own engines value, so the check and the package cannot disagree', () => {
    expect(ENGINES_NODE).toBe(OWN_PACKAGE.engines.node);
    expect(ENGINES_NODE).toBe('>=20');
    expect(checkNode({ nodeVersion: '20.0.0' }).ok).toBe(true);
    expect(checkNode({ nodeVersion: '24.12.0' }).ok).toBe(true);
    expect(checkNode({ nodeVersion: '18.20.4' }).ok).toBe(false);
    // changing the engines changes the check (the one source)
    expect(checkNode({ nodeVersion: '20.1.0', engines: '>=22' }).ok).toBe(false);
  });
  // R: FR-1202
  it('says which version it found, which it needs and one way to get it', () => {
    const r = checkNode({ nodeVersion: '18.20.4' });
    expect(r.found).toContain('18.20.4');
    expect(r.found).toContain('>=20');
    expect(r.fix).toMatch(/nodejs\.org/);
    expect(r.fix).toMatch(/nvm install --lts/);
  });
});

describe('the git check (spec 012 FR-1203)', () => {
  // R: FR-1203
  it('fails outside a work tree with `git init` as the fix', async () => {
    const r = await checkGit({ cwd: dir, exec: exec({ git: { code: 128, stdout: '' } }) });
    expect(r.ok).toBe(false);
    expect(r.fix).toContain('`git init`');
    expect((await checkGit({ cwd: dir, exec: exec({ git: { code: 0, stdout: 'true\n' } }) })).ok).toBe(true);
  });
  // R: FR-1203
  it('never runs `git init` itself, even when the check fails and even with the checks skipped', async () => {
    const ex = exec({ git: { code: 128 } });
    await runChecks({ cwd: dir, dests: [], exec: ex });
    for (const c of ex.calls) expect(c.slice(1), c.join(' ')).not.toContain('init');
    expect(ex.calls.some((c) => c[0] === 'git' && c[1] === 'rev-parse')).toBe(true);
    expect(existsSync(join(dir, '.git'))).toBe(false);
  });
  // R: FR-1203
  it('with the real git, a bare temp folder is not a work tree and a git init folder is', async () => {
    expect((await checkGit({ cwd: dir })).ok).toBe(false);
    const { spawnSync } = await import('node:child_process');
    spawnSync('git', ['init', '-q'], { cwd: dir });
    expect((await checkGit({ cwd: dir })).ok).toBe(true);
  });
});

describe('npm, the folder, package.json, links and the config (spec 012 FR-1204)', () => {
  // R: FR-1204
  it('npm that does not run fails, naming the program', async () => {
    const r = await checkNpm({ cwd: dir, exec: exec({ npm: { code: 127 }, 'npm.cmd': { code: 127 } }) });
    expect(r.ok).toBe(false);
    expect(r.found).toMatch(/npm/);
    expect(r.fix).toMatch(/nodejs\.org/);
    expect((await checkNpm({ cwd: dir, exec: exec({ npm: { code: 0, stdout: '10.8.2\n' }, 'npm.cmd': { code: 0, stdout: '10.8.2\n' } }) })).ok).toBe(true);
  });
  // R: FR-1204
  it('a folder that cannot be written to fails, naming the folder', () => {
    const r = checkWritable({ cwd: dir, canWrite: () => { throw new Error('EACCES'); } });
    expect(r.ok).toBe(false);
    expect(r.found).toContain(dir);
    expect(checkWritable({ cwd: dir }).ok).toBe(true);
    expect(checkWritable({ cwd: join(dir, 'nope') }).ok).toBe(false);
  });
  // R: FR-1204
  it('no package.json: the fix is `npm init -y`, and the checks create nothing', async () => {
    const r = checkPackageJson({ cwd: dir });
    expect(r.ok).toBe(false);
    expect(r.fix).toContain('`npm init -y`');
    await runChecks({ cwd: dir, dests: ['spec.config.json'], exec: exec({}) });
    expect(existsSync(join(dir, 'package.json'))).toBe(false);
  });
  // R: FR-1204
  it('an invalid package.json fails with the place of the error and never echoes its text', () => {
    writeFileSync(join(dir, 'package.json'), '{"name": "x", "secret": "hunter2" oops}');
    const r = checkPackageJson({ cwd: dir });
    expect(r.ok).toBe(false);
    expect(r.found).toMatch(/line 1, column \d+/);
    expect(JSON.stringify(r)).not.toContain('hunter2');
    writeFileSync(join(dir, 'package.json'), '{"name":"x"}');
    expect(checkPackageJson({ cwd: dir }).ok).toBe(true);
  });
  // R: FR-1204
  it('a kit file that is a symbolic link, or sits under a linked directory, fails and names the file', () => {
    const out = mkdtempSync(join(tmpdir(), 'spec-checks-out-'));
    try {
      symlinkSync(join(out, 'target'), join(dir, 'spec.config.json'));
      let r = checkLinks({ cwd: dir, dests: ['spec.config.json', 'docs/SETTINGS.md'] });
      expect(r.ok).toBe(false);
      expect(r.found).toContain('spec.config.json');
      unlinkSync(join(dir, 'spec.config.json'));
      symlinkSync(out, join(dir, '.claude'));
      r = checkLinks({ cwd: dir, dests: ['spec.config.json', '.claude/skills/spec/SKILL.md'] });
      expect(r.ok).toBe(false);
      expect(r.found).toContain('.claude/skills/spec/SKILL.md');
      expect(r.found).toContain('sits under a symbolic link');
      expect(r.fix).toContain('.claude');
      unlinkSync(join(dir, '.claude'));
      expect(checkLinks({ cwd: dir, dests: ['spec.config.json', '.claude/skills/spec/SKILL.md'] }).ok).toBe(true);
    } finally { rmSync(out, { recursive: true, force: true }); }
  });
  // R: FR-1204
  it('an existing spec.config.json must be valid JSON; the failure gives line and column and not the text', () => {
    writeFileSync(join(dir, 'spec.config.json'), '{\n  "answer_mode": "human",\n  "key": "sk-live-abcdef" bad\n}');
    const r = checkConfig({ cwd: dir });
    expect(r.ok).toBe(false);
    expect(r.found).toMatch(/line 3, column \d+/);
    expect(JSON.stringify(r)).not.toContain('sk-live');
    writeFileSync(join(dir, 'spec.config.json'), '{"answer_mode":"human"}');
    expect(checkConfig({ cwd: dir }).ok).toBe(true);
    rmSync(join(dir, 'spec.config.json'));
    expect(checkConfig({ cwd: dir }).ok).toBe(true);
  });
  // R: FR-1204
  it('runs all seven checks in the documented order even when several fail', async () => {
    writeFileSync(join(dir, 'spec.config.json'), '{');
    const rs = await runChecks({ cwd: dir, dests: ['spec.config.json'], nodeVersion: '16.0.0', exec: exec({ git: { code: 128 }, npm: { code: 127 }, 'npm.cmd': { code: 127 } }) });
    expect(rs.map((r) => r.id)).toEqual(CHECK_ORDER);
    expect(rs.filter((r) => !r.ok).map((r) => r.id)).toEqual(['node', 'git', 'npm', 'package.json', 'config']);
  });
});

describe('every failure says what, why and the one fix, with no stack trace (spec 012 FR-1205)', () => {
  const SAMPLES = {
    node: { found: '18.1.0', needs: '>=20' }, git: {}, 'git-missing': {}, npm: {}, writable: { dir: '/some/dir' },
    'package.json-missing': {}, 'manifest-none': {}, 'package-incomplete': { file: 'docs/GUIDE.md' }, 'manifest-bad': { found: '.spec-install.json is not valid JSON.' }, 'file-missing': { path: 'docs/a.md' }, 'package.json-invalid': { at: 'line 2, column 5' }, links: { file: 'docs/a.md', link: 'docs' }, config: { at: 'line 1, column 2: expected a value' },
  };
  // R: FR-1205
  it('has a sample for every message, so a new message cannot slip past this walk', () => {
    expect(Object.keys(SAMPLES).sort()).toEqual(Object.keys(MESSAGES).sort());
  });
  // R: FR-1205
  it('walks every message: three parts, at most three lines, a fix that starts with Fix:, no stack and no empty part', () => {
    for (const [key, make] of Object.entries(MESSAGES)) {
      const m = make(SAMPLES[key]);
      for (const part of ['found', 'why', 'fix', 'risk']) expect(typeof m[part] === 'string' && m[part].trim().length > 0, `${key}.${part}`).toBe(true);
      expect(m.fix, key).toMatch(/^Fix: /);
      const text = formatFailure({ id: key, ...m });
      expect(text.split('\n').length, key).toBeLessThanOrEqual(3);
      expect(text, key).not.toMatch(/\n\s+at .*[(:]\d+|Error:|node:internal|\.mjs:\d+/);
    }
  });
  // R: FR-1205
  it('a passing check is one line', () => {
    expect(formatCheck(checkNode({ nodeVersion: '24.0.0' })).split('\n')).toHaveLength(1);
  });
});
