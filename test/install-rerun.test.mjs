import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { rmSync, writeFileSync, readFileSync, mkdirSync, symlinkSync } from 'node:fs';
import { join } from 'node:path';
import { init, plan, plannedFiles } from '../kit/init.mjs';
import { CARRIED } from '../kit/install.mjs';
import { tmp, snapshot, standIn, install, goodFolder } from './helpers/install-fixture.mjs';

let dir;
beforeEach(() => { dir = tmp(); });
afterEach(() => { rmSync(dir, { recursive: true, force: true }); });
const lines = (text, re) => text.split('\n').filter((l) => re.test(l));

describe('a second run keeps what the team changed (spec 012 FR-1208)', () => {
  // R: FR-1208
  it('keeps an edited file, says so on one line for that file, and finishes with exit 0', async () => {
    goodFolder(dir);
    expect((await install([], { cwd: dir })).code).toBe(0);
    writeFileSync(join(dir, 'spec.config.json'), '{"answer_mode":"evidence","mine":true}\n');
    const second = await install([], { cwd: dir });
    expect(second.code).toBe(0);
    expect(JSON.parse(readFileSync(join(dir, 'spec.config.json'), 'utf8')).mine).toBe(true);
    const kept = lines(second.out, /^kept {2}spec\.config\.json /);
    expect(kept).toHaveLength(1);
    expect(kept[0]).toMatch(/you have changed it/);
    expect(kept[0]).toMatch(/--force/);
    expect(second.out).not.toMatch(/^wrote /m);
    expect(second.exec.calls.some((c) => c.args[0] === 'install')).toBe(false); // the dependency is already there
  });
  // R: FR-1208
  it('says one line per kept file: every file it wrote before is named, edited or unchanged', async () => {
    goodFolder(dir);
    await install([], { cwd: dir });
    const second = await install([], { cwd: dir });
    const kept = lines(second.out, /^kept /);
    expect(kept.map((l) => l.split(/\s+/)[1]).sort()).toEqual([...plannedFiles(), ...CARRIED].sort());
    for (const l of kept) expect(l).toMatch(/unchanged/);
  });
  // R: FR-1208
  it('--force overwrites an edited file', async () => {
    goodFolder(dir);
    await install([], { cwd: dir });
    writeFileSync(join(dir, 'spec.config.json'), '{"mine":true}');
    const r = await install(['--force'], { cwd: dir });
    expect(r.code).toBe(0);
    expect(JSON.parse(readFileSync(join(dir, 'spec.config.json'), 'utf8')).answer_mode).toBe('human');
    expect(r.out).toMatch(/^wrote spec\.config\.json/m);
  });
});

describe('--dry-run (spec 012 FR-1208)', () => {
  // R: FR-1208
  it('prints every check result and every file it would write, and writes nothing at all', async () => {
    goodFolder(dir);
    const before = snapshot(dir);
    const r = await install(['--dry-run'], { cwd: dir });
    expect(r.code).toBe(0);
    for (const id of ['node', 'git', 'npm', 'writable', 'package.json', 'links', 'config']) expect(r.out).toMatch(new RegExp(`^ok   ${id.replace('.', '\\.')}:`, 'm'));
    for (const f of [...plannedFiles(), ...CARRIED]) expect(r.out).toMatch(new RegExp(`^would write ${f.replace(/\./g, '\\.')}$`, 'm'));
    expect(r.out).toMatch(/would run: npm install -D github:VallarianConsulting\/spec-driven-delivery/);
    expect(snapshot(dir)).toEqual(before);
    expect(r.exec.calls.some((c) => c.args[0] === 'install')).toBe(false);
  });
  // R: FR-1208
  it('on a folder that already has the kit it says which files it would keep', async () => {
    goodFolder(dir);
    await install([], { cwd: dir });
    writeFileSync(join(dir, 'docs/spec-model.md'), 'edited');
    const before = snapshot(dir);
    const r = await install(['--dry-run'], { cwd: dir });
    expect(r.code).toBe(0);
    expect(r.out).toMatch(/^would keep docs\/spec-model\.md \(you have changed it/m);
    expect(r.out).toMatch(/^would keep spec\.config\.json \(already there, unchanged/m);
    expect(snapshot(dir)).toEqual(before);
  });
  // R: FR-1208
  it('with a failed check it still prints the file list, and still exits 2 and writes nothing', async () => {
    const before = snapshot(dir);
    const r = await install(['--dry-run'], { cwd: dir, exec: standIn({ git: false }) });
    expect(r.code).toBe(2);
    expect(r.out).toMatch(/^FAIL git:/m);
    expect(r.out).toMatch(/^would write spec\.config\.json/m);
    expect(snapshot(dir)).toEqual(before);
  });
});

describe('init keeps its signature and result and adds a reason per kept file (spec 012 FR-1225)', () => {
  // R: FR-1225
  it('returns written and skipped as before, plus reasons that tell a file that exists from a link from a linked directory', () => {
    writeFileSync(join(dir, 'spec.config.json'), '{"mine":true}');
    const out = tmp('spec-install-out-');
    try {
      symlinkSync(join(out, 'x'), join(dir, '.mcp.json'));
      symlinkSync(out, join(dir, '.claude'));
      const r = init({ cwd: dir });
      expect(Object.keys(r).sort()).toEqual(['reasons', 'skipped', 'written']);
      expect(r.skipped).toEqual(expect.arrayContaining(['spec.config.json', '.mcp.json', '.claude/skills/spec/SKILL.md']));
      expect(r.reasons['spec.config.json']).toBe('exists');
      expect(r.reasons['.mcp.json']).toBe('symlink');
      expect(r.reasons['.claude/skills/spec/SKILL.md']).toBe('escapes');
      expect(r.written).toContain('scripts/spec.mjs');
    } finally { rmSync(out, { recursive: true, force: true }); }
  });
  // R: FR-1225
  it('plan() lists what init would do without writing: write, or keep with unchanged / edited / symlink', () => {
    mkdirSync(join(dir, 'docs'));
    writeFileSync(join(dir, 'docs/spec-model.md'), 'edited');
    const before = snapshot(dir);
    const p = plan({ cwd: dir });
    expect(snapshot(dir)).toEqual(before);
    expect(p.find((x) => x.dest === 'docs/spec-model.md')).toMatchObject({ action: 'keep', reason: 'edited' });
    expect(p.find((x) => x.dest === 'spec.config.json')).toMatchObject({ action: 'write' });
    expect(plan({ cwd: dir, force: true }).find((x) => x.dest === 'docs/spec-model.md')).toMatchObject({ action: 'write' });
    init({ cwd: dir, force: true });
    expect(plan({ cwd: dir }).every((x) => x.action === 'keep' && x.reason === 'unchanged')).toBe(true);
  });
});
