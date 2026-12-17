# Plan: spec 009 connectors

Status: DRAFT, written with the spec for review. Nothing here is built.

## What changes, in the real files

| Area | Today (read from main) | After this spec |
|---|---|---|
| Model choice | `resolveModel` in src/discover/model.mjs returns one model for all 16 tasks | `resolveModel` returns a router that maps a task to its role (table in `src/config/roles.mjs`) and builds one model per role with the existing `AnthropicModel` and `OpenAICompatibleModel`; the key guards move into a function each role calls |
| Settings | `config()` in spec-cli.mjs, `startDashboard({config})`, `createServer` and `loadNotifyConfig` each parse the file their own way, with no checks | one loader, `src/config/load.mjs`, used by all four; it validates against the one definition and returns the resolved settings with each value's source |
| Tickets | `trackerClient` in src/discover/tickets.mjs builds a Linear client from `LINEAR_API_KEY` and always creates an epic | the Linear client moves to `src/connectors/linear.mjs` and takes a token source; `pushTickets` gains the existing-epic path and the marker lookup; `trackerClient` keeps the GitHub (`gh`) path and the `LINEAR_API_KEY` fallback |
| Evidence | local paths only (`evidence_roots`) | the same checker gains the `owner/name@ref:path[:line]` form, backed by `src/connectors/github.mjs` |
| Credentials | environment only | `src/connectors/store.mjs` (encrypted store, key handling, lock) |

New folders: `src/config/` (definition, loader, roles, doc generator) and `src/connectors/` (store, oauth-loopback, linear, github-device, github, link). New files at the repo root and in docs: `spec.config.schema.json`, `docs/SETTINGS.md`, `docs/CONNECT-LINEAR.md`, `docs/CONNECT-GITHUB.md`, `docs/CONNECTORS-PROOF.md`, and `kit/templates/github-app-manifest.json` (used once by Vallarian to create the shared App). The kit copies the schema and SETTINGS.md into a new install.

## Settings: one definition

The definition is written once with zod (already a dependency, 4.6.7): each key has its type, default, allowed values and description in one place. Three things come from it: the validator, `spec.config.schema.json` (zod's JSON Schema output, checked in), and `docs/SETTINGS.md` (rendered by `spec config doc`). Two drift tests compare the committed files with the generated ones. If zod's JSON Schema output cannot carry a default or a description for some key, the fallback is a small hand-written emitter in the same module, not a second source of truth.

The key list is taken from what the code reads today, so nothing is invented: `answer_mode` (human, agent, evidence, lead), `human_name`, `max_model_calls` (code default 200), `max_cost_usd` (2.0), `price_in_per_mtok` (3), `price_out_per_mtok` (15), `max_stack_rounds` (2), `stack_concurrency` (3), `evidence_roots` ([]), `notify` (stdout, webhook, slack, email entries), `tracker` (github or linear), `dashboard` (port 0, idle_minutes 0, persist_token false, public_origin, status_timeout_ms 4000, spec_roots []), and `model` (provider, base_url, name, api_key_env, timeout_ms, max_tokens, extra_body, reasoning_param, reasoning). New: `roles`, `connectors`, `evidence_repos`, `$schema`. The README sentence that says `max_stack_rounds` defaults to 5 is corrected to 2 in the same change that writes SETTINGS.md.

Unknown-key detection uses a strict object at every level; the closest-key hint is an edit-distance of at most 2. Errors are collected, not thrown one at a time.

## Roles

The map is fixed in code, one line per task, and a test checks that every task in `SYSTEM_PROMPTS` has exactly one role (so a new task cannot be added without choosing a role). Role settings are merged over `model` key by key. The router implements the same `run(task, input, opts)` the callers use, so no caller changes. Budget stays one object; the router adds `role` to each usage record and takes prices from the role.

## Connections

Install id is the first 16 hex characters of the SHA-256 of the real root path, the same scheme the dashboard token already uses (`tokenPath` in src/dashboard/server.mjs), so one repo checkout is one install. Files: `linear.enc`, `github.enc`, `key` (only when `SPEC_CONNECTOR_KEY` is unset), `refresh.lock`, `connections.log`. The key and token file checks reuse the dashboard token's rules (not a symlink, owned by the user, mode exactly 0600).

The key file sits next to the ciphertext, so it protects against the repo, logs, backups and other accounts, not against a person or program running as the same user; the documentation says so, and an operator who wants more sets `SPEC_CONNECTOR_KEY` from a secret manager.

Shared apps: Vallarian registers one Linear OAuth app (public client, PKCE, no secret used by the tool) and one GitHub App, and the tool ships their public client ids. Because the redirect address is registered once, for every team, the loopback port is fixed in the tool (default chosen at build time) and is not a team setting; if it is busy the connect says so. Linear's app-wide limits and the review of a published app are Vallarian's to watch; a team can still point `connectors.*.client_id` at its own app.

Loopback callback (Linear): a listener on 127.0.0.1 at that fixed port, opened by `spec connect linear`, closed after the first valid callback or ten minutes.

Identity and marking: tickets are created with a user-actor token, so Linear shows the connected person. The "via Spec tool" mark is a footer line in the body (next to the hidden marker of FR-936), because a label would need a wider scope.

Epic kinds: `epic_kind: issue` (default) is today's parent-and-children shape. `project` creates plain issues inside an existing Linear Project; the marker lookup then searches that project's issues. The tool never creates a project.

Refresh: a lock file with `O_EXCL`; a process that finds the lock re-reads the store after a short wait instead of refreshing. Linear refresh tokens last 30 days from each refresh, so an install unused for a month needs to reconnect; this is the same "needs reconnect" path as a revocation.

## The push, in order

1. Resolve the token (connection, else `LINEAR_API_KEY` if allowed). 2. Check workspace, team, project, epic. 3. For each ticket, look for the marker among the epic's children, create if missing, record the id. 4. On an authentication failure: refresh once, retry that one call; if the refresh is refused, stop (FR-938). 5. Write the result to `report/tickets.json` (which gains `epic` with `existing: true|false` and the workspace name).

## Assumptions to prove before relying on them (the first Linear and GitHub tasks do this)

- Linear accepts a `http://localhost:<port>` redirect for an OAuth app and `read,issues:create` is enough to create a child issue with `parentId` and an attachment. Linear's documentation lists `issues:create` as covering creating and updating issues and creating attachments; the red-first test against a real workspace settles it. If it is not enough, the fix is to add the one scope that is, and the spec is updated before merge. Also to prove: `issueCreate` with `projectId` works with the same scopes, and a shared published app can be authorized by a non-admin member of a workspace (if Linear needs an admin, CONNECT-LINEAR.md says so).
- The epic children can be listed with the read scope and the marker found there.
- A GitHub App with device flow enabled returns an expiring user token and a refresh token, and a user token can read only repos where both the person and the installation have access.

## Tests

Stand-in servers (a local HTTP server per service, in test/helpers) cover every path including revocation after the second ticket, a lost refresh answer, a 429, a wrong `state` and a downed server. One real run on a fresh Linear workspace and a repo is the acceptance proof and is recorded verbatim in docs/CONNECTORS-PROOF.md. Every test file carries its `R: FR-9xx` tags so the trace check can see them.

## Order and risk

Settings first (it changes how every command starts, so it goes in alone and green), then the store, then Linear, then GitHub, then the operator path and acceptance. The last task, flipping this repo's own config to Fable, waits for Eric to say testing is done and is not built before then.
