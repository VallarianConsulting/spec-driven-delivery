import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { rmSync, writeFileSync, readFileSync, existsSync, mkdirSync, symlinkSync, readdirSync, copyFileSync } from 'node:fs';
import { join } from 'node:path';
import { main } from '../src/discover/spec-cli.mjs';
import { tmp, snapshot, standIn, install, goodFolder } from './helpers/install-fixture.mjs';

let dir;
beforeEach(() => { dir = tmp(); });
afterEach(() => { rmSync(dir, { recursive: true, force: true }); });
const KEY = '@vallarian/spec-driven-delivery';
const pj = () => JSON.parse(readFileSync(join(dir, 'package.json'), 'utf8'));
const manifest = () => JSON.parse(readFileSync(join(dir, '.spec-install.json'), 'utf8'));
const uninstall = async (flags = ['--yes'], { answer = 'y', exec = standIn(), forcedBy = null } = {}) => {
  const out = []; const err = []; const asked = [];
  const code = await main(['uninstall', ...flags], { cwd: dir, out: (s) => out.push(s), err: (s) => err.push(s), checkExec: exec, ask: async (q) => { asked.push(q); return answer; }, forcedBy });
  return { code, out: out.join('\n'), err: err.join('\n'), asked, exec };
};
/** An installed repo with the team's own work in it. */
const installedWithWork = async () => {
  goodFolder(dir);
  mkdirSync(join(dir, 'specs/001-flowers'), { recursive: true }); writeFileSync(join(dir, 'specs/001-flowers/spec.md'), 'the team spec');
  mkdirSync(join(dir, 'report')); writeFileSync(join(dir, 'report/x.json'), '{}');
  mkdirSync(join(dir, 'docs')); writeFileSync(join(dir, 'docs/mine.md'), 'mine');
  writeFileSync(join(dir, 'notes.txt'), 'not in the manifest');
  expect((await install([], { cwd: dir })).code).toBe(0);
};

