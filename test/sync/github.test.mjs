import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { startMockGithub } from './mock-github.mjs';
import { createGithubTracker } from '../../src/sync/github.mjs';
import { syncTasks } from '../../src/sync/sync.mjs';
import { TrackerError } from '../../src/sync/http.mjs';

const task = (over = {}) => ({
  id: 'T-001',
  title: 'parser',
  text: 'parser — src/a.mjs and the tests',
  frs: ['FR-001'],
  done: false,
  specDir: 'specs/009-demo',
  statements: { 'FR-001': 'When a thing happens, the system shall do X.' },
  ...over,
});

let mock;
let tracker;
beforeEach(async () => {
  mock = await startMockGithub();
  tracker = createGithubTracker({ baseUrl: mock.baseUrl, token: mock.token, repo: mock.repo, perPage: 2 });
});
afterEach(() => mock.close());

// R: FR-202
describe('create (FR-202)', () => {
  it('creates one issue per task: T-id + title, marker, FR statements, spec link', async () => {
    const res = await syncTasks(tracker, [task(), task({ id: 'T-002', title: 'second', text: 'second', frs: [], statements: {} })]);
    expect(res.created).toEqual(['T-001', 'T-002']);
    expect(mock.state.issues).toHaveLength(2);
    const [a] = mock.state.issues;
    expect(a.title).toBe('T-001 parser');
    expect(a.body.split('\n')[0]).toBe('<!-- sdd-task: T-001 -->');
    expect(a.body).toContain('parser — src/a.mjs and the tests');
    expect(a.body).toContain('FR-001');
    expect(a.body).toContain('When a thing happens, the system shall do X.');
    expect(a.body).toContain('/specs/009-demo/spec.md');
    expect(a.labels.map((l) => l.name)).toContain('sdd-task');
    expect(mock.state.labels.has('sdd-task')).toBe(true);
  });
});

// R: FR-203
describe('idempotent rerun (FR-203)', () => {
  it('a second run sends zero write requests and reports created 0 updated 0', async () => {
    await syncTasks(tracker, [task(), task({ id: 'T-002', title: 'second', text: 'second' })]);
    const before = mock.mark();
    const again = await syncTasks(tracker, [task(), task({ id: 'T-002', title: 'second', text: 'second' })]);
    expect(again.created).toEqual([]);
    expect(again.updated).toEqual([]);
    expect(again.unchanged).toEqual(['T-001', 'T-002']);
    expect(mock.since(before).filter((r) => r.method !== 'GET')).toEqual([]);
    expect(mock.state.issues).toHaveLength(2);
  });
});

// R: FR-204
describe('update in place (FR-204)', () => {
  it('a changed task title updates the same issue and creates no duplicate', async () => {
    await syncTasks(tracker, [task()]);
    const number = mock.state.issues[0].number;
    const res = await syncTasks(tracker, [task({ title: 'parser, renamed', text: 'parser, renamed — src/a.mjs' })]);
    expect(res.created).toEqual([]);
    expect(res.updated).toEqual(['T-001']);
    expect(mock.state.issues).toHaveLength(1);
    expect(mock.state.issues[0].number).toBe(number);
    expect(mock.state.issues[0].title).toBe('T-001 parser, renamed');
    expect(mock.state.issues[0].body).toContain('parser, renamed — src/a.mjs');
  });

  it('an issue renamed by hand is matched by marker, repaired, never duplicated; closed state is kept', async () => {
    await syncTasks(tracker, [task()]);
    mock.state.issues[0].title = 'something a human typed';
    mock.state.issues[0].state = 'closed';
    const res = await syncTasks(tracker, [task()]);
    expect(res.updated).toEqual(['T-001']);
    expect(mock.state.issues).toHaveLength(1);
    expect(mock.state.issues[0].title).toBe('T-001 parser');
    expect(mock.state.issues[0].state).toBe('closed');
  });
});

// R: FR-207
describe('stable marker (FR-207)', () => {
  it('with two issues carrying one marker, updates only the lowest-numbered and reports the duplicate', async () => {
    await syncTasks(tracker, [task()]);
    const first = mock.state.issues[0];
    mock.state.issues.push({ ...first, number: 99, title: 'T-001 stale copy', labels: [...first.labels] });
    first.title = 'T-001 drifted';
    const res = await syncTasks(tracker, [task()]);
    expect(res.duplicates).toEqual([{ id: 'T-001', numbers: [1, 99] }]);
    expect(first.title).toBe('T-001 parser');
    expect(mock.state.issues.find((i) => i.number === 99).title).toBe('T-001 stale copy');
    expect(mock.state.issues).toHaveLength(2);
  });
});

// R: FR-208
describe('pagination (FR-208)', () => {
  it('reads every page, so 5 existing issues across pages yield zero creates on rerun', async () => {
    const tasks = [1, 2, 3, 4, 5].map((n) => task({ id: `T-00${n}`, title: `t${n}`, text: `t${n}` }));
    await syncTasks(tracker, tasks);
    expect(mock.state.issues).toHaveLength(5);
    const before = mock.mark();
    const again = await syncTasks(tracker, tasks);
    expect(again.created).toEqual([]);
    const pages = mock.since(before).filter((r) => r.path.endsWith('/issues')).map((r) => r.query.page);
    expect(pages).toEqual(['1', '2', '3']);
  });
});

// R: FR-214
describe('errors fail loudly (FR-214)', () => {
  it('a 500 on create rejects with method, path and status', async () => {
    mock.failNext('POST', /\/issues$/, 500);
    const err = await syncTasks(tracker, [task()]).catch((e) => e);
    expect(err).toBeInstanceOf(TrackerError);
    expect(err.status).toBe(500);
    expect(err.message).toMatch(/POST \/repos\/acme\/widgets\/issues.*500/);
  });

  it('a bad token (401) rejects rather than reporting success', async () => {
    const bad = createGithubTracker({ baseUrl: mock.baseUrl, token: 'wrong', repo: mock.repo });
    const err = await syncTasks(bad, [task()]).catch((e) => e);
    expect(err).toBeInstanceOf(TrackerError);
    expect(err.status).toBe(401);
  });
});
