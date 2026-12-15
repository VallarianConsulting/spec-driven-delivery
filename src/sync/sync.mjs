// Tracker-agnostic sync (spec 003). A tracker implements:
//   render(task)                  -> { title, body }   (shape is tracker-specific)
//   list()                        -> Map taskId -> { key, duplicates, ... }
//   isCurrent(item, rendered)     -> boolean
//   create(task, rendered)        -> { key }
//   update(item, task, rendered)  -> void
// The same loop drives GitHub and Jira, which is what "same contract" means.

/**
 * Create or update one issue per task. Idempotent: a task whose issue is already
 * current causes no write (FR-203). A dry run plans without writing (FR-215).
 */
export async function syncTasks(tracker, tasks, { dryRun = false, settleTimeoutMs = 30000, settleIntervalMs = 1000 } = {}) {
  const existing = await tracker.list();
  const result = { created: [], updated: [], unchanged: [], duplicates: [], notVisible: [] };
  for (const task of tasks) {
    const rendered = tracker.render(task);
    const item = existing.get(task.id);
    if (!item) {
      if (!dryRun) await tracker.create(task, rendered);
      result.created.push(task.id);
      continue;
    }
    if (item.duplicates?.length) result.duplicates.push({ id: task.id, numbers: [item.key, ...item.duplicates].sort((a, b) => String(a).localeCompare(String(b), undefined, { numeric: true })) });
    if (tracker.isCurrent(item, rendered)) {
      result.unchanged.push(task.id);
    } else {
      if (!dryRun) await tracker.update(item, task, rendered);
      result.updated.push(task.id);
    }
  }
  // FR-217: both trackers list with read-after-write lag (seen live on GitHub: seconds).
  // Do not return until the issues just created are listable, or a rerun right after
  // this one would not see them and would create them again.
  if (!dryRun && result.created.length) {
    result.notVisible = await waitUntilListed(tracker, result.created, { timeoutMs: settleTimeoutMs, intervalMs: settleIntervalMs });
  }
  return result;
}

/** Poll tracker.list() until every id is present; returns the ids still missing at the deadline. */
export async function waitUntilListed(tracker, ids, { timeoutMs, intervalMs }) {
  const deadline = Date.now() + timeoutMs;
  for (;;) {
    const listed = await tracker.list();
    const missing = ids.filter((id) => !listed.has(id));
    if (missing.length === 0 || Date.now() >= deadline) return missing;
    await new Promise((r) => setTimeout(r, intervalMs));
  }
}

/**
 * Close the task issues named by a merged PR's `Task:` trailers (FR-205).
 * No change when the PR is not merged, the task has no issue, or the issue is
 * already closed (FR-206). `prSource.taskIdsForPr(pr)` -> { merged, taskIds }.
 * Extra tracker contract: isClosed(item), close(item, { pr }).
 */
export async function closeMergedPr(tracker, prSource, pr, { dryRun = false } = {}) {
  const { merged, taskIds } = await prSource.taskIdsForPr(pr);
  const result = { pr, merged, closed: [], alreadyClosed: [], unmatched: [] };
  if (!merged || taskIds.length === 0) return result;
  const existing = await tracker.list();
  for (const id of taskIds) {
    const item = existing.get(id);
    if (!item) result.unmatched.push(id);
    else if (tracker.isClosed(item)) result.alreadyClosed.push(id);
    else {
      if (!dryRun) await tracker.close(item, { pr });
      result.closed.push(id);
    }
  }
  return result;
}
