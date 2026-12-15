import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { startMockGithub } from './mock-github.mjs';
import { createGithubTracker } from '../../src/sync/github.mjs';
import { createPrSource, parseTrailers } from '../../src/sync/prs.mjs';
import { syncTasks, closeMergedPr } from '../../src/sync/sync.mjs';

const task = (n) => ({ id: `T-00${n}`, title: `task ${n}`, text: `task ${n}`, frs: [], done: false, specDir: 'specs/009-demo', statements: {} });

let mock, tracker, prs;
beforeEach(async () => {
  mock = await startMockGithub();
  tracker = createGithubTracker({ baseUrl: mock.baseUrl, token: mock.token, repo: mock.repo });
  prs = createPrSource({ baseUrl: mock.baseUrl, token: mock.token, repo: mock.repo, perPage: 2 });
  await syncTasks(tracker, [task(1), task(2), task(3)]);
});
afterEach(() => mock.close());

const commit = (sha, subject, ...trailers) => ({ sha, message: [subject, '', ...trailers].join('\n') });
const issue = (n) => mock.state.issues.find((i) => i.title.startsWith(`T-00${n} `));

describe('trailer parsing', () => {
  it('reads Task: T-### lines anywhere in the message, several per commit', () => {
    expect(parseTrailers('subject\n\nbody text Task: T-9 inline is not a trailer\n\nTask: T-001\nTask: T-002\nCo-Authored-By: x')).toEqual(['T-001', 'T-002']);
  });
});

// R: FR-205
describe('close on merge (FR-205)', () => {
  it('a merged PR whose commits carry Task trailers closes those task issues and comments the PR number', async () => {
    mock.state.prs.set(7, {
      merged: true,
      commits: [commit('a1', 'one', 'Task: T-001'), commit('b2', 'two', 'Task: T-002'), commit('c3', 'three', 'Task: T-001')],
    });
    const res = await closeMergedPr(tracker, prs, 7);
    expect(res.closed).toEqual(['T-001', 'T-002']);
    expect(issue(1).state).toBe('closed');
    expect(issue(1).state_reason).toBe('completed');
    expect(issue(2).state).toBe('closed');
    expect(issue(3).state).toBe('open');
    expect(issue(1).comments.join(' ')).toContain('#7');
  });
});

// R: FR-206
describe('no-op cases (FR-206)', () => {
  it('a PR that is not merged changes nothing', async () => {
    mock.state.prs.set(8, { merged: false, commits: [commit('a1', 'one', 'Task: T-001')] });
    const before = mock.mark();
    const res = await closeMergedPr(tracker, prs, 8);
    expect(res).toMatchObject({ merged: false, closed: [] });
    expect(mock.since(before).filter((r) => r.method !== 'GET')).toEqual([]);
    expect(issue(1).state).toBe('open');
  });

  it('a trailer with no issue is reported as unmatched and nothing is created', async () => {
    mock.state.prs.set(9, { merged: true, commits: [commit('a1', 'one', 'Task: T-777')] });
    const res = await closeMergedPr(tracker, prs, 9);
    expect(res.unmatched).toEqual(['T-777']);
    expect(res.closed).toEqual([]);
    expect(mock.state.issues).toHaveLength(3);
  });

  it('an already closed issue is left alone, and a second run is a no-op', async () => {
    mock.state.prs.set(10, { merged: true, commits: [commit('a1', 'one', 'Task: T-001')] });
    await closeMergedPr(tracker, prs, 10);
    const before = mock.mark();
    const again = await closeMergedPr(tracker, prs, 10);
    expect(again.closed).toEqual([]);
    expect(again.alreadyClosed).toEqual(['T-001']);
    expect(mock.since(before).filter((r) => r.method !== 'GET')).toEqual([]);
  });
});
