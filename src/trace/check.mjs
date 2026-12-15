// Traceability checker — validates the R-# -> T-# -> commit-trailer -> test chain.
//
// Pure (no I/O): the CI collector gathers specText / tasksText / commits /
// testTags and passes them in; the unit tests pass fixtures. The four rules
// mirror the completion bar:
//
//   1. the spec carries an APPROVED marker        (else: unapproved-spec)
//   2. every task maps to >=1 requirement          (else: task-without-requirement)
//   3. every requirement has >=1 test              (else: requirement-without-test)
//   4. every commit carries a Task: T-# that exists (else: commit-without-task /
//                                                      commit-task-unknown)

export function parseTasks(tasksText) {
  const tasks = [];
  for (const line of String(tasksText).split('\n')) {
    const idMatch = line.match(/\b(T-\d+)\b/);
    if (!idMatch) continue;
    const requirements = [...new Set(line.match(/\bR-\d+\b/g) || [])];
    tasks.push({ id: idMatch[1], requirements });
  }
  return tasks;
}

export function extractRequirements(specText) {
  return [...new Set(String(specText).match(/\bR-\d+\b/g) || [])];
}

export function checkTraceability({ specText, tasksText, commits, testTags }) {
  const failures = [];
  const requirements = extractRequirements(specText);
  const tasks = parseTasks(tasksText);
  const taskIds = new Set(tasks.map((t) => t.id));

  if (!/\bAPPROVED\b/.test(String(specText))) {
    failures.push({ rule: 'unapproved-spec', message: 'Spec carries no APPROVED marker.' });
  }
  for (const t of tasks) {
    if (t.requirements.length === 0) {
      failures.push({ rule: 'task-without-requirement', message: `Task ${t.id} maps to no requirement.` });
    }
  }
  const tagged = new Set(testTags);
  for (const r of requirements) {
    if (!tagged.has(r)) {
      failures.push({ rule: 'requirement-without-test', message: `Requirement ${r} has no test.` });
    }
  }
  for (const c of commits) {
    if (!c.taskTrailer) {
      failures.push({ rule: 'commit-without-task', message: `Commit ${c.sha} has no "Task: T-#" trailer.` });
    } else if (!taskIds.has(c.taskTrailer)) {
      failures.push({ rule: 'commit-task-unknown', message: `Commit ${c.sha} references ${c.taskTrailer}, which is not in tasks.md.` });
    }
  }
  return { ok: failures.length === 0, failures, requirements, tasks };
}