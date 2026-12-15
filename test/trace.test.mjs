import { describe, it, expect } from 'vitest';
import { checkTraceability, parseTasks, extractRequirements } from '../src/trace/check.mjs';

// A complete, healthy trace: an approved spec, tasks that each carry a
// requirement, commits that carry task trailers, and tests that cover every
// requirement. Every failure-mode test below perturbs exactly one link.
const goodSpec = [
  '# System specification',
  '',
  'Status: APPROVED',
  '',
  '## Requirements',
  '- R-1: the discovery agent produces a spec from an interview',
  '- R-2: the traceability CI enforces the chain',
].join('\n');

const goodTasks = [
  '# Tasks',
  '',
  '- [ ] T-1 — discovery engine -> R-1',
  '- [ ] T-2 — traceability CI -> R-2',
].join('\n');

const goodCommits = [
  { sha: 'a1', taskTrailer: 'T-1' },
  { sha: 'b2', taskTrailer: 'T-2' },
];

const goodTags = ['R-1', 'R-2'];

const run = (over = {}) => checkTraceability({
  specText: goodSpec,
  tasksText: goodTasks,
  commits: goodCommits,
  testTags: goodTags,
  ...over,
});

describe('R-3: traceability CI — the chain is checked end to end', () => {
  it('passes when every link is present', () => {
    const r = run();
    expect(r.ok).toBe(true);
    expect(r.failures).toEqual([]);
  });

  it('fails on an unapproved spec', () => {
    const r = run({ specText: goodSpec.replace('APPROVED', 'DRAFT') });
    expect(r.ok).toBe(false);
    expect(r.failures.some((f) => f.rule === 'unapproved-spec')).toBe(true);
  });

  it('fails on a commit with no task id', () => {
    const r = run({ commits: [{ sha: 'c3', taskTrailer: null }] });
    expect(r.ok).toBe(false);
    expect(r.failures.some((f) => f.rule === 'commit-without-task')).toBe(true);
  });

  it('fails on a task with no requirement', () => {
    const r = run({ tasksText: '# Tasks\n\n- [ ] T-9 — an orphan task\n' });
    expect(r.ok).toBe(false);
    expect(r.failures.some((f) => f.rule === 'task-without-requirement')).toBe(true);
  });

  it('fails on a requirement with no test', () => {
    const r = run({ testTags: ['R-1'] }); // R-2 is left untested
    expect(r.ok).toBe(false);
    expect(r.failures.some((f) => f.rule === 'requirement-without-test')).toBe(true);
  });

  it('parses task ids and the requirements they carry', () => {
    expect(parseTasks(goodTasks)).toEqual([
      { id: 'T-1', requirements: ['R-1'] },
      { id: 'T-2', requirements: ['R-2'] },
    ]);
  });

  it('extracts requirement ids from a spec', () => {
    expect(extractRequirements(goodSpec)).toEqual(['R-1', 'R-2']);
  });
});