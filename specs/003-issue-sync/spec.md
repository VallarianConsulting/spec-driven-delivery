---
paths:
  - src/sync/
  - .github/workflows/issue-sync.yml
---
# Spec: issue sync (VAL-1419, spec 003)

Status: APPROVED
APPROVED: Kira-prime (product owner for Vallarian internal use) 2026-12-15
Approval: pending. A human (Kira-prime) replaces the Status line above with `Status: APPROVED` after review. The builder never writes it.

## Scope

A CLI that mirrors `specs/*/tasks.md` into an issue tracker: one issue per task, kept
in step as the task changes, closed when the task's pull request merges. Two trackers
share one contract: GitHub Issues and Jira Cloud (REST v3). The trace chain
(FR-### -> `T-###` -> `Task: T-###` commit trailer -> tagged test) is the input: the
trailer is how a merged PR finds its issues.

Out of scope: the discovery agent, the trace gate, the `.claude/` pack (spec 004), the
pilot. Tasks deleted from tasks.md are not closed or deleted in the tracker (a human
decides). Reopening closed issues is out of scope.

## Task line format (input, set by Spec Kit tasks.md and the trace gate)

`- [ ] T-### (FR-###, FR-###) description text`. The task title is the description up
to the first ` — ` (em dash) separator, or the whole description when there is none,
capped at 200 characters. The issue title is `T-### <title>`.

## Design decisions (builder proposals for the approver)

- **Match marker (GitHub):** a hidden HTML comment `<!-- sdd-task: T-### -->` as the
  first line of the issue body, plus the shared label `sdd-task` used to list issues.
  Title is never used for matching, so a title edit cannot create a duplicate.
- **Match marker (Jira):** a label `sdd-T-###` on the issue, plus the shared label
  `sdd-task`. Issue lookup uses `POST /rest/api/3/search/jql` (the replacement for the
  removed `/rest/api/3/search`), paginated by `nextPageToken`.
- **Close on merge, delivery choice:** a small GitHub Action (`issue-sync.yml`) on
  `pull_request: closed` with `merged == true` runs `close-merged --pr <n>`; the CLI
  reads the PR's commits through the API and parses their trailers. Chosen over a
  periodic merged-PR scan because it acts at merge time and needs no schedule. The same
  workflow runs `sync` on pushes to main that touch a tasks.md.
- **Jira description:** Atlassian Document Format (ADF), `version: 1` doc of paragraphs.
- **Jira Done:** the transition whose target status has category key `done`, found by
  listing `/rest/api/3/issue/{key}/transitions`, never a hard-coded transition id.

## Requirements

EARS form; each is proven one-to-one by a test tagged with its id in `test/sync/`.

- **FR-201**: When the sync reads a tasks.md, it shall produce one record per line that
  carries a `T-###` id, holding the id, the title, the full task text, the FR-### ids on
  that line and the spec directory the file belongs to.
- **FR-202**: When a task has no matching issue in the GitHub tracker, the sync shall
  create exactly one issue titled `T-### <title>` whose body carries the hidden marker,
  the task text, each FR id with its requirement statement from spec.md, and a link to
  that spec.
- **FR-203**: While tasks.md is unchanged since the last sync, when the sync runs again,
  it shall create no issue and update no issue (zero write requests).
- **FR-204**: When a task's title or text has changed, the sync shall update the
  existing issue in place and shall not create a second issue for that task.
- **FR-205**: When a pull request has merged and its commits carry `Task: T-###`
  trailers, the sync's close-merged command shall close each still-open issue of those
  tasks and comment the PR number on it.
- **FR-206**: If the pull request is not merged, or a trailer names a task that has no
  issue, or the issue is already closed, then close-merged shall make no change to that
  issue, report the case and exit 0.
- **FR-207**: When more than one issue carries the same task marker, the sync shall
  update only the lowest-numbered one and report the duplicate.
- **FR-208**: While the tracker holds more issues than one page, the sync shall read
  every page before deciding what to create.
- **FR-209**: When a task has no matching Jira issue, the Jira adapter shall create it
  with `POST /rest/api/3/issue` carrying the summary `T-### <title>`, an ADF description
  (task text, FR statements, spec link) and the labels `sdd-task` and `sdd-T-###`.
- **FR-210**: While Jira tasks are unchanged, when the Jira sync runs again, it shall
  create nothing and update nothing; when a task title or text changed, it shall update
  the matched issue with `PUT /rest/api/3/issue/{key}` and create no duplicate.
- **FR-211**: When close-merged names a task whose Jira issue is not yet Done, the Jira
  adapter shall list that issue's transitions and post the one whose target status
  category is `done`; when the issue is already Done it shall post nothing.
- **FR-212**: When the Jira adapter looks up existing issues, it shall call
  `POST /rest/api/3/search/jql` and follow `nextPageToken` until the last page, and
  shall not call the removed `/rest/api/3/search`.
- **FR-213**: When the CLI starts, it shall read credentials only from environment
  variables (`GITHUB_TOKEN`; `JIRA_BASE_URL`, `JIRA_EMAIL`, `JIRA_API_TOKEN`), and if one
  that the chosen tracker needs is unset it shall exit non-zero naming the variable.
- **FR-214**: If the tracker answers a request with an error status, the sync shall exit
  non-zero reporting the method, path and status, and shall not report success.
- **FR-215**: Where `--dry-run` is given, the sync shall print the creates and updates it
  would make and shall send no write request.
- **FR-216**: When a pull request closes with `merged == true`, the shipped workflow
  `.github/workflows/issue-sync.yml` shall run close-merged for that PR number; it shall
  not run it for a PR closed without merge; and when a push to main touches a tasks.md
  it shall run sync.
- **FR-217**: When the sync has created issues, it shall not finish until a listing shows
  every one of them, or a bounded wait (default 30 s) ends, and in the second case it shall
  report those task ids as not yet listable (a rerun straight after would otherwise create
  them again; found by the live run, GitHub's list lags a create by seconds).

## Definition of working

`node src/sync/cli.mjs sync --tracker github --repo <owner/name>` run twice against a
real repository prints `created 0 updated 0` the second time; after a PR with a
`Task: T-###` trailer merges, `close-merged --pr <n>` closes that task's issue. Proven
offline against mock HTTP servers in `npx vitest run`, and once live against a throwaway
repository (the report states which).
