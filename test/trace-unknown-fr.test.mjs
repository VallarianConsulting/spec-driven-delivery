import { describe, it, expect } from 'vitest';
import { execFileSync, spawnSync } from 'node:child_process';
import { mkdtempSync, writeFileSync, mkdirSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

// VAL-1496 — a task that cites an FR no spec defines must FAIL the trace check.
// PR #353 shipped T-2040 citing FR-752 before spec 006 defined it, and the check passed
// silently. The FR namespace is repo-wide, so an FR defined in ANOTHER spec is fine; only
// an FR defined nowhere fails. The ratchet applies unchanged (carried on the base, new fails).
// Real git repos, the real collector.
//
// R: FR-018  — every test below

const REPO_ROOT = fileURLToPath(new URL('..', import.meta.url));
const COLLECTOR = join(REPO_ROOT, 'scripts', 'trace', 'collect.mjs');
const KIND = 'task-cites-unknown-requirement';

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

const spec = (frs) => ['# Fixture spec', '', 'Status: APPROVED', '', '## Requirements',
  ...frs.map((n) => `- **FR-${n}**: the fixture system does thing ${n}`)].join('\n');
// The tag is assembled so the collector's scan of THIS file does not read the template as a tag.
const TAG = 'R' + ':';
const tag = (n) => `// ${TAG} FR-${n}\nexport const ok${n} = true;\n`;

// main: spec 001 defines FR-001, spec 002 defines FR-101; both tested; each has one good task.
function baseRepo(extraTasks001 = '') {
  const dir = mkdtempSync(join(tmpdir(), 'trace-unkfr-'));
  git(dir, 'init', '--initial-branch=main', '-q');
  write(dir, 'specs/001-one/spec.md', spec(['001']));
  write(dir, 'specs/001-one/tasks.md', `# Tasks\n\n- [ ] T-001 (FR-001) one\n${extraTasks001}`);
  write(dir, 'specs/002-two/spec.md', spec(['101']));
  write(dir, 'specs/002-two/tasks.md', '# Tasks\n\n- [ ] T-101 (FR-101) two\n');
  write(dir, 'test/one.test.mjs', tag('001') + tag('101'));
  commit(dir, 'base\n\nTask: T-001');
  git(dir, 'checkout', '-q', '-b', 'pr');
  return dir;
}

function run(dir, { baseline = null } = {}) {
  const out = join(dir, 'trace-result.json');
  const a = [COLLECTOR, '--repo', dir, '--base', 'main', '--head', 'pr', '--json-out', out];
  if (baseline) a.push('--baseline', baseline);
  const r = spawnSync('node', a, { encoding: 'utf8', timeout: 60000 });
  let json = null;
  try { json = JSON.parse(readFileSync(out, 'utf8')); } catch { /* none */ }
  return { status: r.status, stdout: r.stdout, stderr: r.stderr, json };
}
const unknown = (r) => r.json.failures.filter((f) => f.rule === KIND);
const addTask = (dir, spec, line, msg = 'add task') => {
  const p = join(dir, 'specs', spec, 'tasks.md');
  write(dir, `specs/${spec}/tasks.md`, readFileSync(p, 'utf8') + line + '\n');
  commit(dir, `${msg}\n\nTask: T-001`);
};

describe('VAL-1496 task cites an FR no spec defines', () => {
  it('a planted task citing FR-999 (defined nowhere) FAILS with the new kind, in plain words', () => {
    const dir = baseRepo();
    addTask(dir, '001-one', '- [x] T-2040 (FR-999) cites an FR nobody defined');
    const r = run(dir);
    expect(r.status, r.stderr).toBe(1);
    expect(unknown(r).map((f) => `${f.file} ${f.id}`)).toEqual(['specs/001-one/tasks.md T-2040/FR-999']);
    expect(unknown(r)[0].message).toBe('task T-2040 in specs/001-one/tasks.md cites FR-999, which no spec defines');
    expect(r.stderr).toContain(KIND);
  });

  it('a task citing an FR defined in ANOTHER spec passes', () => {
    const dir = baseRepo();
    addTask(dir, '001-one', '- [x] T-2041 (FR-101) cites spec 002\'s requirement');
    const r = run(dir);
    expect(r.status, r.stderr).toBe(0);
    expect(unknown(r)).toEqual([]);
  });

  it('a task citing an FR its own spec defines passes', () => {
    const dir = baseRepo();
    addTask(dir, '001-one', '- [x] T-2042 (FR-001) cites its own');
    const r = run(dir);
    expect(r.status, r.stderr).toBe(0);
    expect(unknown(r)).toEqual([]);
  });

  it('every form a task can name FRs in is checked: several in parens, and bare mentions on the line', () => {
    const dir = baseRepo();
    addTask(dir, '002-two', '- [x] T-2043 (FR-101, FR-998) two in parens, one bad');
    addTask(dir, '002-two', '- [x] T-2044 covers FR-001 and also FR-997 in prose');
    const r = run(dir);
    expect(r.status, r.stderr).toBe(1);
    expect(unknown(r).map((f) => f.id).sort()).toEqual(['T-2043/FR-998', 'T-2044/FR-997']);
  });

  it('a mere MENTION of an FR in a spec body is not a definition', () => {
    const dir = baseRepo();
    write(dir, 'specs/001-one/spec.md', spec(['001']) + '\n\nSee also FR-555 (not defined here).\n');
    commit(dir, 'mention only\n\nTask: T-001');
    addTask(dir, '001-one', '- [x] T-2045 (FR-555) cites a mention');
    const r = run(dir);
    expect(unknown(r).map((f) => f.id)).toEqual(['T-2045/FR-555']);
  });
});

describe('VAL-1496 the ratchet applies unchanged', () => {
  it('a bad task already on the base is CARRIED and does not fail the PR', () => {
    const dir = baseRepo('- [x] T-1902 (FR-751) old bad citation\n');
    write(dir, 'src/demo/x.mjs', 'export const x = 1;\n');
    commit(dir, 'unrelated\n\nTask: T-001');
    const r = run(dir, { baseline: 'main' });
    expect(r.status, r.stderr).toBe(0);
    expect(unknown(r).length).toBe(1); // really there at head
    expect(r.json.ratchet.new).toEqual([]);
    expect(r.json.ratchet.carried).toBe(1);
  });

  it('a NEW bad task fails the PR even while an old one is carried', () => {
    const dir = baseRepo('- [x] T-1902 (FR-751) old bad citation\n');
    addTask(dir, '002-two', '- [x] T-2040 (FR-752) new bad citation');
    const r = run(dir, { baseline: 'main' });
    expect(r.status, r.stderr).toBe(1);
    expect(r.json.ratchet.new.map((f) => `${f.rule} ${f.id}`)).toEqual([`${KIND} T-2040/FR-752`]);
    expect(r.json.ratchet.carried).toBe(1);
  });

  it('defining the missing FR clears the carried failure', () => {
    const dir = baseRepo('- [x] T-1902 (FR-751) old bad citation\n');
    write(dir, 'specs/002-two/spec.md', spec(['101', '751']));
    write(dir, 'test/two.test.mjs', tag('751'));
    commit(dir, 'define FR-751\n\nTask: T-001');
    const r = run(dir, { baseline: 'main' });
    expect(r.status, r.stderr).toBe(0);
    expect(r.json.ratchet.cleared.map((f) => f.id)).toEqual(['T-1902/FR-751']);
  });
});
