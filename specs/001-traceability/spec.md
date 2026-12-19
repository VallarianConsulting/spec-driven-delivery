---
paths:
  - scripts/trace/
  - src/trace/
  - .github/workflows/
---
# Spec: traceability CI (VAL-1419, Principle II)

Status: APPROVED
APPROVED: Kira-prime (product owner for Vallarian internal use) 2026-12-15

## Scope

The CI gate that enforces the constitution's Principle II on every pull request:
requirement id (FR-###) in an approved spec → task id (T-###) in tasks.md →
commit trailer (`Task: T-###`) → a test tagged with the FR-###. The trace report
is derived from the repo (grep of ids), never hand-typed. A PR touching a
spec'd area without touching its spec is flagged for a human decision, not
auto-failed.

Out of scope: the discovery agent (src/discover/), issues sync, the Claude Code
pack, the pilot — other lanes of VAL-1419.

## Requirements

EARS form ("While <state>, when <trigger>, the <system> shall <response>");
each is testable one-to-one (the proving test is named in test/trace.test.mjs).

- **FR-001**: While a spec exists, when the PR's spec carries no human APPROVED
  marker — including a DRAFT line that merely mentions the word APPROVED — the
  check shall fail with `unapproved-spec`.
- **FR-002**: While a spec exists, when it carries an open
  `[NEEDS CLARIFICATION: ...]` marker, the check shall fail with
  `open-clarification` (approval is blocked while any marker remains).
- **FR-003**: While a spec exists, when its open-decisions.md carries an entry
  whose status is open/pending/blocked/unresolved, the check shall fail with
  `open-decision`; a decided entry shall not block.
- **FR-004**: While the trace system is active, when a PR commit carries no
  `Task: T-###` trailer line, the check shall fail with `commit-without-task`;
  when the trailer names a task absent from every tasks.md, it shall fail with
  `commit-task-unknown`; when the trailer names a task that maps to no
  requirement, it shall fail with `commit-without-requirement`.
- **FR-005**: While a task exists, when it maps to no FR-### on its own line,
  the check shall fail with `task-without-requirement`.
- **FR-006**: While a requirement exists, when no test carries an
  `R: FR-###` tag naming it, the check shall fail with
  `requirement-without-test`.
- **FR-007**: When a test is tagged to an FR-### no spec defines, the check
  shall fail with `orphan-test` (orphans fail in BOTH directions).
- **FR-008**: When a PR touches files inside a spec's declared `paths:` areas
  without touching that spec, the check shall flag it for a human decision and
  shall NOT fail.
- **FR-009**: The trace report shall be derived by the check from the ids found
  in spec/tasks/commits/tests; changing the ids in the repo shall change the
  report. No part of it is hand-typed.
- **FR-010**: While several specs exist, the check shall validate every one of
  them and cover test tags across all of them.
- **FR-011**: While no spec exists in the repo, the check shall report the
  bootstrap state and not fail (traceability activates with the first spec).
- **FR-012**: The check shall parse the locked id format: FR-### requirements,
  T-### tasks, `Task: T-###` trailers, `R: FR-###` test tags, frontmatter
  `paths:` areas.
- **FR-013**: When the same FR id is defined in two specs, the check shall fail
  with `duplicate-requirement`. Id blocks keep this from happening by
  convention: FR ids are unique repo-wide, blocked per spec — spec 001 owns
  FR-0xx, spec 002 owns FR-1xx (Kira-prime, 2026-12-15).
- **FR-014**: While the trace system is active, when a PR commit is a merge
  commit (more than one parent), the check shall exempt it from the commit-trailer
  rules ONLY when its tree equals the tree `git merge-tree --write-tree` computes
  from its parents — a clean merge introduces no change of its own. A merge with
  resolution edits, or a fake two-parent commit whose tree differs from the
  computed one, shall require a `Task: T-###` trailer and shall otherwise fail
  (Kira-prime, 2026-12-15; semantics corrected by Cyber, 2026-12-15).
- **FR-015**: While the trace system is active, when a PR commit in the range is
  an ancestor of the first commit IN THAT RANGE that added a spec file, the check
  shall exempt it from the commit-trailer rules — it predates the trace system's
  activation in the range. The first spec commit itself is NOT exempt, and when
  no commit in the range adds a spec file, no commit is exempt under this rule
  (Kira-prime, 2026-12-15; wording corrected to the implemented semantics by
  Cyber, 2026-12-15).
- **FR-016**: While the trace system is active, when a PR commit that would trip
  a commit-trailer rule touches only files carrying a documentation extension
  (`.md`, `.adoc`, `.txt`, `.rst`) outside every spec's declared `paths:` areas,
  the check shall flag it for a human decision and shall NOT fail. A file under a
  `docs/` directory WITHOUT a documentation extension (e.g. `docs/notes.js`) is
  code, not documentation (Kira-prime, 2026-12-15; extension rule by Cyber,
  2026-12-15).
- **FR-017**: While the trace system is active, when the collector writes its
  `--json-out`, it shall include a derived dashboard block — per-spec approval
  facts (approver line, date, open-question count), each requirement's EARS text
  with its tasks, commits and test tags, and the counts of specs, requirements,
  tasks and tests — all derived from the same repo data the check consumes,
  nothing hand-typed (spec 005, Kira-prime, 2026-12-15).
- **FR-018**: While a task exists, when it cites an FR-### that no spec defines
  (a `- **FR-###**:` definition line in any `specs/*/spec.md`; the FR namespace is
  repo-wide, so an FR defined in another spec counts), the check shall fail with
  `task-cites-unknown-requirement`, naming the task, its tasks.md and the FR, keyed
  on that tasks.md file + task id + FR id so the ratchet applies unchanged
  (VAL-1496; seen on PR #353 where T-2040 cited FR-752 before spec 006 defined it).

## Conventions the pipeline must follow (agreed with Archie, 2026-12-15)

- A task's requirement references live on the task's own line
  (`- [ ] T-001 (FR-001) description`).
- Test tags are comment lines carrying `R: FR-###` (one id per line).
- Spec areas are path prefixes in frontmatter `paths:`.
- The APPROVED marker is a line whose value is APPROVED
  (`Status: APPROVED` or `APPROVED: <who> <date>`), never a mention in prose.
- Id blocks: FR ids are unique repo-wide, blocked per spec — spec 001 owns
  FR-0xx, spec 002 owns FR-1xx. `duplicate-requirement` (FR-013) is the guard
  when the convention breaks.
