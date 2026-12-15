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
export async function syncTasks(tracker, tasks, { dryRun = false } = {}) {
  const existing = await tracker.list();
  const result = { created: [], updated: [], unchanged: [], duplicates: [] };
  for (const task of tasks) {
    const rendered = tracker.render(task);
    const item = existing.get(task.id);
    if (!item) {
      if (!dryRun) await tracker.create(task, rendered);
      result.created.push(task.id);
      continue;
    }
    if (item.duplicates?.length) result.duplicates.push({ id: task.id, numbers: [item.key, ...item.duplicates].sort((a, b) => a - b) });
    if (tracker.isCurrent(item, rendered)) {
      result.unchanged.push(task.id);
    } else {
      if (!dryRun) await tracker.update(item, task, rendered);
      result.updated.push(task.id);
    }
  }
  return result;
}
