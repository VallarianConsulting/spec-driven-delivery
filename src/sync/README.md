# Issue sync (spec 003)

Mirrors `specs/*/tasks.md` into GitHub Issues or Jira Cloud: one issue per `T-###` task,
updated in place when the task changes, closed when the PR that carries the task merges.

```
node src/sync/cli.mjs sync --tracker github [--repo owner/name] [--dry-run]
node src/sync/cli.mjs close-merged --tracker github --pr 42 [--dry-run]
node src/sync/cli.mjs sync --tracker jira
```

No dependencies to install (Node 22+). Credentials come only from the environment:
`GITHUB_TOKEN`, `GITHUB_REPOSITORY`, `GITHUB_API_URL` (default api.github.com), and for Jira
`JIRA_BASE_URL`, `JIRA_EMAIL`, `JIRA_API_TOKEN`, `JIRA_PROJECT`. There is no `--token` option.

## Contract (both trackers)

| Behaviour | GitHub | Jira Cloud REST v3 |
|---|---|---|
| Stable match marker | first body line `<!-- sdd-task: T-001 -->`, label `sdd-task` to list | label `sdd-T-001`, label `sdd-task` to list |
| List existing | `GET /repos/{repo}/issues?labels=sdd-task&state=all` (paged) | `POST /rest/api/3/search/jql` (paged by `nextPageToken`) |
| Create | `POST /repos/{repo}/issues` | `POST /rest/api/3/issue` (ADF description) |
| Update | `PATCH /repos/{repo}/issues/{n}` | `PUT /rest/api/3/issue/{key}` |
| Done on merge | comment + `PATCH state=closed` | `GET`/`POST /rest/api/3/issue/{key}/transitions`, the transition whose target status category is `done` |

A title is `T-### <title>`, where the title is the task description up to the first ` — `.
The body carries the task text, each FR id with its requirement statement from `spec.md`, and
a link to the spec. A rerun with unchanged tasks sends zero write requests. Tasks deleted from
tasks.md leave their issues alone.

## Close on merge: the chosen delivery

`.github/workflows/issue-sync.yml` runs on `pull_request: closed` with `merged == true` and
calls `close-merged --pr <n>`; the CLI reads that PR's commits through the API and parses the
`Task: T-###` trailers. (The alternative, a periodic scan of merged PRs, was not chosen: it
needs a schedule and acts late.) The same workflow runs `sync` on pushes to main that touch a
tasks.md. Jira runs in the same jobs when the repository variable `JIRA_BASE_URL` is set.

## Known limits

- Jira's `search/jql` is eventually consistent: an issue created seconds ago may be missing from
  an immediate rerun's lookup. Run the sync on push, not in a tight loop.
- Fork PRs get a read-only Actions token, so the workflow cannot close issues for them.
