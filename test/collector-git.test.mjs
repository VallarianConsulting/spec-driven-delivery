import { describe, it, expect } from 'vitest';
import { execFileSync, spawnSync } from 'node:child_process';
import { mkdtempSync, writeFileSync, mkdirSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

// VAL-1419 T-004 — fixture-repo tests for the COLLECTOR's git logic (Cyber's review,
// 2026-12-15). The checker tests in trace.test.mjs feed synthetic facts; these tests
// build real git repos, run scripts/trace/collect.mjs against them, and assert on the
// facts the collector derives — so the git half of the exemption rules is proven too:
//
// R: FR-014  — 'a clean merge is exempt; a fake two-parent commit or a resolution-edited
//              merge needs a Task trailer or fails' (tree equality vs git merge-tree)
// R: FR-015  — 'commits before the first in-range spec commit are exempt; the spec
//              commit itself and later commits are not' (the range must bound the search:
//              a spec added OUTSIDE the range exempts nothing)
// R: FR-016  — 'docs means a documentation extension: docs/notes.js is code and fails;
//              README.md is documentation and is flagged, not failed'
// R: FR-017  — 'the collector JSON carries the derived dashboard block: approval
//              facts, requirement EARS with tasks/commits/test tags, and counts'

const REPO_ROOT = fileURLToPath(new URL('..', import.meta.url));
const COLLECTOR = join(REPO_ROOT, 'scripts', 'trace', 'collect.mjs');

const GIT_ENV = {
  ...process.env,
  GIT_AUTHOR_NAME: 'fixture', GIT_AUTHOR_EMAIL: 'fixture@local',
  GIT_COMMITTER_NAME: 'fixture', GIT_COMMITTER_EMAIL: 'fixture@local',
};

const git = (cwd, ...args) =>
  execFileSync('git', ['-C', cwd, ...args], { encoding: 'utf8', env: GIT_ENV });

const write = (cwd, rel, text) => {
  const abs = join(cwd, rel);
  mkdirSync(join(abs, '..'), { recursive: true });
  writeFileSync(abs, text);
};

// A minimal APPROVED spec so the chain is otherwise complete: only the facts under
// test should move the result.
const SPEC = [
  '---', 'paths:', '  - src/demo/', '---',
  '# Fixture spec', '', 'Status: APPROVED', '',
  '## Requirements', '- **FR-001**: the fixture system does fixture things',
].join('\n');
const TASKS = ['# Tasks', '', '- [ ] T-001 (FR-001) fixture work', ''].join('\n');
const TEST_TAG = '// R: FR-001\nexport const ok = true;\n';

const shaOf = (dir, ref) => git(dir, 'rev-parse', ref).trim();

// Run the collector over base..head and return its parsed JSON result. The collector
// exits 1 when the chain has failures; that is data, not an error here.
function collect(dir, base, head = 'HEAD') {
  const out = join(dir, 'trace-result.json');
  const r = spawnSync('node', [COLLECTOR, '--repo', dir, '--base', base, '--head', head, '--json-out', out], {
    encoding: 'utf8', timeout: 30000,
  });
  expect(r.status === 0 || r.status === 1, `collector failed to run: ${r.stderr}`).toBe(true);
  return JSON.parse(readFileSync(out, 'utf8'));
}

describe('VAL-1419 T-004 — collector git logic on fixture repos (FR-014, FR-015, FR-016)', () => {
  it('FR-014: a fake two-parent commit with no trailer FAILS; a clean merge is exempt', () => {
    const dir = mkdtempSync(join(tmpdir(), 'trace-fixture-'));
    git(dir, 'init', '--initial-branch=main', '-q');
    write(dir, 'specs/001-fixture/spec.md', SPEC);
    write(dir, 'specs/001-fixture/tasks.md', TASKS);
    write(dir, 'test/fixture.test.mjs', TEST_TAG);
    write(dir, 'README.md', '# fixture\n');
    git(dir, 'add', '-A');
    git(dir, 'commit', '-q', '-m', 'base');
    const base = shaOf(dir, 'HEAD');

    // two diverging sides, each with a valid trailer
    git(dir, 'checkout', '-q', '-b', 'side');
    write(dir, 'side.txt', 'side\n');
    git(dir, 'add', '-A');
    git(dir, 'commit', '-q', '-m', 'side change\n\nTask: T-001');
    const side = shaOf(dir, 'HEAD');

    git(dir, 'checkout', '-q', 'main');
    write(dir, 'main.txt', 'main\n');
    git(dir, 'add', '-A');
    git(dir, 'commit', '-q', '-m', 'main change\n\nTask: T-001');
    const mainTip = shaOf(dir, 'HEAD');

    // FAKE two-parent commit: two parents, but the tree of main only — no merge happened.
    const mainTree = git(dir, 'rev-parse', `${mainTip}^{tree}`).trim();
    const fake = git(dir, 'commit-tree', mainTree, '-p', mainTip, '-p', side, '-m', 'fake merge, no trailer').trim();

    // the fake is in the range base..fake — it must fail commit-without-task
    const fakeRange = collect(dir, base, fake);
    const fakeFail = fakeRange.failures.find((f) => f.rule === 'commit-without-task' && f.message.includes(fake));
    expect(fakeFail, `fake two-parent commit must fail, got: ${JSON.stringify(fakeRange.failures)}`).toBeTruthy();

    // CLEAN merge: no conflicts, no strategy options — its tree IS the computed merge.
    git(dir, 'checkout', '-q', 'main');
    git(dir, 'merge', '-q', '--no-ff', 'side', '-m', 'Merge side');
    const cleanMerge = shaOf(dir, 'HEAD');
    const computed = git(dir, 'merge-tree', '--write-tree', mainTip, side).trim().split('\n')[0];
    expect(git(dir, 'rev-parse', `${cleanMerge}^{tree}`).trim()).toBe(computed); // fixture honesty

    // over base..cleanMerge the only merge is the clean one: exempt, zero failures
    const mergeRange = collect(dir, base, cleanMerge);
    expect(mergeRange.failures.filter((f) => f.message.includes(cleanMerge))).toEqual([]);
    expect(mergeRange.ok, `clean-merge range must pass, got: ${JSON.stringify(mergeRange.failures)}`).toBe(true);
  });

  it('FR-014: a resolution-edited merge with no trailer FAILS', () => {
    const dir = mkdtempSync(join(tmpdir(), 'trace-fixture-'));
    git(dir, 'init', '--initial-branch=main', '-q');
    write(dir, 'specs/001-fixture/spec.md', SPEC);
    write(dir, 'specs/001-fixture/tasks.md', TASKS);
    write(dir, 'test/fixture.test.mjs', TEST_TAG);
    write(dir, 'conflict.txt', 'base\n');
    git(dir, 'add', '-A');
    git(dir, 'commit', '-q', '-m', 'base');
    const base = shaOf(dir, 'HEAD');

    git(dir, 'checkout', '-q', '-b', 'side');
    write(dir, 'conflict.txt', 'side\n');
    git(dir, 'commit', '-aq', '-m', 'side edit\n\nTask: T-001');

    git(dir, 'checkout', '-q', 'main');
    write(dir, 'conflict.txt', 'main\n');
    git(dir, 'commit', '-aq', '-m', 'main edit\n\nTask: T-001');

    // merge, hit the conflict, resolve by EDITING (not by taking a side)
    const mergeR = spawnSync('git', ['-C', dir, 'merge', '--no-ff', 'side', '-m', 'merge with resolution'], { encoding: 'utf8', env: GIT_ENV });
    expect(mergeR.status).toBe(1); // conflicted
    write(dir, 'conflict.txt', 'resolved by hand\n');
    git(dir, 'add', '-A');
    git(dir, 'commit', '-q', '-m', 'merge with resolution — no trailer');
    const merge = shaOf(dir, 'HEAD');

    const result = collect(dir, base, 'HEAD');
    const fail = result.failures.find((f) => f.rule === 'commit-without-task' && f.message.includes(merge));
    expect(fail, `resolution-edited merge must fail without a trailer, got: ${JSON.stringify(result.failures)}`).toBeTruthy();
  });

  it('FR-015: a commit before the first in-range spec commit is exempt; the spec commit and later ones are not', () => {
    const dir = mkdtempSync(join(tmpdir(), 'trace-fixture-'));
    git(dir, 'init', '--initial-branch=main', '-q');
    write(dir, 'README.md', '# fixture\n');
    git(dir, 'add', '-A');
    git(dir, 'commit', '-q', '-m', 'base, no spec yet');
    const base = shaOf(dir, 'HEAD');

    // pre-activation commit: no spec exists yet in the range's history
    write(dir, 'src/demo/old.mjs', 'export const old = 1;\n');
    git(dir, 'add', '-A');
    git(dir, 'commit', '-q', '-m', 'pre-activation work, no trailer');
    const pre = shaOf(dir, 'HEAD');

    // activation: the first spec lands in the range — the spec commit itself is NOT exempt
    write(dir, 'specs/001-fixture/spec.md', SPEC);
    write(dir, 'specs/001-fixture/tasks.md', TASKS);
    write(dir, 'test/fixture.test.mjs', TEST_TAG);
    git(dir, 'add', '-A');
    git(dir, 'commit', '-q', '-m', 'spec lands, no trailer');
    const specCommit = shaOf(dir, 'HEAD');

    // post-activation commit
    write(dir, 'src/demo/new.mjs', 'export const nw = 1;\n');
    git(dir, 'add', '-A');
    git(dir, 'commit', '-q', '-m', 'post-activation work, no trailer');
    const post = shaOf(dir, 'HEAD');

    const result = collect(dir, base, 'HEAD');
    const withoutTask = result.failures.filter((f) => f.rule === 'commit-without-task');
    expect(withoutTask.some((f) => f.message.includes(pre)), 'pre-activation commit must be exempt').toBe(false);
    expect(withoutTask.some((f) => f.message.includes(specCommit)), 'the spec commit itself is not exempt').toBe(true);
    expect(withoutTask.some((f) => f.message.includes(post)), 'post-activation commit is not exempt').toBe(true);
  });

  it('FR-015: a spec added OUTSIDE the range exempts NOTHING (the range must bound the search)', () => {
    // Cyber's hole #2: the collector searched the WHOLE history for the first spec
    // (the range landed after `--`, so git read it as a pathspec). A spec committed
    // outside the range must not exempt in-range commits that merely predate it.
    const dir = mkdtempSync(join(tmpdir(), 'trace-fixture-'));
    git(dir, 'init', '--initial-branch=main', '-q');
    write(dir, 'README.md', '# fixture\n');
    git(dir, 'add', '-A');
    git(dir, 'commit', '-q', '-m', 'base');
    const base = shaOf(dir, 'HEAD');

    // the commit under test, on a branch
    git(dir, 'checkout', '-q', '-b', 'feature');
    write(dir, 'src/demo/feature.mjs', 'export const f = 1;\n');
    git(dir, 'add', '-A');
    git(dir, 'commit', '-q', '-m', 'feature work, no trailer');
    const feature = shaOf(dir, 'HEAD');

    // the spec lands as a CHILD of the feature commit — outside the range base..feature,
    // but the feature commit is its ancestor. A whole-history search finds this spec and
    // wrongly exempts the feature commit; a range-bounded search finds no spec in range.
    write(dir, 'specs/001-fixture/spec.md', SPEC);
    write(dir, 'specs/001-fixture/tasks.md', TASKS);
    write(dir, 'test/fixture.test.mjs', TEST_TAG);
    git(dir, 'add', '-A');
    git(dir, 'commit', '-q', '-m', 'spec on top of the branch');
    const specOnTop = shaOf(dir, 'HEAD');
    expect(specOnTop).not.toBe(feature);

    // range: base..feature — no commit in it adds a spec file
    const result = collect(dir, base, feature);
    const fail = result.failures.find((f) => f.rule === 'commit-without-task' && f.message.includes(feature));
    expect(fail, `the feature commit must FAIL — the spec is outside the range, got: ${JSON.stringify(result.failures)}`).toBeTruthy();
  });

  it('FR-016: docs/notes.js is code (fails); README.md is documentation (flagged, not failed)', () => {
    const dir = mkdtempSync(join(tmpdir(), 'trace-fixture-'));
    git(dir, 'init', '--initial-branch=main', '-q');
    write(dir, 'specs/001-fixture/spec.md', SPEC);
    write(dir, 'specs/001-fixture/tasks.md', TASKS);
    write(dir, 'test/fixture.test.mjs', TEST_TAG);
    write(dir, 'README.md', '# fixture\n');
    git(dir, 'add', '-A');
    git(dir, 'commit', '-q', '-m', 'base');
    const base = shaOf(dir, 'HEAD');

    // code under docs/ — no documentation extension
    write(dir, 'docs/notes.js', 'export const note = 1;\n');
    git(dir, 'add', '-A');
    git(dir, 'commit', '-q', '-m', 'touch docs/notes.js, no trailer');
    const codeUnderDocs = shaOf(dir, 'HEAD');

    // real documentation
    write(dir, 'README.md', '# fixture, updated\n');
    git(dir, 'add', '-A');
    git(dir, 'commit', '-q', '-m', 'touch README, no trailer');
    const readme = shaOf(dir, 'HEAD');

    const result = collect(dir, base, 'HEAD');
    const fail = result.failures.find((f) => f.rule === 'commit-without-task' && f.message.includes(codeUnderDocs));
    expect(fail, `docs/notes.js is code and must fail, got: ${JSON.stringify(result.failures)}`).toBeTruthy();
    expect(result.flags.some((f) => f.kind === 'docs' && f.commit === readme),
      `README-only commit must be a docs flag, got: ${JSON.stringify(result.flags)}`).toBe(true);
    expect(result.failures.filter((f) => f.message.includes(readme))).toEqual([]);
  });
});

describe('VAL-1419 T-005 — the collector dashboard block (FR-017, spec 005)', () => {
  it('FR-017: --json-out carries the derived dashboard block — approval facts, EARS, links, counts', () => {
    const dir = mkdtempSync(join(tmpdir(), 'trace-fixture-'));
    git(dir, 'init', '--initial-branch=main', '-q');
    write(dir, 'README.md', '# fixture\n');
    git(dir, 'add', '-A');
    git(dir, 'commit', '-q', '-m', 'base, no spec yet');
    write(dir, 'specs/001-fixture/spec.md', [
      '---', 'paths:', '  - src/demo/', '---',
      '# Fixture spec', '', 'Status: APPROVED', 'APPROVED: Kira-prime 2026-12-15', '',
      '## Requirements', '- **FR-001**: the fixture system does fixture things',
    ].join('\n'));
    write(dir, 'specs/001-fixture/tasks.md', TASKS);
    write(dir, 'test/fixture.test.mjs', TEST_TAG);
    git(dir, 'add', '-A');
    git(dir, 'commit', '-q', '-m', 'spec lands\n\nTask: T-001');
    write(dir, 'src/demo/x.mjs', 'export const x = 1;\n');
    git(dir, 'add', '-A');
    git(dir, 'commit', '-q', '-m', 'feat: demo work\n\nTask: T-001');
    const base = shaOf(dir, 'HEAD~2');

    const result = collect(dir, base, 'HEAD');
    const d = result.dashboard;
    expect(d, 'dashboard block missing').toBeTruthy();
    expect(d.counts).toEqual({ specs: 1, requirements: 1, tasks: 1, tests: 1 });
    expect(d.specs[0]).toMatchObject({ name: 'specs/001-fixture/spec.md', approved: true, approver: 'Kira-prime', approvedAt: '2026-12-15', openQuestions: 0 });
    const req = d.requirements[0];
    expect(req.id).toBe('FR-001');
    expect(req.ears).toContain('the fixture system does fixture things');
    expect(req.tasks).toContain('T-001');
    expect(req.testTag).toBe(true);
    const subject = req.commits.map((c) => c.subject).join(' ');
    expect(subject).toContain('spec lands');
    expect(req.commits[0].sha).toMatch(/^[0-9a-f]{40}$/);
    // data minimisation happens at render: the JSON may carry the full sha, the
    // page shows the short one (FR-417 tested in test/dashboard.test.mjs)
  });
});
