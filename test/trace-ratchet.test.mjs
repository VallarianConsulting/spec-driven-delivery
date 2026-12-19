import { describe, it, expect } from 'vitest';
import { execFileSync, spawnSync } from 'node:child_process';
import { mkdtempSync, writeFileSync, mkdirSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

// VAL-1492 — the trace gate is a RATCHET. Base branches carry old debt (requirements
// with no test); a gate the base cannot pass teaches people to ignore it. So the
// collector, given --baseline <ref>, computes failures on the PR head AND on the merge
// base with the same code, and fails only on failures that are at head and absent at
// base, compared by a stable key (rule + file + id). Real git repos, the real collector.
//
// R: FR-004  — (d) 'a commit with no Task trailer still FAILS under the ratchet' (commit
//              failures belong to the PR's own commits, so they are new by nature)
// R: FR-006  — (a) 'a new FR with no test FAILS'; (b) 'a PR changing nothing in specs PASSES
//              with the old debt present'; (c) 'a PR adding a test for an old untested FR
//              PASSES and reports it cleared'; (e) trunk push: keyed like a PR, any NEW key fails (clear one + add one FAILS)

const REPO_ROOT = fileURLToPath(new URL('..', import.meta.url));
const COLLECTOR = join(REPO_ROOT, 'scripts', 'trace', 'collect.mjs');

const GIT_ENV = {
  ...process.env,
  GIT_AUTHOR_NAME: 'fixture', GIT_AUTHOR_EMAIL: 'fixture@local',
  GIT_COMMITTER_NAME: 'fixture', GIT_COMMITTER_EMAIL: 'fixture@local',
};
const git = (cwd, ...args) => execFileSync('git', ['-C', cwd, ...args], { encoding: 'utf8', env: GIT_ENV });
const write = (cwd, rel, text) => {
  const abs = join(cwd, rel);
  mkdirSync(join(abs, '..'), { recursive: true });
  writeFileSync(abs, text);
};
const commit = (cwd, msg) => { git(cwd, 'add', '-A'); git(cwd, 'commit', '-q', '-m', msg); };

const specWith = (frs) => [
  '---', 'paths:', '  - src/demo/', '---',
  '# Fixture spec', '', 'Status: APPROVED', '', '## Requirements',
  ...frs.map((n) => `- **FR-00${n}**: the fixture system does thing ${n}`),
].join('\n');
const tasksWith = (frs) => ['# Tasks', '', `- [ ] T-001 (${frs.map((n) => `FR-00${n}`).join(', ')}) fixture work`, ''].join('\n');
// The tag is assembled so the collector's scan of THIS file does not read the template as a tag.
const TAG = 'R' + ':';
const tag = (n) => `// ${TAG} FR-00${n}\nexport const ok${n} = true;\n`;

// main: a spec with FR-001..FR-003, only FR-001 tested. FR-002 and FR-003 are the OLD DEBT.
function baseRepo() {
  const dir = mkdtempSync(join(tmpdir(), 'trace-ratchet-'));
  git(dir, 'init', '--initial-branch=main', '-q');
  write(dir, 'specs/001-fixture/spec.md', specWith([1, 2, 3]));
  write(dir, 'specs/001-fixture/tasks.md', tasksWith([1, 2, 3]));
  write(dir, 'test/one.test.mjs', tag(1));
  write(dir, 'README.md', '# fixture\n');
  commit(dir, 'base with old debt\n\nTask: T-001');
  git(dir, 'checkout', '-q', '-b', 'pr');
  return dir;
}

function run(dir, baseline = 'main') {
  const out = join(dir, 'trace-result.json');
  const r = spawnSync('node', [COLLECTOR, '--repo', dir, '--base', 'main', '--head', 'pr', '--baseline', baseline, '--json-out', out], {
    encoding: 'utf8', timeout: 60000,
  });
  let json = null;
  try { json = JSON.parse(readFileSync(out, 'utf8')); } catch { /* collector did not write */ }
  return { status: r.status, stdout: r.stdout, stderr: r.stderr, json };
}

describe('VAL-1492 trace ratchet — new problems fail, old debt does not', () => {
  it('(a) a PR adding a new FR with no test FAILS, naming only the new failure', () => {
    const dir = baseRepo();
    write(dir, 'specs/001-fixture/spec.md', specWith([1, 2, 3, 4]));
    write(dir, 'specs/001-fixture/tasks.md', tasksWith([1, 2, 3, 4]));
    commit(dir, 'add FR-004 with no test\n\nTask: T-001');
    const r = run(dir);
    expect(r.status, r.stderr).toBe(1);
    expect(r.json.ratchet.new.map((f) => `${f.rule} ${f.id}`)).toEqual(['requirement-without-test FR-004']);
    expect(r.json.ratchet.carried).toBe(2); // FR-002 and FR-003, old debt
    expect(r.stdout).toMatch(/NEW failures \(1\)/);
    expect(r.stdout).toContain('VAL-1492');
  });

  it('(b) a PR changing nothing in specs PASSES with the old debt still present', () => {
    const dir = baseRepo();
    write(dir, 'src/demo/x.mjs', 'export const x = 1;\n');
    commit(dir, 'unrelated change\n\nTask: T-001');
    const r = run(dir);
    expect(r.status, r.stderr).toBe(0);
    expect(r.json.ratchet.new).toEqual([]);
    expect(r.json.ratchet.cleared).toEqual([]);
    expect(r.json.ratchet.carried).toBe(2);
    expect(r.json.failures.length).toBe(2); // the debt is really there at head
    expect(r.stdout).toMatch(/carried over: 2/);
    expect(r.stdout).toContain('VAL-1492');
  });

  it('(c) a PR adding a test for an old untested FR PASSES and reports it cleared', () => {
    const dir = baseRepo();
    write(dir, 'test/two.test.mjs', tag(2));
    commit(dir, 'test FR-002\n\nTask: T-001');
    const r = run(dir);
    expect(r.status, r.stderr).toBe(0);
    expect(r.json.ratchet.new).toEqual([]);
    expect(r.json.ratchet.cleared.map((f) => `${f.rule} ${f.id}`)).toEqual(['requirement-without-test FR-002']);
    expect(r.json.ratchet.carried).toBe(1);
    expect(r.stdout).toMatch(/CLEARED \(1\)/);
  });

  it('(d) a commit with no Task trailer still FAILS, as a new failure, with old debt untouched', () => {
    const dir = baseRepo();
    write(dir, 'src/demo/y.mjs', 'export const y = 1;\n');
    commit(dir, 'no trailer here');
    const r = run(dir);
    expect(r.status, r.stderr).toBe(1);
    expect(r.json.ratchet.new.map((f) => f.rule)).toEqual(['commit-without-task']);
    expect(r.json.ratchet.carried).toBe(2);
  });

  it('a task with no requirement, added by the PR, is new (every kind is ratcheted)', () => {
    const dir = baseRepo();
    write(dir, 'specs/001-fixture/tasks.md', tasksWith([1, 2, 3]) + '- [ ] T-002 a task with no requirement\n');
    commit(dir, 'add orphan task\n\nTask: T-001');
    const r = run(dir);
    expect(r.status, r.stderr).toBe(1);
    expect(r.json.ratchet.new.map((f) => `${f.rule} ${f.id}`)).toEqual(['task-without-requirement T-002']);
  });

  it('the baseline is derived from the base branch: debt added on main AFTER the PR forked is not the PR\'s', () => {
    const dir = baseRepo();
    write(dir, 'src/demo/x.mjs', 'export const x = 1;\n');
    commit(dir, 'pr work\n\nTask: T-001');
    git(dir, 'checkout', '-q', 'main');
    write(dir, 'specs/001-fixture/spec.md', specWith([1, 2, 3, 4]));
    write(dir, 'specs/001-fixture/tasks.md', tasksWith([1, 2, 3, 4]));
    commit(dir, 'main grows more debt\n\nTask: T-001');
    const r = run(dir);
    expect(r.status, r.stderr).toBe(0);
    expect(r.json.ratchet.new).toEqual([]);
  });

  it('an unresolvable baseline fails closed (never silently passes)', () => {
    const dir = baseRepo();
    const r = run(dir, 'no-such-ref');
    expect(r.status).toBe(2);
  });
});

describe('VAL-1492 trace ratchet — a push to the trunk (no PR base)', () => {
  const runTrunk = (dir, prev) => {
    const out = join(dir, 'trace-result.json');
    const r = spawnSync('node', [COLLECTOR, '--repo', dir, '--base', prev, '--head', 'main', '--baseline', prev, '--trunk', '--json-out', out], { encoding: 'utf8', timeout: 60000 });
    let json = null;
    try { json = JSON.parse(readFileSync(out, 'utf8')); } catch { /* none */ }
    return { status: r.status, stdout: r.stdout, stderr: r.stderr, json };
  };

  it('reports totals and PASSES when the total did not go up', () => {
    const dir = baseRepo();
    git(dir, 'checkout', '-q', 'main');
    const prev = git(dir, 'rev-parse', 'HEAD').trim();
    write(dir, 'test/two.test.mjs', tag(2));
    commit(dir, 'test FR-002\n\nTask: T-001');
    const r = runTrunk(dir, prev);
    expect(r.status, r.stderr).toBe(0);
    expect(r.json.ratchet.baselineTotal).toBe(2);
    expect(r.json.ratchet.headTotal).toBe(1);
    expect(r.stdout).toMatch(/TRUNK/);
  });

  it('clearing one failure and adding another FAILS (keyed compare, not a count)', () => {
    const dir = baseRepo();
    git(dir, 'checkout', '-q', 'main');
    const prev = git(dir, 'rev-parse', 'HEAD').trim();
    // one push: FR-002 gets its test (cleared) and FR-004 arrives untested (new); the total is unchanged
    write(dir, 'test/two.test.mjs', tag(2));
    write(dir, 'specs/001-fixture/spec.md', specWith([1, 2, 3, 4]));
    write(dir, 'specs/001-fixture/tasks.md', tasksWith([1, 2, 3, 4]));
    commit(dir, 'clear FR-002, add untested FR-004\n\nTask: T-001');
    const r = runTrunk(dir, prev);
    expect(r.json.ratchet.baselineTotal).toBe(r.json.ratchet.headTotal);
    expect(r.status, r.stderr).toBe(1);
    expect(r.json.ratchet.new.map((f) => `${f.rule} ${f.id}`)).toEqual(['requirement-without-test FR-004']);
    expect(r.json.ratchet.cleared.map((f) => f.id)).toEqual(['FR-002']);
    expect(r.stdout).toMatch(/NEW failures \(1\)/);
  });

  it('FAILS when the total went up', () => {
    const dir = baseRepo();
    git(dir, 'checkout', '-q', 'main');
    const prev = git(dir, 'rev-parse', 'HEAD').trim();
    write(dir, 'specs/001-fixture/spec.md', specWith([1, 2, 3, 4]));
    write(dir, 'specs/001-fixture/tasks.md', tasksWith([1, 2, 3, 4]));
    commit(dir, 'FR-004 with no test\n\nTask: T-001');
    const r = runTrunk(dir, prev);
    expect(r.status, r.stderr).toBe(1);
    expect(r.json.ratchet.headTotal).toBe(3);
  });

  it('the first push on a branch (all-zero previous sha) reports totals and passes', () => {
    const dir = baseRepo();
    git(dir, 'checkout', '-q', 'main');
    const r = runTrunk(dir, '0000000000000000000000000000000000000000');
    expect(r.status, r.stderr).toBe(0);
    expect(r.stdout).toMatch(/no previous trunk commit/);
  });
});
