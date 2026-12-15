import { describe, it, expect } from 'vitest';
import { checkTraceability, parseTasks, extractRequirements } from '../src/trace/check.mjs';

// VAL-1419 Principle II — the traceability contract, to the id format locked by
// Kira-prime on 2026-12-15: FR-### requirements, T-### tasks, "Task: T-###"
// commit trailer, tests carry an "R: FR-###" comment line, specs declare their
// area as frontmatter "paths:". Every failure class in the constitution has a
// fixture here BEFORE the check implements it: red first, then green.
//
// The check is pure: the collector (scripts/trace/collect.mjs) gathers specText /
// tasksText / decisionsText / commits / testTags / changedFiles and passes them
// in; nothing here touches the filesystem or git.

// Requirement coverage — each tag names the FR this file proves (specs/001-traceability):
// R: FR-001  — 'fails on an unapproved spec' + 'does NOT pass a DRAFT whose line merely mentions the word APPROVED'
// R: FR-002  — 'fails on an open [NEEDS CLARIFICATION] marker'
// R: FR-003  — 'fails on an open decision' + 'a decided decision does not block'
// R: FR-004  — 'fails on a commit with no task trailer' + 'fails on a commit whose task does not exist' + 'fails on a commit whose task maps to no requirement'
// R: FR-005  — 'fails on a task with no requirement'
// R: FR-006  — 'fails on a requirement with no test'
// R: FR-007  — 'fails on a test tagged to a requirement no spec defines'
// R: FR-013  — 'fails when the same FR id is defined in two specs'
// R: FR-014  — 'a clean merge (tree equals git merge-tree) is exempt' + 'a merge with resolution edits or a fake 2-parent commit needs a Task trailer or fails'
// R: FR-015  — 'commits before the trace system activated are exempt'
// R: FR-016  — 'a docs-only commit is flagged, not failed' + 'docs/notes.js is code, not documentation'
// R: FR-008  — the flag rule: 'flags a PR touching a spec'd area without touching the spec' + two no-flag controls
// R: FR-009  — 'derives the report from the repo data, never typed'
// R: FR-010  — 'checks every spec and covers tags across specs'
// R: FR-011  — 'passes with a warning when no spec exists yet (bootstrap)'
// R: FR-012  — the parsers: parseTasks / extractRequirements / declared areas

const goodSpec = [
  '---',
  'paths:',
  '  - src/demo/',
  '---',
  '# System specification',
  '',
  'Status: APPROVED',
  '',
  '## Requirements',
  '- **FR-001**: the discovery agent produces a spec from an interview',
  '- **FR-002**: the traceability CI enforces the chain',
].join('\n');

const goodTasks = [
  '# Tasks',
  '',
  '- [ ] T-001 (FR-001) discovery engine',
  '- [ ] T-002 (FR-002) traceability CI',
].join('\n');

const goodCommits = [
  { sha: 'a1', taskTrailer: 'T-001' },
  { sha: 'b2', taskTrailer: 'T-002' },
];

const goodTags = ['FR-001', 'FR-002'];

const spec = (over = {}) => ({ specText: goodSpec, tasksText: goodTasks, decisionsText: '', areas: ['src/demo/'], specFile: 'specs/001-demo/spec.md', name: 'specs/001-demo/spec.md', ...over });

const run = (over = {}) => checkTraceability({
  specs: [spec()],
  commits: goodCommits,
  testTags: goodTags,
  changedFiles: ['src/demo/x.mjs', 'specs/001-demo/spec.md'],
  ...over,
});

