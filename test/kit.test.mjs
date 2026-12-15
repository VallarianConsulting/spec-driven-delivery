// R: FR-644
// R: FR-645
// R: FR-646
// R: FR-650
// The install kit, run from a temp dir. Assumes nothing of the vendor.
import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { mkdtempSync, rmSync, readFileSync, writeFileSync, readdirSync, statSync, existsSync, symlinkSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { init } from '../kit/init.mjs';

let dir;
beforeEach(() => { dir = mkdtempSync(join(tmpdir(), 'spec-kit-')); });
afterEach(() => { rmSync(dir, { recursive: true, force: true }); });

function walk(d) {
  return readdirSync(d).flatMap((n) => {
    const p = join(d, n);
    return statSync(p).isDirectory() ? walk(p) : [p];
  });
}

describe('kit init (FR-644)', () => {
  it('writes config, CLI entry, skill, MCP snippets and trace workflow', () => {
    const r = init({ cwd: dir });
    const cfg = JSON.parse(readFileSync(join(dir, 'spec.config.json'), 'utf8'));
    expect(cfg.answer_mode).toBe('human');
    expect(cfg.model).toBeUndefined();
    for (const f of ['scripts/spec.mjs', '.claude/skills/spec/SKILL.md', '.github/workflows/trace.yml', '.mcp.json']) {
      expect(existsSync(join(dir, f)), f).toBe(true);
    }
    expect(readFileSync(join(dir, '.claude/skills/spec/SKILL.md'), 'utf8')).toMatch(/^---\nname: spec/);
    const snippets = readFileSync(join(dir, 'docs/spec-mcp.md'), 'utf8');
    expect(snippets).toMatch(/Claude Code/);
    expect(snippets).toMatch(/Cursor/);
    expect(r.written.length).toBeGreaterThan(4);
  });

  it('does not overwrite an existing file unless forced', () => {
    writeFileSync(join(dir, 'spec.config.json'), '{"mine":true}');
    const r = init({ cwd: dir });
    expect(JSON.parse(readFileSync(join(dir, 'spec.config.json'), 'utf8'))).toEqual({ mine: true });
    expect(r.skipped).toContain('spec.config.json');
    init({ cwd: dir, force: true });
    expect(JSON.parse(readFileSync(join(dir, 'spec.config.json'), 'utf8')).answer_mode).toBe('human');
  });
});

describe('kit assumes nothing of ours (FR-645)', () => {
  // OFF state: no internal names anywhere in what the kit writes.
  it('output contains no internal names', () => {
    init({ cwd: dir });
    const bad = /mithra|kira|beelink|vikon|superk|100\.\d|vallaryn|basement/i;
    for (const f of walk(dir)) {
      const t = readFileSync(f, 'utf8');
      expect(t.match(bad), `${f} mentions an internal name`).toBeNull();
    }
  });
});

describe('BYO model docs (FR-646)', () => {
  it('documents Fable default, any provider, SPEC_ keys and SPEC_BASE_URL / SPEC_KEY_HOSTS', () => {
    init({ cwd: dir });
    const t = readFileSync(join(dir, 'docs/spec-model.md'), 'utf8');
    expect(t).toMatch(/Fable/);
    expect(t).toMatch(/SPEC_BASE_URL/);
    expect(t).toMatch(/SPEC_KEY_HOSTS/);
    expect(t).toMatch(/SPEC_[A-Z_]*KEY/);
    expect(t).toMatch(/any provider/i);
  });
});

describe('the kit never fetches from the registry at run time (FR-650)', () => {
  // R: FR-650
  it('no rendered file has a bare `npx <name>` without --no-install, and the package is named by its scoped name', () => {
    init({ cwd: dir });
    for (const f of walk(dir)) {
      const t = readFileSync(f, 'utf8');
      for (const m of t.matchAll(/\bnpx\s+(\S+)/g)) {
        expect(m[1], `${f}: bare npx ${m[1]}`).toBe('--no-install');
      }
      expect(t, f).not.toMatch(/(^|[^/\w-])spec-driven-delivery/m);
    }
    const trace = readFileSync(join(dir, '.github/workflows/trace.yml'), 'utf8');
    expect(trace).toMatch(/node_modules\/@vallarian\/spec-driven-delivery\/scripts\/trace\/collect\.mjs/);
    expect(readFileSync(join(dir, 'scripts/spec.mjs'), 'utf8')).toMatch(/@vallarian\/spec-driven-delivery\/cli/);
  });
});

describe('the kit does not follow symlinks (FR-656)', () => {
  // R: FR-656
  it('never writes through a symlinked file, even when forced', () => {
    const out = mkdtempSync(join(tmpdir(), 'spec-kit-out-'));
    try {
      writeFileSync(join(out, 'target'), 'precious');
      symlinkSync(join(out, 'target'), join(dir, 'spec.config.json'));
      for (const force of [false, true]) {
        const r = init({ cwd: dir, force });
        expect(readFileSync(join(out, 'target'), 'utf8')).toBe('precious');
        expect(r.skipped).toContain('spec.config.json');
      }
    } finally { rmSync(out, { recursive: true, force: true }); }
  });
  it('never writes through a symlinked directory', () => {
    const out = mkdtempSync(join(tmpdir(), 'spec-kit-out-'));
    try {
      symlinkSync(out, join(dir, '.claude'));
      init({ cwd: dir, force: true });
      expect(readdirSync(out)).toEqual([]);
    } finally { rmSync(out, { recursive: true, force: true }); }
  });
});
