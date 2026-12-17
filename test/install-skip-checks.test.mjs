import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { rmSync, writeFileSync, readFileSync, existsSync, readdirSync, symlinkSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { jsonSchema } from '../src/config/definition.mjs';
import { validateConfig } from '../src/config/validate.mjs';
import { tmp, standIn, install, goodFolder } from './helpers/install-fixture.mjs';

const REPO = join(dirname(fileURLToPath(import.meta.url)), '..');
let dir;
beforeEach(() => { dir = tmp(); });
afterEach(() => { rmSync(dir, { recursive: true, force: true }); });

describe('--skip-checks is the one way past a wrong check (spec 012 FR-1213)', () => {
  // R: FR-1213
  it('gets past a failed check with a warning that says what could break, and the install carries on', async () => {
    goodFolder(dir);
    const r = await install(['--skip-checks'], { cwd: dir, exec: standIn({ git: false }), nodeVersion: '18.20.4' });
    expect(r.code).toBe(0);
    expect(r.out).toMatch(/^FAIL git:/m);
    const warns = r.all.split('\n').filter((l) => /^warning: skipped /.test(l));
    expect(warns).toHaveLength(2);
    expect(warns.find((l) => /node/.test(l))).toMatch(/What could break: the tool may fail with errors from inside it/);
    expect(warns.find((l) => /git/.test(l))).toMatch(/What could break: .*git repository/);
    expect(existsSync(join(dir, 'spec.config.json'))).toBe(true);
    expect(existsSync(join(dir, '.spec-install.json'))).toBe(true);
  });
  // R: FR-1213
  it('warns for each skipped problem and for nothing that passed', async () => {
    goodFolder(dir);
    const r = await install(['--skip-checks'], { cwd: dir });
    expect(r.code).toBe(0);
    expect(r.all).not.toMatch(/warning: skipped/);
  });
  // R: FR-1213
  it('is an argument only: no key of spec.config.json, no setting in the schema and no environment variable switches the checks off or on', async () => {
    writeFileSync(join(dir, 'spec.config.json'), JSON.stringify({ skip_checks: true, skipChecks: true, install: { skip_checks: true, checks: false } }));
    goodFolder(dir);
    process.env.SPEC_SKIP_CHECKS = '1';
    let r;
    try { r = await install([], { cwd: dir, exec: standIn({ git: false }) }); } finally { delete process.env.SPEC_SKIP_CHECKS; }
    expect(r.code).toBe(2);
    expect(r.out).toMatch(/^FAIL git:/m);
    expect(readdirSync(dir).sort()).toEqual(['package.json', 'spec.config.json']);
    // the settings definition has no such key, and the validator refuses one
    expect(JSON.stringify(jsonSchema())).not.toMatch(/skip.?check|checks/i);
    expect(validateConfig({ skip_checks: true }).length).toBeGreaterThan(0);
    // and the installer never reads the file for a switch (so a pull request cannot flip it)
    expect(readFileSync(join(REPO, 'kit/install.mjs'), 'utf8')).not.toMatch(/spec\.config|loadConfig|process\.env/);
  });
  // R: FR-1213
  it('the argument alone decides: without it a wrong Node stops the install, with it the install goes on', async () => {
    goodFolder(dir);
    expect((await install([], { cwd: dir, nodeVersion: '16.1.0' })).code).toBe(2);
    expect((await install(['--skip-checks'], { cwd: dir, nodeVersion: '16.1.0' })).code).toBe(0);
  });
});

describe('what a skipped check cannot undo (spec 012 FR-1206, FR-1208, FR-1213)', () => {
  // R: FR-1206
  it('a failed npm after skipped checks and no package.json leaves nothing behind: the package.json npm made is removed', async () => {
    const exec = standIn({ npmInstall: (args, cwd) => { writeFileSync(join(cwd, 'package.json'), '{}'); return { code: 1, stdout: '', stderr: 'npm error code ETIMEDOUT\n' }; } });
    const r = await install(['--skip-checks'], { cwd: dir, exec });
    expect(r.code).toBe(1);
    expect(readdirSync(dir)).toEqual([]);
  });
  // R: FR-1208
  it('--force --skip-checks still never writes through a symbolic link, and says why on that file\'s line', async () => {
    goodFolder(dir);
    const out = tmp('spec-install-out-');
    try {
      writeFileSync(join(out, 'target'), 'precious');
      symlinkSync(join(out, 'target'), join(dir, 'spec.config.json'));
      const r = await install(['--force', '--skip-checks'], { cwd: dir });
      expect(r.code).toBe(0);
      expect(readFileSync(join(out, 'target'), 'utf8')).toBe('precious');
      expect(r.out.split('\n').find((l) => /^kept {2}spec\.config\.json/.test(l))).toMatch(/symbolic link/);
    } finally { rmSync(out, { recursive: true, force: true }); }
  });
});
