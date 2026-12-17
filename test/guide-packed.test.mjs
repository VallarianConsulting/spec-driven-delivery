import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, rmSync, readFileSync, existsSync, mkdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { standIn, goodFolder } from './helpers/install-fixture.mjs';

const REPO = join(dirname(fileURLToPath(import.meta.url)), '..');
let work; let tgz; let listing; let unpacked;
beforeAll(() => {
  work = mkdtempSync(join(tmpdir(), 'guide-packed-'));
  const env = { ...process.env, npm_config_update_notifier: 'false', npm_config_fund: 'false', npm_config_audit: 'false' };
  const r = spawnSync('npm', ['pack', '--silent', '--pack-destination', work], { cwd: REPO, env, encoding: 'utf8' });
  expect(r.status, r.stderr).toBe(0);
  tgz = join(work, r.stdout.trim().split('\n').pop());
  listing = spawnSync('tar', ['-tzf', tgz], { encoding: 'utf8' }).stdout.split('\n').filter(Boolean).map((f) => f.replace(/^package\//, ''));
  unpacked = join(work, 'unpacked'); mkdirSync(unpacked);
  expect(spawnSync('tar', ['-xzf', tgz, '-C', unpacked, '--strip-components=1']).status).toBe(0);
}, 120000);
afterAll(() => { rmSync(work, { recursive: true, force: true }); });

describe('the package ships the guide (spec 012 FR-1223)', () => {
  // R: FR-1223
  it('package.json files names the guide, and a real npm pack of this repo contains it, the installer and every template', () => {
    const files = JSON.parse(readFileSync(join(REPO, 'package.json'), 'utf8')).files;
    expect(files).toContain('docs/GUIDE.md');
    expect(listing).toContain('docs/GUIDE.md');
    for (const f of ['kit/install.mjs', 'kit/init.mjs', 'kit/checks.mjs', 'kit/manifest.mjs', 'kit/uninstall.mjs', 'kit/guard.mjs', 'kit/templates/SKILL.md', 'kit/templates/spec.config.json', 'kit/templates/trace.yml', 'src/auth/door.mjs', 'src/dashboard/public/signin.html']) expect(listing, f).toContain(f);
  });
  // R: FR-1223
  it('carries the pages the guide points to, so the install can copy them', () => {
    for (const f of ['docs/CONNECT-LINEAR.md', 'docs/CONNECT-GITHUB.md', 'docs/SIGN-IN.md']) expect(listing, f).toContain(f);
  });
  // R: FR-1223
  it('the packed copy is the guide of this version, byte for byte', () => {
    expect(readFileSync(join(unpacked, 'docs/GUIDE.md'))).toEqual(readFileSync(join(REPO, 'docs/GUIDE.md')));
  });
  // R: FR-1223
  it('ships nothing that is ours alone: no specs folder, no tests, no node_modules, no state or settings of this repo', () => {
    expect(listing.filter((f) => /^(specs|test|node_modules|\.git|\.claude|\.specify)\//.test(f))).toEqual([]);
    expect(listing).not.toContain('spec.config.json');
  });
  // R: FR-1223
  it('an install run from the packed copy writes the guide from it, and the copy is the same one a team gets', async () => {
    const team = join(work, 'team'); mkdirSync(team); goodFolder(team);
    const { main } = await import(pathToFileURL(join(unpacked, 'kit/install.mjs')).href);
    const out = []; const err = [];
    const code = await main(['install'], { cwd: team, exec: standIn(), out: (s) => out.push(s), err: (s) => err.push(s) });
    expect(code, err.join('\n')).toBe(0);
    expect(readFileSync(join(team, 'docs/GUIDE.md'))).toEqual(readFileSync(join(unpacked, 'docs/GUIDE.md')));
    expect(existsSync(join(team, 'docs/CONNECT-GITHUB.md'))).toBe(true);
    expect(out.join('\n')).toContain('Next steps');
  });
  // R: FR-1223
  it('fails loudly if the guide is missing from a packed copy: the install does not write a half set', async () => {
    const broken = join(work, 'broken'); mkdirSync(broken);
    expect(spawnSync('tar', ['-xzf', tgz, '-C', broken, '--strip-components=1', '--exclude=package/docs/GUIDE.md']).status).toBe(0);
    expect(existsSync(join(broken, 'docs/GUIDE.md'))).toBe(false);
    const team = join(work, 'team2'); mkdirSync(team); goodFolder(team);
    const { main } = await import(pathToFileURL(join(broken, 'kit/install.mjs')).href + '?broken');
    const err = [];
    const code = await main(['install'], { cwd: team, exec: standIn(), out: () => {}, err: (s) => err.push(s) });
    expect(code).toBe(2);
    expect(err.join('\n')).toMatch(/docs\/GUIDE\.md/);
    expect(existsSync(join(team, 'spec.config.json'))).toBe(false);
  });
});
