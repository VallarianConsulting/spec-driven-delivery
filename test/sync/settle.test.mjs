import { describe, it, expect, afterEach } from 'vitest';
import { startMockGithub } from './mock-github.mjs';
import { createGithubTracker } from '../../src/sync/github.mjs';
import { syncTasks } from '../../src/sync/sync.mjs';

const task = (n) => ({ id: `T-00${n}`, title: `t${n}`, text: `t${n}`, frs: [], done: false, specDir: 'specs/009-demo', statements: {} });
let mock;
afterEach(() => mock?.close());

// Found by the live run against real GitHub: the issues list lagged the create by
// seconds, so an immediate rerun saw nothing and created every issue again.
// R: FR-217
describe('wait for created issues to be listable (FR-217)', () => {
  it('under list lag, a rerun started right after the first run creates nothing', async () => {
    mock = await startMockGithub({ listLagMs: 150 });
    const tracker = createGithubTracker({ baseUrl: mock.baseUrl, token: mock.token, repo: mock.repo });
    const settle = { settleTimeoutMs: 3000, settleIntervalMs: 20 };
    const first = await syncTasks(tracker, [task(1), task(2)], settle);
    expect(first.created).toEqual(['T-001', 'T-002']);
    expect(first.notVisible).toEqual([]);
    const again = await syncTasks(tracker, [task(1), task(2)], settle);
    expect(again.created).toEqual([]);
    expect(again.unchanged).toEqual(['T-001', 'T-002']);
    expect(mock.state.issues).toHaveLength(2);
  });

  it('if the issues never become listable within the bound, reports them in notVisible instead of claiming a clean result', async () => {
    mock = await startMockGithub({ listLagMs: 60000 });
    const tracker = createGithubTracker({ baseUrl: mock.baseUrl, token: mock.token, repo: mock.repo });
    const res = await syncTasks(tracker, [task(1)], { settleTimeoutMs: 100, settleIntervalMs: 20 });
    expect(res.created).toEqual(['T-001']);
    expect(res.notVisible).toEqual(['T-001']);
  });

  it('a run that creates nothing does not wait', async () => {
    mock = await startMockGithub();
    const tracker = createGithubTracker({ baseUrl: mock.baseUrl, token: mock.token, repo: mock.repo });
    await syncTasks(tracker, [task(1)], { settleTimeoutMs: 1000, settleIntervalMs: 20 });
    const before = mock.mark();
    const res = await syncTasks(tracker, [task(1)], { settleTimeoutMs: 1000, settleIntervalMs: 20 });
    expect(res.notVisible).toEqual([]);
    expect(mock.since(before).filter((r) => r.path.endsWith('/issues'))).toHaveLength(1);
  });
});