describe('spec uninstall removes what the install added and nothing else (spec 012 FR-1214 to FR-1216)', () => {
  // R: FR-1214
  it('prints each file it will remove and each it will keep, and asks for a yes before it removes anything', async () => {
    await installedWithWork();
    writeFileSync(join(dir, 'docs/spec-model.md'), 'edited by the team');
    const before = snapshot(dir);
    const r = await uninstall([], { answer: 'n' });
    expect(r.asked).toHaveLength(1);
    expect(r.out).toMatch(/^remove {2}spec\.config\.json$/m);
    expect(r.out).toMatch(/^keep {4}docs\/spec-model\.md \(you changed it/m);
    expect(r.code).toBe(0);
    expect(r.out).toMatch(/nothing was removed/i);
    expect(snapshot(dir)).toEqual(before); // answered no: untouched
    expect(r.exec.calls.some((c) => c.args[0] === 'uninstall')).toBe(false);
  });
  // R: FR-1214
  it('a yes removes; the question comes AFTER the plan', async () => {
    await installedWithWork();
    const r = await uninstall([], { answer: 'y' });
    expect(r.code).toBe(0);
    expect(r.asked).toHaveLength(1);
    expect(existsSync(join(dir, 'spec.config.json'))).toBe(false);
    expect(r.out.indexOf('remove  spec.config.json')).toBeLessThan(r.out.indexOf('Removed'));
  });
  // R: FR-1214
  it('anything but a yes is a no, and y, yes in any case are a yes', async () => {
    await installedWithWork();
    for (const a of ['', 'n', 'no', 'maybe', ' ']) { const r = await uninstall([], { answer: a }); expect(existsSync(join(dir, 'spec.config.json')), `answer ${JSON.stringify(a)}`).toBe(true); expect(r.code).toBe(0); }
    for (const a of ['y', 'yes', 'Y', ' YES ']) {
      rmSync(dir, { recursive: true, force: true }); dir = tmp(); await installedWithWork();
      await uninstall([], { answer: a });
      expect(existsSync(join(dir, 'spec.config.json')), `answer ${JSON.stringify(a)}`).toBe(false);
    }
  });
  // R: FR-1214
  it('--yes skips the question; --dry-run prints the plan, never asks, and removes nothing', async () => {
    await installedWithWork();
    const before = snapshot(dir);
    const dry = await uninstall(['--dry-run']);
    expect(dry.asked).toHaveLength(0);
    expect(dry.out).toMatch(/^remove {2}spec\.config\.json$/m);
    expect(snapshot(dir)).toEqual(before);
    expect(dry.exec.calls.some((c) => c.args[0] === 'uninstall')).toBe(false);
    const dryYes = await uninstall(['--dry-run', '--yes']);
    expect(snapshot(dir)).toEqual(before);
    expect(dryYes.code).toBe(0);
    const yes = await uninstall(['--yes']);
    expect(yes.asked).toHaveLength(0);
    expect(existsSync(join(dir, 'spec.config.json'))).toBe(false);
  });
  // R: FR-1215
  it('removes a manifest file only when its SHA-256 still equals the recorded one; an edited file is kept and named', async () => {
    await installedWithWork();
    writeFileSync(join(dir, 'docs/spec-model.md'), 'edited by the team');
    writeFileSync(join(dir, 'spec.config.json'), '{"answer_mode":"evidence","mine":1}\n');
    const r = await uninstall();
    expect(r.code).toBe(0);
    expect(readFileSync(join(dir, 'docs/spec-model.md'), 'utf8')).toBe('edited by the team');
    expect(readFileSync(join(dir, 'spec.config.json'), 'utf8')).toContain('"mine":1');
    expect(r.out).toMatch(/keep {4}docs\/spec-model\.md/);
    expect(r.out).toMatch(/keep {4}spec\.config\.json/);
    expect(r.out).toMatch(/delete (it|them) yourself or run `spec uninstall --discard-edits`/);
    for (const f of ['scripts/spec.mjs', '.mcp.json', 'docs/GUIDE.md', '.github/workflows/trace.yml']) expect(existsSync(join(dir, f)), f).toBe(false);
  });
  // R: FR-1215
  it('--discard-edits removes a file the team edited too', async () => {
    await installedWithWork();
    writeFileSync(join(dir, 'docs/spec-model.md'), 'edited by the team');
    const r = await uninstall(['--yes', '--discard-edits']);
    expect(r.code).toBe(0);
    expect(existsSync(join(dir, 'docs/spec-model.md'))).toBe(false);
  });
  // R: FR-1215
  it('the record keeps the files it left, so a later uninstall can finish; with nothing left the record goes too', async () => {
    await installedWithWork();
    writeFileSync(join(dir, 'docs/spec-model.md'), 'edited by the team');
    await uninstall();
    expect(manifest().files.map((f) => f.path)).toEqual(['docs/spec-model.md']);
    rmSync(join(dir, 'docs/spec-model.md'));
    const again = await uninstall();
    expect(again.code).toBe(0);
    expect(existsSync(join(dir, '.spec-install.json'))).toBe(false);
  });
  // R: FR-1216
  it('never removes or changes specs/, report/, anything not in the manifest, the git folder or the team\'s own docs', async () => {
    await installedWithWork();
    mkdirSync(join(dir, '.git')); writeFileSync(join(dir, '.git/HEAD'), 'ref: refs/heads/main\n');
    const keep = ['specs', 'report', 'docs/mine.md', 'notes.txt', '.git'];
    const mark = (s) => Object.fromEntries(Object.entries(s).filter(([k]) => keep.some((p) => k === p || k.startsWith(`${p}/`))));
    const before = mark(snapshot(dir));
    await uninstall(['--yes', '--discard-edits']);
    expect(mark(snapshot(dir))).toEqual(before);
  });
  // R: FR-1216
  it('removes the dev dependency only when the manifest says the install added it', async () => {
    await installedWithWork();
    expect(manifest().addedDependency).toBe(true);
    const r = await uninstall();
    expect(r.exec.calls.find((c) => c.args[0] === 'uninstall').args).toEqual(['uninstall', KEY]);
    expect(pj().devDependencies?.[KEY]).toBeUndefined();
    expect(pj().name).toBe('team-app');
    // a team that already had the dependency keeps it
    rmSync(dir, { recursive: true, force: true }); dir = tmp();
    goodFolder(dir, { name: 'x', devDependencies: { [KEY]: '^0.1.0' } });
    await install([], { cwd: dir });
    expect(manifest().addedDependency).toBe(false);
    const r2 = await uninstall();
    expect(r2.code).toBe(0);
    expect(r2.exec.calls.some((c) => c.args[0] === 'uninstall')).toBe(false);
    expect(pj().devDependencies[KEY]).toBe('^0.1.0');
  });
  // R: FR-1216
  it('removes only the folders the install made, and only when they are empty now', async () => {
    await installedWithWork();
    writeFileSync(join(dir, 'scripts/their-own.sh'), 'echo');
    await uninstall(['--yes', '--discard-edits']);
    expect(existsSync(join(dir, 'scripts/their-own.sh'))).toBe(true); // a folder with the team's file in it stays
    expect(existsSync(join(dir, '.claude'))).toBe(false);
    expect(existsSync(join(dir, '.github'))).toBe(false);
    expect(existsSync(join(dir, 'docs/mine.md'))).toBe(true);
    expect(existsSync(join(dir, 'docs'))).toBe(true); // it was the team's folder before the install
  });
  // R: FR-1216
  it('the manifest is an allowlist the uninstall does not trust blindly: a path that is absolute, climbs out, or names specs, report, git or package.json is refused', async () => {
    await installedWithWork();
    const outside = tmp('spec-uninstall-out-'); writeFileSync(join(outside, 'precious'), 'precious');
    try {
      const m = manifest();
      const bad = ['../' + outside.split('/').pop() + '/precious', join(outside, 'precious'), 'specs/001-flowers/spec.md', 'report/x.json', '.git/HEAD', 'package.json', 'docs/../notes.txt'];
      writeFileSync(join(dir, '.git-HEAD-marker'), 'x');
      mkdirSync(join(dir, '.git'), { recursive: true }); writeFileSync(join(dir, '.git/HEAD'), 'ref');
      const sha = (await import('node:crypto')).createHash;
      for (const p of bad) { let content = null; try { content = readFileSync(join(dir, p)); } catch { content = Buffer.from('precious'); } m.files.push({ path: p, sha256: sha('sha256').update(content).digest('hex') }); }
      writeFileSync(join(dir, '.spec-install.json'), JSON.stringify(m));
      const before = { specs: readFileSync(join(dir, 'specs/001-flowers/spec.md'), 'utf8'), pkg: readFileSync(join(dir, 'package.json'), 'utf8'), notes: readFileSync(join(dir, 'notes.txt'), 'utf8') };
      const r = await uninstall();
      expect(readFileSync(join(outside, 'precious'), 'utf8')).toBe('precious');
      expect(readFileSync(join(dir, 'specs/001-flowers/spec.md'), 'utf8')).toBe(before.specs);
      expect(existsSync(join(dir, 'report/x.json'))).toBe(true);
      expect(existsSync(join(dir, '.git/HEAD'))).toBe(true);
      expect(readFileSync(join(dir, 'notes.txt'), 'utf8')).toBe(before.notes);
      expect(JSON.parse(readFileSync(join(dir, 'package.json'), 'utf8')).name).toBe('team-app');
      expect(r.out).toMatch(/refuse/i);
      expect(r.out.match(/^refuse/gm).length).toBe(bad.length);
    } finally { rmSync(outside, { recursive: true, force: true }); }
  });
  // R: FR-1216
  it('never follows a link: a manifest file swapped for a link to a file with the same content is kept and the target is untouched', async () => {
    await installedWithWork();
    const outside = tmp('spec-uninstall-out-');
    try {
      copyFileSync(join(dir, 'docs/spec-model.md'), join(outside, 'copy'));
      rmSync(join(dir, 'docs/spec-model.md')); symlinkSync(join(outside, 'copy'), join(dir, 'docs/spec-model.md'));
      const r = await uninstall();
      expect(existsSync(join(outside, 'copy'))).toBe(true);
      expect(r.out).toMatch(/keep {4}docs\/spec-model\.md \(it is a symbolic link/);
    } finally { rmSync(outside, { recursive: true, force: true }); }
  });
  // R: FR-1216
  it('refuses when it is reached as an agent (through the connector): it deletes files, so a person runs it', async () => {
    await installedWithWork();
    const before = snapshot(dir);
    const r = await uninstall(['--yes'], { forcedBy: 'agent' });
    expect(r.code).toBe(1);
    expect(r.err).toMatch(/person at a terminal/);
    expect(snapshot(dir)).toEqual(before);
  });
  // R: FR-1216
  it('a failed npm uninstall leaves every file in place and says npm failed', async () => {
    await installedWithWork();
    const before = snapshot(dir);
    const r = await uninstall(['--yes'], { exec: standIn({ npmInstall: () => ({ code: 1, stdout: '', stderr: 'npm error code EACCES\nnpm error permission denied, rmdir node_modules/x\n' }) }) });
    expect(r.code).toBe(1);
    expect(r.err).toMatch(/not this tool/);
    expect(snapshot(dir)).toEqual(before);
  });
});
