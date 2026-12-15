# Tasks: issue sync (VAL-1419, spec 003)

Each task is one commit ending `Task: T-###`; tests are written first (red), then code.

- [ ] T-201 (FR-201) tasks.md parser and spec requirement index — src/sync/tasks.mjs, test/sync/tasks.test.mjs
- [ ] T-202 (FR-202, FR-203, FR-204, FR-207, FR-208, FR-214) sync core and GitHub tracker — src/sync/sync.mjs, src/sync/github.mjs, test/sync/github.test.mjs against a local mock GitHub server
- [ ] T-203 (FR-205, FR-206) close-merged for GitHub — read a merged PR's commit trailers and close the task issues
- [ ] T-204 (FR-209, FR-210, FR-211, FR-212) Jira Cloud REST v3 adapter — ADF description, search/jql, transitions, against a mock Jira server
- [ ] T-205 (FR-213, FR-215) CLI — src/sync/cli.mjs with env-only credentials and --dry-run
- [ ] T-206 (FR-216) workflow and docs — .github/workflows/issue-sync.yml, src/sync/README.md
- [ ] T-207 (FR-217) wait for created issues to be listable — found by the live run against real GitHub; src/sync/sync.mjs, test/sync/settle.test.mjs
