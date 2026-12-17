import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { mkdtempSync, rmSync, readFileSync, writeFileSync, mkdirSync, symlinkSync, chmodSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const REPO = join(dirname(fileURLToPath(import.meta.url)), '..');
const pkg = JSON.parse(readFileSync(join(REPO, 'package.json'), 'utf8'));
let dir;
beforeEach(() => { dir = mkdtempSync(join(tmpdir(), 'spec-install-bin-')); });
afterEach(() => { rmSync(dir, { recursive: true, force: true }); });

describe('the one command reaches the installer (spec 012 FR-1200, FR-1225)', () => {
  // R: FR-1200
  it('points the bin named like the package at kit/install.mjs and says which Node it needs', () => {
    expect(pkg.bin['spec-driven-delivery']).toBe('kit/install.mjs');
    expect(pkg.engines.node).toBe('>=20');
  });

  // R: FR-1225
  it('leaves spec-kit pointing at kit/init.mjs, so running init directly still does what it did', () => {
    expect(pkg.bin['spec-kit']).toBe('kit/init.mjs');
  });

  // R: FR-1200
  it('npx, given only the package and the word install, runs the bin named like the unscoped package (a packed package with this package\'s own bin names, from an empty cache)', () => {
    // npx --yes github:VallarianConsulting/spec-driven-delivery install picks ONE of the four bins; npm chooses the one whose name equals the
    // package name without its scope. This proves that rule with the real bin names, offline: a fixture package carries the same keys
    // and each bin prints its own key.
    const src = join(dir, 'pkg'); const run = join(dir, 'run'); const cache = join(dir, 'cache');
    for (const d of [src, run, cache]) mkdirSync(d);
    const bin = {};
    for (const key of Object.keys(pkg.bin)) { bin[key] = `${key}.mjs`; writeFileSync(join(src, `${key}.mjs`), `#!/usr/bin/env node\nconsole.log('BIN ${key} ' + process.argv.slice(2).join(' '));\n`); chmodSync(join(src, `${key}.mjs`), 0o755); }
    writeFileSync(join(src, 'package.json'), JSON.stringify({ name: pkg.name, version: '9.9.9', type: 'module', bin }));
    const env = { ...process.env, npm_config_cache: cache, npm_config_update_notifier: 'false', npm_config_fund: 'false', npm_config_audit: 'false' };
    const packed = spawnSync('npm', ['pack', '--silent', '--pack-destination', dir], { cwd: src, env, encoding: 'utf8' });
    expect(packed.status, packed.stderr).toBe(0);
    const tgz = join(dir, packed.stdout.trim().split('\n').pop());
    const r = spawnSync('npx', ['--yes', `file:${tgz}`, 'install'], { cwd: run, env, encoding: 'utf8' });
    expect(r.status, r.stderr).toBe(0);
    expect(r.stdout.trim()).toBe('BIN spec-driven-delivery install');
  });

  // R: FR-1200
  it('kit/install.mjs runs when invoked through a symlinked path, and the word install is optional', () => {
    const link = join(dir, 'sdd');
    symlinkSync(REPO, link);
    const team = join(dir, 'team'); mkdirSync(team);
    for (const args of [['--help'], ['install', '--help']]) {
      const r = spawnSync(process.execPath, [join(link, 'kit/install.mjs'), ...args], { cwd: team, encoding: 'utf8' });
      expect(r.status, r.stderr).toBe(0);
      expect(r.stdout).toMatch(/usage: .*install/);
    }
  });
});
