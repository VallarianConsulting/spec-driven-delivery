import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { rmSync, writeFileSync, readFileSync, existsSync, mkdirSync, symlinkSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { join } from 'node:path';
import { plannedFiles } from '../kit/init.mjs';
import { CARRIED } from '../kit/install.mjs';
import { OWN_PACKAGE } from '../kit/checks.mjs';
import { tmp, standIn, install, goodFolder } from './helpers/install-fixture.mjs';

let dir;
beforeEach(() => { dir = tmp(); });
afterEach(() => { rmSync(dir, { recursive: true, force: true }); });
const sha = (p) => createHash('sha256').update(readFileSync(p)).digest('hex');
const manifest = () => JSON.parse(readFileSync(join(dir, '.spec-install.json'), 'utf8'));

describe('the manifest records what the install wrote (spec 012 FR-1209)', () => {
  // R: FR-1209
  it('lists each file the install wrote with the SHA-256 of its content, the installed version and that the install added the dependency', async () => {
    goodFolder(dir);
    expect((await install([], { cwd: dir })).code).toBe(0);
    const m = manifest();
    expect(m.version).toBe(OWN_PACKAGE.version);
    expect(m.addedDependency).toBe(true);
    expect(m.files.map((f) => f.path).sort()).toEqual([...plannedFiles(), ...CARRIED].sort());
    for (const f of m.files) { expect(f.sha256, f.path).toMatch(/^[0-9a-f]{64}$/); expect(f.sha256, f.path).toBe(sha(join(dir, f.path))); }
    expect(m.files.some((f) => f.path === '.spec-install.json')).toBe(false);
  });
  // R: FR-1209
  it('says addedDependency false when the dependency was already there', async () => {
    goodFolder(dir, { name: 'x', devDependencies: { '@vallarian/spec-driven-delivery': '^0.1.0' } });
    await install([], { cwd: dir });
    expect(manifest().addedDependency).toBe(false);
  });
  // R: FR-1209
  it('a second run keeps the first run\'s record: an edited file keeps the hash it had when written, and addedDependency stays true', async () => {
    goodFolder(dir);
    await install([], { cwd: dir });
    const first = manifest();
    writeFileSync(join(dir, 'spec.config.json'), '{"mine":true}');
    await install([], { cwd: dir });
    const second = manifest();
    expect(second.addedDependency).toBe(true);
    expect(second.files.find((f) => f.path === 'spec.config.json').sha256).toBe(first.files.find((f) => f.path === 'spec.config.json').sha256);
    expect(second.files.find((f) => f.path === 'spec.config.json').sha256).not.toBe(sha(join(dir, 'spec.config.json')));
  });
  // R: FR-1209
  it('--force records the new content; a file the team already had is never listed as the install\'s', async () => {
    goodFolder(dir);
    writeFileSync(join(dir, 'docs-mine.md'), 'x');
    mkdirSync(join(dir, 'docs')); writeFileSync(join(dir, 'docs/spec-model.md'), 'the team\'s own text');
    await install([], { cwd: dir });
    expect(manifest().files.some((f) => f.path === 'docs/spec-model.md')).toBe(false);
    await install(['--force'], { cwd: dir });
    const f = manifest().files.find((x) => x.path === 'docs/spec-model.md');
    expect(f.sha256).toBe(sha(join(dir, 'docs/spec-model.md')));
  });
  // R: FR-1209
  it('records the directories the install created, so an uninstall can remove only those', async () => {
    goodFolder(dir);
    mkdirSync(join(dir, 'docs'));
    await install([], { cwd: dir });
    const d = manifest().directories;
    expect(d).toEqual(expect.arrayContaining(['.claude', '.claude/skills', '.claude/skills/spec', 'scripts', '.github/workflows']));
    expect(d).not.toContain('docs');
  });
  // R: FR-1209
  it('holds no secret and no absolute path, whatever is in the environment or the folder name', async () => {
    goodFolder(dir);
    process.env.SPEC_TEST_MANIFEST_CANARY = 'sk-canary-manifest-0123456789';
    try { await install([], { cwd: dir }); } finally { delete process.env.SPEC_TEST_MANIFEST_CANARY; }
    const text = readFileSync(join(dir, '.spec-install.json'), 'utf8');
    expect(text).not.toContain('canary');
    expect(text).not.toContain(dir);
    expect(text).not.toContain(process.env.HOME || '/home');
    expect(text).not.toMatch(/"\/|[A-Za-z]:\\\\|\\\\\\\\|\.\.\//);
    for (const k of Object.keys(manifest())) expect(['schema', 'version', 'addedDependency', 'files', 'directories']).toContain(k);
  });
  // R: FR-1209
  it('is not written by a dry run or a failed install, and is never written through a link', async () => {
    goodFolder(dir);
    await install(['--dry-run'], { cwd: dir });
    expect(existsSync(join(dir, '.spec-install.json'))).toBe(false);
    await install([], { cwd: dir, exec: standIn({ npmFails: 'ENOTFOUND' }) });
    expect(existsSync(join(dir, '.spec-install.json'))).toBe(false);
    const out = tmp('spec-install-out-');
    try {
      symlinkSync(join(out, 'target'), join(dir, '.spec-install.json'));
      const r = await install([], { cwd: dir });
      expect(r.code).toBe(2);
      expect(r.out).toMatch(/\.spec-install\.json/);
      expect(existsSync(join(out, 'target'))).toBe(false);
    } finally { rmSync(out, { recursive: true, force: true }); }
  });
});
