---
paths:
  - src/connectors/
  - src/config/
  - src/discover/model.mjs
  - src/discover/tickets.mjs
  - spec.config.schema.json
  - kit/
---
# Spec: Connectors for Linear and GitHub, and one settings file

Status: DRAFT (for review; no APPROVED line until a person writes one)
Decisions from Eric (2026-12-17): tickets are made as the connected person and marked as made via the Spec tool; one shared Vallarian-published app per service; an epic is a parent ticket by default and a Linear Project when configured.
Ready for approval: no open questions remain; what is left is the person's APPROVED line.
Stakes: internal (the tool holds a token for a team's tracker and, read-only, for its code)

## Why

How it works today, read from the code on main (2026-12-17):

- **Linear** is reached with one personal API key in the environment (`LINEAR_API_KEY`, sent as the raw Authorization value) and a team id in `spec.config.json` (`tracker: {"kind":"linear","team":"<id>"}`). `spec tickets --push` (src/discover/tickets.mjs, `trackerClient`) always creates its own new epic issue and then one child per ticket with `parentId`; it cannot push into an epic that already exists. Created ids are saved to `report/tickets.json` after each child, so a rerun skips them. There is no OAuth, no picker, no refresh and no revoke handling, and the key is a person's key, not the team's app.
- **GitHub** is reached two ways, neither of them a connector: the `gh` CLI for a GitHub tracker (`tracker.repo`), and `GITHUB_TOKEN` in src/sync for issue sync in CI. Evidence for an agent's answers is checked only against local files (`evidence_roots`); a repo that is not on disk cannot be used for grounding.
- **Models**: one `model` block serves every task. Sixteen tasks go through one `model.run(task, input)` (options, judgment-answer, evidence-answer, next-question, chat-turn, kind-classify, arch-draft, card-draft, requirement-sentence, plan, stack-challenge, review, review-suggest, ambition, compare, proportionality). With no `model` block and `ANTHROPIC_API_KEY` set, the code uses `DEFAULT_ANTHROPIC_MODEL` (Fable); this repo's own `spec.config.json` pins a test model on the Mithra server. There are no roles.
- **Settings**: `spec.config.json` has no schema. A key that nobody reads (a typo such as `max_cost_usdd`) is silently ignored, and a file that is not valid JSON stops the CLI with a raw parse error. Defaults are scattered: the code says `max_stack_rounds` 2 and `max_model_calls` 200, while the README says 5.

Eric's decision of 2026-12-16: once testing is done, the default model for the spec tool is Fable.

## Goal

A team can connect its own Linear workspace and its own GitHub repo to the spec tool in a few minutes, through Vallarian's one shared app for each service, without a personal key, with the least access that works, and can see and undo that access. Models are chosen per role in one documented settings file that complains clearly when it is wrong. The operator can always get in and reset everything, even with a broken file or a dead connection.

## Words used here

"Connection" means a stored, authorized link from one install (one repo root on one machine) to Linear or GitHub. "The MCP connector" is the existing src/connector/server.mjs; it is not a connection. A "role" groups the model tasks: **interviewer** (options, judgment-answer, evidence-answer, next-question, chat-turn, kind-classify), **writer** (arch-draft, card-draft, requirement-sentence, plan) and **reviewer** (review-suggest, review, ambition, compare, proportionality, stack-challenge).

## Requirements: the settings file

- **FR-900**: The system shall describe every key of `spec.config.json` in one JSON Schema file, `spec.config.schema.json`, generated from a single definition in code, with a type, a default, the allowed values and a one-sentence description for every key; a test fails when the committed file differs from what the definition generates.
- **FR-901**: The system shall generate `docs/SETTINGS.md` from that schema, one entry per key with its default, allowed values and an example, and shall write it into the kit so a new install carries it; a test fails when a key has no description or the committed document is out of date.
- **FR-902**: When the CLI, the dashboard or the MCP connector loads `spec.config.json`, the system shall validate the whole file and, if anything is wrong, refuse with exit code 2 and one message that lists every problem, each naming the key path, what was found, and what is allowed; an unknown key shall be refused and shall suggest the closest known key.
- **FR-903**: If `spec.config.json` is not valid JSON, then the system shall say so with the line and column of the first error and shall not print a stack trace.
- **FR-904**: If the file contains a key that holds a secret (a key whose name contains api_key, token, secret or password, or a value shaped like a token), then the system shall refuse it, never print the value, and say to name an environment variable instead; the existing rule that an env name must start with `SPEC_` stays.
- **FR-905**: The system shall accept a `roles` object with the keys `interviewer`, `writer` and `reviewer`, each holding any of the keys a `model` block holds, and shall route each model task to the role that owns it; a role key that is not set inherits from `model`, and a task that no role owns uses `model`.
- **FR-906**: The system shall let each role choose its provider (`anthropic` or `openai-compatible`), name, base URL, key variable, timeout, token limits, reasoning settings and prices independently, and shall apply every existing key guard (SPEC_ prefix, https or loopback only, trusted hosts from the environment) to each role separately.
- **FR-907**: While a spec runs, the system shall count calls and cost against one shared `max_model_calls` and `max_cost_usd`, price each call with its own role's prices, and record the calls and cost per role so the dashboard status shows them.
- **FR-908**: Where an environment variable `SPEC_MODEL_<ROLE>` is set, the system shall use it as that role's model name; `SPEC_MODEL` keeps its present meaning for every role without one; `SPEC_FAKE_MODEL` still replaces all models.
- **FR-909**: A `spec.config.json` that has a `model` block and no `roles` shall behave exactly as it does today, and the existing model and discovery tests shall pass unchanged.
- **FR-910**: When no model is configured and `ANTHROPIC_API_KEY` is set, the system shall use Fable as the default for every role; when nothing is configured and no key is set, it shall keep saying "skipped: no model configured" and shall never treat a missing model as a pass.
- **FR-911**: When Eric records that testing is done, this repo's own `spec.config.json` and the kit's template shall name Fable explicitly instead of the test model; until then this repo's file keeps the test model and the schema default is already Fable (Eric, 2026-12-16).
- **FR-912**: If a role's model cannot be built (a missing key variable, a refused host, an unknown provider), then the system shall name the role and the fix in one message and leave the other roles working.
- **FR-913**: The command `spec config check` shall run offline, print every setting with its value and where it came from (default, file or environment), show secrets as variable names only, and exit 2 with the FR-902 message when the file is wrong.

## Requirements: stored connections

- **FR-920**: The system shall store each connection's tokens in a file outside the repo, under `$XDG_STATE_HOME/spec-connectors/<install id>/` (falling back to `~/.local/state`), encrypted with AES-256-GCM, written atomically with mode 0600 in a directory of mode 0700, opened without following symlinks, and refused if it is not a regular file owned by the current user.
- **FR-921**: The system shall take the encryption key from `SPEC_CONNECTOR_KEY` when it is set, and otherwise from a key file with the same protections made at first connect; it shall never take a key from `spec.config.json`.
- **FR-922**: The system shall never write a token, a refresh token, a client secret or a key into the repo, `state.json`, a report, a ticket file, a log, an error message, a dashboard page or an MCP result, and a test shall run a full connect and push and search all of those for the token values.
- **FR-923**: If a stored connection cannot be read (a lost or changed key, a damaged file), then the system shall say so in one message that names the reset command, and shall not crash or ask for a secret.
- **FR-924**: The dashboard and the MCP connector may use a connection to push, read and link, but shall have no request or tool that returns, exports, connects, revokes or resets a credential.
- **FR-925**: The command `spec connect status` and the dashboard's Connections view shall show for each connection: connected or needs reconnect, the workspace or org, who connected it and when, the granted scopes or permissions and when the access expires, and nothing secret.

## Requirements: the Linear connector

- **FR-930**: The system shall connect to Linear through one OAuth application that Vallarian publishes and owns, whose public `client_id` ships in the tool (and can be overridden in `connectors.linear.client_id`); it shall use PKCE, shall never need or ship a client secret, and no team shall have to register an application; `docs/CONNECT-LINEAR.md` shall say which workspace admin approval Linear asks for and how to remove the authorization.
- **FR-931**: When a person runs `spec connect linear` (or presses Connect in the dashboard), the system shall send them to Linear's authorize page as that person (`actor=user`) with PKCE (S256) and a single-use random `state` that expires in ten minutes, listen for the answer on 127.0.0.1 only for that long, refuse a callback whose `state`, host or path does not match, and then store the tokens.
- **FR-932**: The system shall ask Linear for exactly the scopes `read` and `issues:create` and no others (no `write`, no `admin`), and a test shall fail if the requested scope list changes; if the granted scope lacks one of them, the connect shall say which and store nothing.
- **FR-933**: After connecting, the system shall show the workspace name and let the person pick a team, then optionally a project of that team, then optionally an existing epic, and shall save the chosen ids as `tracker: {"kind":"linear","team","project","epic"}` through one validated edit that keeps every other key and is refused when the file is not valid JSON.
- **FR-934**: The system shall push only into the workspace the connection was made for: if the configured team, project or epic is not in that workspace, the push shall be refused before anything is created, saying which one and that the connection is to workspace "<name>".
- **FR-935**: Where `tracker.epic_kind` is `issue` (the default) and an epic is set (`tracker.epic` or `spec tickets --push --epic <id or key>`), the system shall check it exists, is not archived and is in the chosen team, and shall create every ticket as its child without creating a new epic, recording the epic in `report/tickets.json`; where no epic is set it shall create one as it does today.
- **FR-936**: The system shall never create a ticket twice: it shall put a hidden marker naming the spec folder and the T-id in each ticket, look for that marker among the epic's children before creating, and record each created id in `report/tickets.json` straight after it is created.
- **FR-937**: While a connection holds a refresh token, the system shall refresh it before it expires and when Linear answers 401, store the new pair atomically under a lock so that the CLI and the dashboard do not refresh at once, and if a refresh succeeded but its answer was lost, repeat it once with the same refresh token as Linear allows.
- **FR-938**: If Linear's authorization is revoked or the refresh token has expired while a push is running, then the system shall stop at once without creating anything more, keep every id already recorded, mark the connection "needs reconnect", exit 2, and say how many tickets were created, in which epic, and that connecting again and running `spec tickets --push` again creates only the rest.
- **FR-939**: If Linear is unreachable, rate-limited or answers 5xx, then the system shall wait and retry a bounded number of times, then stop with the progress kept and a message that says it is not a revocation; it shall not mark the connection as needing reconnect.
- **FR-940**: The command `spec connect revoke linear` shall tell Linear to revoke the tokens and shall delete the stored copy even when Linear cannot be reached or says they are already revoked, saying in that case where in Linear to remove the authorization by hand.
- **FR-941**: With a connection, the system shall send `Authorization: Bearer <token>`; `LINEAR_API_KEY` stays as the way in when there is no connection or when `--use-api-key` is given, and the ticket status read behind the close-out screen (spec 008) shall use the same connection and show "status unknown" when it is missing or revoked, never an error page.
- **FR-942**: Where `tracker.epic_kind` is `project`, the system shall treat an existing Linear Project of the chosen team (`tracker.project`, or `--project`) as the epic: it shall check the project exists and is not completed or cancelled, create every ticket in it as its own issue with no parent and no extra epic issue, refuse to start when no project is set, and need no scope beyond FR-932.
- **FR-943**: The system shall create each Linear ticket as the person who connected (never as a separate bot identity), and shall end every ticket body with the visible footer "via Spec tool" and the spec name, so a reader can tell it was made by the tool; it shall not need a scope for labels.

## Requirements: the GitHub connector

- **FR-950**: The system shall connect to GitHub as one GitHub App that Vallarian publishes and owns, using the device flow so that the tool holds no client secret and no private key and needs no callback address; its public `client_id` ships in the tool (overridable in `connectors.github.client_id`), no team registers an app, and `docs/CONNECT-GITHUB.md` shall explain why an App was chosen over an OAuth app (per-repository install chosen by an owner, read-only permissions, tokens that expire after eight hours with a six-month refresh, and an install the owner can see and remove).
- **FR-951**: The system shall ask the App for read access only (Metadata, Contents, Pull requests, Issues) and no write permission, and a test shall fail if the manifest asks for any write permission.
- **FR-952**: Where a repo is private, the system shall read it only when the App is installed on it and the connecting person can see it; otherwise it shall refuse naming the repo and saying that an organization owner has to add it to the App's installation; it shall touch no repo that is not listed in `evidence_repos` or `tracker.repo`.
- **FR-953**: Where `evidence_repos` lists repos (`owner/name`, with an optional ref), the system shall accept the evidence citation `owner/name@<ref>:path[:line]`, count it only if that file exists at the commit the ref resolves to, is a regular file of at most 1 MB and (when a line is given) has that line, and record the commit it resolved; the client shall make GET requests only, and a test shall fail if it can send anything else.
- **FR-954**: The system shall refresh, store, show, revoke and reset a GitHub connection under the same rules as the Linear one (FR-920 to FR-925, FR-937 to FR-940), with the 8-hour and 6-month lifetimes GitHub documents.
- **FR-955**: When a person runs `spec tickets --link`, the system shall read the configured repo's pull requests, find the `Task: T-###` trailers of their commits, and for each T-id that has a created ticket add that pull request's address to the Linear ticket as an attachment, and likewise any issue the ticket body names; it shall add each address once, and shall write nothing to GitHub.
- **FR-956**: The system shall leave the CI issue sync in src/sync, which uses the Actions `GITHUB_TOKEN`, as it is.

## Requirements: the operator's way in

- **FR-960**: The system shall give the operator a local path that needs no network, no working connection and no valid `spec.config.json`: `spec connect reset <linear|github|all>` deletes the stored connection and its key, `spec config check` runs on a broken file, and `SPEC_SAFE_MODE=1` makes every command ignore `spec.config.json` and use the built-in defaults with human answering.
- **FR-961**: The operator path shall be authorized only by owning the operating-system account that owns the state directory, shall not be switchable off by `spec.config.json` (which a pull request can edit), and shall not be reachable through the dashboard's web address or the MCP connector.
- **FR-962**: Each reset, revoke and safe-mode start shall be appended to `connections.log` in the state directory with the time and the operating-system user, and never a secret.
- **FR-963**: If a connection or the settings file is broken, then the local work of a spec (answering, approving, planning, writing ticket files) shall still run with a person answering; only the step that needs the connection shall refuse.

## Requirements: delivery

- **FR-970**: The delivery shall go in the order settings, stored connections, Linear, GitHub, operator path, acceptance, each task proven red first, and no file under this spec's paths shall change until a person writes the APPROVED line, which the approval hook of spec 004 already enforces.
- **FR-971**: On a fresh Linear workspace and a repo the connecting person owns, the system shall connect both, run one spec from idea to approved plan, and push its tickets into an epic that already exists in that workspace, and the run shall be recorded verbatim.

## Done when (prove each one red first)

1. A config with a typo key, a bad provider in one role, and a secret-shaped value is refused once with all three problems named; a file with broken JSON names the line; `spec config check` shows every key with its source.
2. A file with only `model` gives the same model calls as before; a file with three roles sends each of the sixteen tasks to the right role; a role with a bad key variable fails alone.
3. After a connect and a push against stand-in Linear and GitHub servers, no file, log or output holds a token; the stored file is not readable without the key.
4. The Linear authorize address carries exactly `read,issues:create`, S256 and a single-use state; a callback with the wrong state is refused.
5. A push into an existing epic creates children only; a push to a team of another workspace creates nothing.
6. A stand-in Linear that revokes after the second ticket makes the push stop with two ids kept and exit 2; after reconnecting, the rerun creates only the rest and none twice.
7. The GitHub client cannot send a non-GET request; a citation to a file at a ref counts, one to a missing line does not; a repo without the installation is refused by name.
10. A ticket made through the connection is made as the connected person and ends with "via Spec tool"; a push with `epic_kind: project` puts the issues in the project with no parent and no new epic.
8. With the settings file broken, the connection store unreadable and Linear down, `spec connect reset all` and a human-answered spec still work.
9. The acceptance run of FR-971 on a real fresh workspace and repo, recorded in `docs/CONNECTORS-PROOF.md`.

## Not in this spec

- Unattended or CI pushes with Linear's client-credentials grant, and Jira.
- Any write to GitHub (comments, labels, issues, statuses), and GitHub Enterprise Server.
- Editing the whole settings file from the dashboard (only the tracker choice in FR-933 is written).
- Linear webhooks; status is still read by polling with the cache of spec 008.
