# Tasks: spec 009 connectors

## Lane 0: this spec

- [x] T-900 (FR-970) write the spec, plan and tasks and put them up for review; no code under the spec's paths until a person writes the APPROVED line: specs/009-connectors/spec.md, specs/009-connectors/plan.md, specs/009-connectors/tasks.md; test/pack/hook.test.mjs (the approval hook, spec 004), red first.

## Lane A: the settings file

- [x] T-901 (FR-900, FR-901) the one definition, spec.config.schema.json and docs/SETTINGS.md generated from it, with the two drift tests: src/config/definition.mjs, src/config/doc.mjs, spec.config.schema.json, docs/SETTINGS.md, kit/init.mjs; test/config-schema.test.mjs, red first.
- [x] T-902 (FR-902, FR-903, FR-904) the loader and its errors (all problems at once, closest key, JSON line and column, no secrets) used by the CLI, the dashboard, the MCP connector and notify: src/config/load.mjs, src/discover/spec-cli.mjs, src/dashboard/server.mjs, src/connector/server.mjs, src/notify/index.mjs; test/config-errors.test.mjs, red first.
- [x] T-903 (FR-905, FR-906, FR-908, FR-909, FR-912) roles: the task-to-role table, per-role models and key guards, env overrides, and the unchanged single-model behaviour: src/config/roles.mjs, src/discover/model.mjs; test/model-roles.test.mjs, test/discover-v2-model.test.mjs, red first.
- [x] T-904 (FR-907, FR-910) the shared budget with per-role prices and per-role counts, and the Fable default: src/discover/v2.mjs, src/discover/model.mjs, src/dashboard/view.mjs; test/model-roles-budget.test.mjs, red first.
- [x] T-905 (FR-913) the `spec config check` and `spec config doc` verbs: src/discover/spec-cli.mjs, src/config/load.mjs; test/config-check.test.mjs, red first.

## Lane B: stored connections

- [x] T-910 (FR-920, FR-921, FR-922, FR-923) the encrypted store, key handling, atomic write, lock, and the no-secrets-anywhere test: src/connectors/store.mjs; test/connectors-store.test.mjs, red first.
- [x] T-911 (FR-924, FR-925) `spec connect status`, the Connections view, and no credential endpoint on the dashboard or the MCP connector: src/discover/spec-cli.mjs, src/dashboard/server.mjs, src/dashboard/public/connections.html, src/connector/server.mjs; test/connectors-surface.test.mjs, red first.

## Lane C: Linear

- [x] T-920 (FR-930, FR-931, FR-932) the OAuth connect through the shared app: PKCE, state, user actor, fixed loopback listener, exact scopes, granted-scope check, and docs/CONNECT-LINEAR.md: src/connectors/oauth-loopback.mjs, src/connectors/linear-oauth.mjs, docs/CONNECT-LINEAR.md; test/connectors-linear-oauth.test.mjs, red first.
- [x] T-921 (FR-933, FR-934) the team, project and epic pickers, the validated config edit, and the workspace check: src/connectors/linear.mjs, src/config/edit.mjs; test/connectors-linear-pick.test.mjs, red first.
- [x] T-922 (FR-935, FR-942, FR-936, FR-943, FR-941) push into an existing epic or Linear Project, the via-Spec-tool footer, created as the connected person, the marker lookup, ids recorded as created, Bearer auth and the API-key fallback, and status reads on the connection: src/discover/tickets.mjs, src/connectors/linear.mjs, src/discover/ticket-status.mjs; test/connectors-linear-push.test.mjs, red first.
- [ ] T-923 (FR-937, FR-938, FR-939, FR-940) refresh, revoked-mid-push, transient errors and `spec connect revoke`: src/connectors/linear.mjs, src/connectors/store.mjs, src/discover/spec-cli.mjs; test/connectors-linear-revoke.test.mjs, red first.

## Lane D: GitHub

- [ ] T-930 (FR-950, FR-951) the shared App's manifest (Vallarian's one-time setup), the device flow, the read-only permissions test and docs/CONNECT-GITHUB.md: src/connectors/github-device.mjs, kit/templates/github-app-manifest.json, docs/CONNECT-GITHUB.md; test/connectors-github-oauth.test.mjs, red first.
- [ ] T-931 (FR-952, FR-953) the read-only client, `evidence_repos`, the `owner/name@ref:path[:line]` citation and the private-repo refusal: src/connectors/github.mjs, src/discover/engine.mjs, src/discover/v2.mjs; test/connectors-github-evidence.test.mjs, red first.
- [ ] T-932 (FR-954) refresh, revoke and reset for the GitHub connection on the same store: src/connectors/github.mjs, src/connectors/store.mjs; test/connectors-github-lifecycle.test.mjs, red first.
- [ ] T-933 (FR-955, FR-956) `spec tickets --link`: pull requests to Linear attachments by `Task: T-###`, once each, GitHub untouched, and src/sync unchanged: src/connectors/link.mjs, src/sync/prs.mjs (read only); test/connectors-link.test.mjs, red first.

## Lane E: the operator's way in, and acceptance

- [ ] T-940 (FR-960, FR-961, FR-962, FR-963) `spec connect reset`, safe mode, the operator log, and local work still running with everything broken: src/discover/spec-cli.mjs, src/connectors/store.mjs, src/config/load.mjs; test/connectors-operator.test.mjs, red first.
- [ ] T-941 (FR-971) the acceptance run on a fresh workspace and repo, one spec end to end, tickets into an existing epic, recorded verbatim: docs/CONNECTORS-PROOF.md; test/connectors-acceptance.test.mjs (stand-in servers, the same steps), red first.
- [ ] T-942 (FR-911) after Eric says testing is done: this repo's spec.config.json and kit/templates/spec.config.json name Fable explicitly: spec.config.json, kit/templates/spec.config.json, kit/templates/spec-model.md; test/config-default-model.test.mjs, red first.
