import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { rmSync, writeFileSync, readFileSync, existsSync, mkdirSync, symlinkSync, unlinkSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { join } from 'node:path';
import { main } from '../src/discover/spec-cli.mjs';
import { refusal, allowedFiles } from '../kit/uninstall.mjs';
import { tmp, standIn, install, goodFolder } from './helpers/install-fixture.mjs';

let dir;
beforeEach(() => { dir = tmp(); });
afterEach(() => { rmSync(dir, { recursive: true, force: true }); });
const sha = (t) => createHash('sha256').update(t).digest('hex');
const uninstall = async (flags = ['--yes'], opts = {}) => { const out = []; const err = []; const code = await main(['uninstall', ...flags], { cwd: dir, out: (s) => out.push(String(s)), err: (s) => err.push(String(s)), checkExec: standIn(), ask: async () => 'y', ...opts }); return { code, out: out.join('\n'), err: err.join('\n') }; };
const installed = async () => { goodFolder(dir); expect((await install([], { cwd: dir })).code).toBe(0); };

describe('the allowlist comes from code, and the record can only narrow it (spec 012 FR-1216)', () => {
  // R: FR-1216
  it('a record that lists a file the installer cannot write is refused, even with that file\'s real hash: .env, src/app.js, the team\'s docs', async () => {
    await installed();
    mkdirSync(join(dir, 'src')); writeFileSync(join(dir, '.env'), 'SECRET=1'); writeFileSync(join(dir, 'src/app.js'), 'x'); writeFileSync(join(dir, 'docs/mine.md'), 'mine');
    const m = JSON.parse(readFileSync(join(dir, '.spec-install.json'), 'utf8'));
    for (const [p, t] of [['.env', 'SECRET=1'], ['src/app.js', 'x'], ['docs/mine.md', 'mine'], ['scripts/their-own.sh', 'echo']]) { if (p.startsWith('scripts')) writeFileSync(join(dir, p), t); m.files.push({ path: p, sha256: sha(t) }); }
    m.directories.push('src', 'docs');
    writeFileSync(join(dir, '.spec-install.json'), JSON.stringify(m));
    const r = await uninstall();
    expect(r.code).toBe(0);
    for (const p of ['.env', 'src/app.js', 'docs/mine.md', 'scripts/their-own.sh']) { expect(existsSync(join(dir, p)), p).toBe(true); expect(r.out, p).toMatch(new RegExp(`refuse {2}${p.replace(/[.]/g, '\\.')} `)); }
    expect(r.out).toMatch(/not a file this installer can write/);
    expect(existsSync(join(dir, 'src'))).toBe(true);
    expect(existsSync(join(dir, 'spec.config.json'))).toBe(false); // what the installer did write still goes
  });
  // R: FR-1216
  it('the set is exactly the files the installer can write, and a path in another letter case is not in it', async () => {
    const a = allowedFiles();
    for (const f of ['spec.config.json', 'scripts/spec.mjs', 'docs/GUIDE.md', 'docs/SIGN-IN.md', '.github/workflows/trace.yml']) expect(a.has(f), f).toBe(true);
    expect(a.has('.env')).toBe(false);
    await installed();
    const m = JSON.parse(readFileSync(join(dir, '.spec-install.json'), 'utf8'));
    writeFileSync(join(dir, 'DOCS-X'), 'y');
    m.files.push({ path: 'DOCS/GUIDE.md', sha256: sha('anything') });
    writeFileSync(join(dir, '.spec-install.json'), JSON.stringify(m));
    expect((await uninstall()).out).toMatch(/refuse {2}DOCS\/GUIDE\.md/);
  });
  // R: FR-1216
  it('a record can narrow it: a file left out of the record is not removed even though the installer could have written it', async () => {
    await installed();
    const m = JSON.parse(readFileSync(join(dir, '.spec-install.json'), 'utf8'));
    m.files = m.files.filter((f) => f.path !== 'docs/spec-model.md');
    writeFileSync(join(dir, '.spec-install.json'), JSON.stringify(m));
    await uninstall();
    expect(existsSync(join(dir, 'docs/spec-model.md'))).toBe(true);
  });
});

describe('a protected folder is protected at every depth, in any letter case (spec 012 FR-1216)', () => {
  // R: FR-1216
  it('refuses .GIT/, Specs/, pkg/.git/, a/node_modules/, GIT~1 and trailing dots, case-folded, with no allowlist at all', () => {
    for (const p of ['.GIT/config', 'Specs/001/spec.md', 'SPECS/x', 'pkg/.git/HEAD', 'a/node_modules/x/index.js', 'a/NODE_MODULES/x', 'GIT~1/config', 'docs/Report/x', 'REPORT/a', 'specs./x', '.git./config', 'specs /x', 'a/b/.GiT/c', 'Package.json', 'PACKAGE-LOCK.JSON', '.SPEC-INSTALL.JSON']) {
      expect(refusal(dir, p, null), p).toMatch(/yours|not a kit file/);
    }
    for (const p of ['', '/etc/passwd', 'C:\\x', '../x', 'a/../../x', 'a\\..\\x', 'a/./b']) expect(refusal(dir, p, null), JSON.stringify(p)).toBeTruthy();
    for (const p of ['docs/GUIDE.md', 'scripts/spec.mjs', '.github/workflows/trace.yml']) expect(refusal(dir, p, null), p).toBeNull();
  });
});

describe('the file is looked at again just before each unlink (spec 012 FR-1216)', () => {
  // R: FR-1216
  it('a file swapped for a link after the plan is kept, and the link\'s target is untouched', async () => {
    await installed();
    const outside = tmp('spec-allow-out-'); writeFileSync(join(outside, 'precious'), 'precious');
    try {
      const r = await uninstall(['--yes'], { uninstallHooks: { beforeRemove: (p, rel) => { if (rel === 'docs/spec-model.md') { unlinkSync(p); symlinkSync(join(outside, 'precious'), p); } } } });
      expect(readFileSync(join(outside, 'precious'), 'utf8')).toBe('precious');
      expect(r.err).toMatch(/kept docs\/spec-model\.md: it changed while the uninstall ran/);
      expect(existsSync(join(dir, 'scripts/spec.mjs'))).toBe(false);
    } finally { rmSync(outside, { recursive: true, force: true }); }
  });
  // R: FR-1216
  it('a file whose content changed after the plan is kept', async () => {
    await installed();
    const r = await uninstall(['--yes'], { uninstallHooks: { beforeRemove: (p, rel) => { if (rel === 'docs/spec-model.md') writeFileSync(p, 'edited in the meantime'); } } });
    expect(readFileSync(join(dir, 'docs/spec-model.md'), 'utf8')).toBe('edited in the meantime');
    expect(r.err).toMatch(/changed while the uninstall ran/);
  });
});