describe('VAL-1419 traceability — the chain, all failure classes', () => {
  it('passes when every link is present', () => {
    const r = run();
    expect(r.ok).toBe(true);
    expect(r.failures).toEqual([]);
    expect(r.flags).toEqual([]);
  });

  // -- class 1: unapproved spec ------------------------------------------------

  it('fails on an unapproved spec', () => {
    const r = run({ specs: [spec({ specText: goodSpec.replace('Status: APPROVED', 'Status: DRAFT') })] });
    expect(r.ok).toBe(false);
    expect(r.failures.some((f) => f.rule === 'unapproved-spec')).toBe(true);
  });

  it('does NOT pass a DRAFT whose line merely mentions the word APPROVED', () => {
    // The discovery engine's own DRAFT line reads "handoff refused until a
    // human writes the APPROVED marker" — a loose /\bAPPROVED\b/ grep goes
    // false-green on it. The marker must be the line's value, not a mention.
    const draft = 'Status: DRAFT — handoff refused until a human writes the APPROVED marker.';
    const r = run({ specs: [spec({ specText: goodSpec.replace('Status: APPROVED', draft) })] });
    expect(r.failures.some((f) => f.rule === 'unapproved-spec')).toBe(true);
  });

  // -- class 2: open markers and open decisions block approval ------------------

  it('fails on an open [NEEDS CLARIFICATION] marker', () => {
    const s = goodSpec.replace(
      '- **FR-001**: the discovery agent produces a spec from an interview',
      '- **FR-001**: the discovery agent [NEEDS CLARIFICATION: which interview?] produces a spec');
    const r = run({ specs: [spec({ specText: s })] });
    expect(r.failures.some((f) => f.rule === 'open-clarification')).toBe(true);
  });

  it('fails on an open decision', () => {
    const r = run({ specs: [spec({ decisionsText: '# Open decisions\n\n- Q: store where? Owner: PO Status: open Date: 2026-12-15\n' })] });
    expect(r.failures.some((f) => f.rule === 'open-decision')).toBe(true);
  });

  it('a decided decision does not block', () => {
    const r = run({ specs: [spec({ decisionsText: '# Open decisions\n\n- Q: store where? Owner: PO Status: decided Date: 2026-12-15\n' })] });
    expect(r.ok).toBe(true);
  });

  // -- class 3: commit trailers --------------------------------------------------

  it('fails on a commit with no task trailer', () => {
    const r = run({ commits: [{ sha: 'c3', taskTrailer: null }] });
    expect(r.failures.some((f) => f.rule === 'commit-without-task')).toBe(true);
  });

  it('fails on a commit whose task does not exist', () => {
    const r = run({ commits: [{ sha: 'c3', taskTrailer: 'T-999' }] });
    expect(r.failures.some((f) => f.rule === 'commit-task-unknown')).toBe(true);
  });

  it('fails on a commit whose task maps to no requirement', () => {
    const r = run({
      specs: [spec({ tasksText: '# Tasks\n\n- [ ] T-001 — storage work, no requirement named\n- [ ] T-002 (FR-002) traceability CI\n' })],
      commits: [{ sha: 'a1', taskTrailer: 'T-001' }],
    });
    expect(r.failures.some((f) => f.rule === 'commit-without-requirement')).toBe(true);
  });

  // -- class 4: task with no requirement -----------------------------------------

  it('fails on a task with no requirement', () => {
    const r = run({ specs: [spec({ tasksText: '# Tasks\n\n- [ ] T-9 — an orphan task\n' })] });
    expect(r.failures.some((f) => f.rule === 'task-without-requirement')).toBe(true);
  });

  // -- class 5: requirement with no test ------------------------------------------

  it('fails on a requirement with no test', () => {
    const r = run({ testTags: ['FR-001'] }); // FR-002 is left untested
    expect(r.failures.some((f) => f.rule === 'requirement-without-test')).toBe(true);
  });

  // -- class 6: orphans in the other direction ------------------------------------

  it('fails on a test tagged to a requirement no spec defines', () => {
    const r = run({ testTags: ['FR-001', 'FR-002', 'FR-099'] });
    expect(r.failures.some((f) => f.rule === 'orphan-test')).toBe(true);
  });

  it('fails when the same FR id is defined in two specs', () => {
    const spec2 = spec({
      specText: goodSpec.replace('paths:\n  - src/demo/', 'paths:\n  - src/other/'), // same FR-001/FR-002
      specFile: 'specs/002-x/spec.md',
      name: 'specs/002-x/spec.md',
    });
    const r = checkTraceability({
      specs: [spec(), spec2],
      commits: [{ sha: 'a1', taskTrailer: 'T-001' }],
      testTags: ['FR-001', 'FR-002'],
      changedFiles: ['specs/001-demo/spec.md', 'specs/002-x/spec.md'],
    });
    expect(r.failures.some((f) => f.rule === 'duplicate-requirement')).toBe(true);
  });

  // -- the flag rule: a comment, never a fail --------------------------------------

  it('flags a PR touching a spec\'d area without touching the spec — and does not fail', () => {
    const r = run({ changedFiles: ['src/demo/x.mjs', 'tests/test_x.mjs'] });
    expect(r.ok).toBe(true);
    expect(r.failures).toEqual([]);
    expect(r.flags.length).toBe(1);
    expect(r.flags[0].spec).toMatch(/spec/i);
    expect(r.flags[0].files).toContain('src/demo/x.mjs');
  });

  it('does not flag when the spec itself is touched', () => {
    const r = run(); // default changedFiles includes specs/001-demo/spec.md
    expect(r.flags).toEqual([]);
  });

  it('does not flag files outside any declared area', () => {
    const r = run({ changedFiles: ['docs/readme.md', 'specs/001-demo/spec.md'] });
    expect(r.flags).toEqual([]);
  });

  // -- the derived report -----------------------------------------------------------

  it('derives the report from the repo data, never typed', () => {
    const r = run();
    expect(r.report).toContain('FR-001');
    expect(r.report).toContain('T-001');
    expect(r.report).toContain('a1');
    // change the ids; the report must change with them
    const s2 = spec({
      specText: goodSpec.replaceAll('FR-001', 'FR-777').replaceAll('FR-002', 'FR-888'),
      tasksText: goodTasks.replaceAll('FR-001', 'FR-777').replaceAll('FR-002', 'FR-888'),
    });
    const r2 = run({
      specs: [s2],
      testTags: ['FR-777', 'FR-888'],
      commits: [{ sha: 'a1', taskTrailer: 'T-001' }, { sha: 'b2', taskTrailer: 'T-002' }],
    });
    expect(r2.report).toContain('FR-777');
    expect(r2.report).toContain('FR-888');
    expect(r2.report).not.toContain('FR-001');
  });

  // -- multi-spec --------------------------------------------------------------

  it('checks every spec and covers tags across specs', () => {
    const spec2 = spec({
      specText: goodSpec.replaceAll('FR-001', 'FR-101').replaceAll('FR-002', 'FR-102')
        .replace('paths:\n  - src/demo/', 'paths:\n  - src/other/'),
      tasksText: '# Tasks\n\n- [ ] T-101 (FR-101) other feature\n',
      specFile: 'specs/002-other/spec.md',
      name: 'specs/002-other/spec.md',
    });
    const r = checkTraceability({
      specs: [spec(), spec2],
      commits: [{ sha: 'a1', taskTrailer: 'T-001' }, { sha: 'b3', taskTrailer: 'T-101' }],
      testTags: ['FR-001', 'FR-002', 'FR-101', 'FR-102'],
      changedFiles: ['specs/001-demo/spec.md', 'specs/002-other/spec.md'],
    });
    expect(r.ok).toBe(true);
    expect(r.failures).toEqual([]);
  });

  // -- bootstrap: no spec exists yet, traceability is not applicable yet -----------

  it('passes with a warning when no spec exists yet (bootstrap)', () => {
    const r = checkTraceability({ specs: [], commits: [{ sha: 'a1', taskTrailer: null }], testTags: [], changedFiles: ['src/x.mjs'] });
    expect(r.ok).toBe(true);
    expect(r.failures).toEqual([]);
    expect(r.report).toMatch(/no spec/i);
  });

  // -- the parsers (FR-### format) -------------------------------------------------

  it('parses task ids and the requirements they carry', () => {
    expect(parseTasks(goodTasks)).toEqual([
      { id: 'T-001', requirements: ['FR-001'] },
      { id: 'T-002', requirements: ['FR-002'] },
    ]);
  });

  it('extracts requirement ids from a spec', () => {
    expect(extractRequirements(goodSpec)).toEqual(['FR-001', 'FR-002']);
  });

  it('extracts declared areas from frontmatter paths:', () => {
    const r = run();
    // areas come from the frontmatter; the flag test above proves they are read
    expect(r.ok).toBe(true);
    const flagged = run({ changedFiles: ['src/demo/x.mjs', 'tests/test_x.mjs'] });
    expect(flagged.flags.length).toBe(1);
  });
});

// -- the three exemption rules (Kira-prime, 2026-12-15) --------------------------------
// The gate's rules missed three real cases on the integration branch: merge commits,
// commits predating the trace system, and docs-only commits. Each is a rule here, red
// first against the checker as it stands, then implemented. Cyber's review (2026-12-15)
// found real holes in the first cut, folded here: a merge is exempt ONLY when its tree
// equals `git merge-tree --write-tree` over its parents (a resolution-edited merge or a
// fake two-parent commit needs a Task trailer or fails), and docs means a documentation
// EXTENSION even under docs/ — docs/notes.js is code.
describe('VAL-1419 traceability — the three exemption rules (FR-014, FR-015, FR-016)', () => {
  it('FR-014: a clean merge (tree equals git merge-tree) is exempt', () => {
    const r = run({ commits: [...goodCommits, { sha: 'm1', taskTrailer: null, isMerge: true, mergeClean: true }] });
    expect(r.ok).toBe(true);
    expect(r.failures.map((f) => f.rule)).not.toContain('commit-without-task');
  });

  it('FR-014: a merge with resolution edits (dirty tree) and no trailer FAILS', () => {
    // Cyber's hole #1: the first cut exempted every two-parent commit outright. A merge
    // whose tree differs from the computed merge (resolution edits, or a fake two-parent
    // commit) carries its own change and must carry a Task trailer.
    const r = run({ commits: [...goodCommits, { sha: 'm2', taskTrailer: null, isMerge: true, mergeClean: false }] });
    expect(r.ok).toBe(false);
    expect(r.failures.some((f) => f.rule === 'commit-without-task' && f.message.includes('m2'))).toBe(true);
  });

  it('FR-014: a dirty merge WITH a valid trailer passes', () => {
    const r = run({ commits: [...goodCommits, { sha: 'm3', taskTrailer: 'T-001', isMerge: true, mergeClean: false }] });
    expect(r.ok).toBe(true);
  });

  it('FR-014: a dirty merge is not downgraded to a docs flag even when it touches only docs', () => {
    // Cyber: a resolution-edited or fake merge "needs a Task trailer or fails" — the
    // docs exemption does not swallow it.
    const r = run({ commits: [...goodCommits, { sha: 'm4', taskTrailer: null, isMerge: true, mergeClean: false, files: ['NOTES.md'] }] });
    expect(r.ok).toBe(false);
    expect(r.failures.some((f) => f.rule === 'commit-without-task')).toBe(true);
    expect(r.flags.some((f) => f.kind === 'docs' && f.commit === 'm4')).toBe(false);
  });

  it('FR-015: a commit made before the trace system activated is exempt', () => {
    const r = run({ commits: [...goodCommits, { sha: 'p1', taskTrailer: null, preActivation: true }] });
    expect(r.ok).toBe(true);
    expect(r.failures.map((f) => f.rule)).not.toContain('commit-without-task');
  });

  it('FR-016: a commit touching only documentation outside every spec is flagged, not failed', () => {
    const r = run({ commits: [...goodCommits, { sha: 'd1', taskTrailer: null, files: ['README.md'] }] });
    expect(r.ok).toBe(true);
    expect(r.failures.map((f) => f.rule)).not.toContain('commit-without-task');
    expect(r.flags.some((f) => f.kind === 'docs')).toBe(true);
  });

  it('FR-016: docs/notes.js is CODE, not documentation — the commit fails', () => {
    // Cyber's hole #3: the first cut counted anything under docs/ as documentation.
    // Documentation is an extension (.md .adoc .txt .rst), wherever it lives.
    const r = run({ commits: [...goodCommits, { sha: 'd2', taskTrailer: null, files: ['docs/notes.js'] }] });
    expect(r.ok).toBe(false);
    expect(r.failures.some((f) => f.rule === 'commit-without-task' && f.message.includes('d2'))).toBe(true);
    expect(r.flags.some((f) => f.kind === 'docs' && f.commit === 'd2')).toBe(false);
  });

  it('FR-016: a code commit is still failed, not flagged, when it has no trailer', () => {
    // The docs exemption must not swallow ordinary commits: a .mjs-only commit with no
    // trailer still fails commit-without-task.
    const r = run({ commits: [...goodCommits, { sha: 'c1', taskTrailer: null, files: ['src/demo/x.mjs'] }] });
    expect(r.ok).toBe(false);
    expect(r.failures.some((f) => f.rule === 'commit-without-task')).toBe(true);
  });
});
