# Spec-Driven Delivery

A system that runs one delivery loop end to end — **idea → discovery interview →
approved spec → plan → tasks → Claude Code implementation → tests → human approval** —
built on GitHub Spec Kit v1.5.0. The point is that nothing lands on vibes: every
requirement traces to an approved spec, every task to a requirement, every commit to a
task, every test to a requirement, and a human approves before anything merges.

**Hire us:** [Spec-Driven Delivery on Upwork](https://www.upwork.com/services/product/2132896149163184358)

## The loop

```
idea
  │
  ▼
discovery interview ── reads the target repo first; asks one question at a time;
  │                    flags contradictions and gaps; keeps open-decisions.md
  ▼
spec.md  (Status: DRAFT)
  │
  ▼
a human writes the APPROVED marker ─────────── the handoff gate; nothing
  │                                            proceeds without it
  ▼
technical plan
  ▼
sequenced tasks        T-### each linked to an FR-### requirement
  ▼
Claude Code implementation        each commit carries  Task: T-###
  ▼
tests                          each tagged  R: FR-###
  ▼
traceability CI ── fails on an unapproved spec, a commit with no task,
  │                a task with no requirement, or a requirement with no test
  ▼
human approval → merge
```

Each stage is a gate; the next does not start until the current one is approved.

## Worked example

The loop above ran end to end on a real feature: the **document-extractor** pilot, which
adds review reasons to a daily invoice report. Every stage left an artifact, and the chain
is the proof that the system works — spec, then tasks, then the pull request, then the tests:

- **Spec** — [`specs/001-review-reasons/spec.md`](https://github.com/VallarianConsulting/document-extractor/blob/main/specs/001-review-reasons/spec.md):
  14 functional requirements, `Status: APPROVED` written by a human before any code.
- **Tasks** — [`specs/001-review-reasons/tasks.md`](https://github.com/VallarianConsulting/document-extractor/blob/main/specs/001-review-reasons/tasks.md):
  each `T-###` linked to an `FR-###`.
- **Pull request** — [document-extractor#1](https://github.com/VallarianConsulting/document-extractor/pull/1):
  every commit carries its `Task: T-###`, merged after a human audit (main `b390c13`).
- **Tests** — every test tagged `R: FR-###`; the traceability gate proves all 14
  requirements have a test and every commit names a task.

## Install in your own repo

In your project folder (a git repo with a `package.json`; the install checks for both and will not make them for you), with Node 20 or newer:

```bash
npx --yes github:VallarianConsulting/spec-driven-delivery install
```

That is the whole install: it checks your Node, git and npm first and changes nothing if any check fails (it says what is wrong and the one fix), adds the tool to your project as a dev dependency, writes the settings file, the entry script and the guide, and prints what to do next. Read `docs/GUIDE.md` (it is in your repo after the install): about two pages from this command to tickets pushed into an epic you already have.

- `--dry-run` prints every check and every file it would write, and writes nothing. Run it a second time and it keeps every file you have changed.
- `spec doctor` (run it as `node scripts/spec.mjs doctor`) checks your setup again at any time, offline and read only.
- `spec uninstall` (`node scripts/spec.mjs uninstall`) removes what the install added (and the dependency, if the install added it), keeps your specs and every file you changed, and leaves your stored Linear and GitHub connections alone unless you add `--connections`.
- The optional trace dashboard (`node scripts/dashboard/install.mjs`, below) is a separate, later step and is not part of this install.

## Setup — under 10 minutes on a clean machine

You need Node.js for the test suite. Spec Kit itself (to run the `/speckit-*` skills)
needs Python 3.11+ and `uv`.

```bash
git clone https://github.com/VallarianConsulting/spec-driven-delivery.git
cd spec-driven-delivery
npm ci
npm test
```

`npm test` runs the discovery, traceability, issue-sync, and Claude-pack suites. Reproduced
in a fresh worktree on this repo's current head: `npm ci` added 44 packages, `npm test`
reported **138 passed / 0 failed**, and the whole setup completed well inside ten minutes.

## Operating model

Four non-negotiable principles govern the repo (full text in
`.specify/memory/constitution.md`):

1. **Tests first.** A failing test exists before the code that makes it pass; red is
   proven, then green. No stubs, no `|| true`, no deleted test to force a check green.
2. **Spec traceability.** FR-### → T-### → `Task: T-###` → `R: FR-###`, enforced by CI
   in both directions (a requirement with no test fails; a test or commit with no
   requirement fails).
3. **Human approval gates.** No work proceeds on an unapproved spec; humans merge;
   builders never self-merge and never self-arm auto-merge.
4. **No invented facts.** No client names, no fabricated numbers, no "demo" label;
   measured is separated from inferred.

The discovery agent is a Spec Kit extension that runs before `/speckit-specify`. It
interviews the product owner one question at a time across three layers — a ~20-question
core bank, per-project-kind question packs, and a per-project context file that skips
questions the code already answers — reads the target repo first, and refuses to hand off
until a human writes the APPROVED marker. Approval also stays blocked while any
`[NEEDS CLARIFICATION]` marker remains, so an open question can never slip through.

## Planning the stack: `spec plan` and the stack challenge (spec 006, B6 and B7)

Once a discovery v2 spec is APPROVED, `spec plan` turns it into a mapped tech stack and
build plan. On an unapproved spec it refuses, lists every blocker and exits 1.

    spec plan                 # draft the plan, then challenge the stack
    spec plan --redraft       # throw the plan away and draft again
    spec stack run            # run the challenge loop again (after answering its questions)
    spec stack status         # where the stack stands
    spec stack resolve --by <name> --reason <text>   # a human closes a recorded blocker
    spec status               # shows the stack state beside the approval blockers

The model drafts the plan from the spec; the engine validates its shape and refuses a
malformed plan (nothing is stored). It writes four files under `specs/NNN-slug/`:

- `plan.md`: components (tool chosen, the reason, the alternatives considered), the monthly
  running cost per component and the total with its assumptions (the engine computes the
  total), the build order, tasks traced to FR ids with the test each must carry, and the diagram.
- `plan.json`: the same plan as data. `stack.json`: the components and the challenge record.
- `diagram.mmd`: the Mermaid diagram of how the pieces connect.

Every component is then challenged with five questions: new security holes, cost if the price
triples, lock-in and the exit, what breaks if it is down, and whether it unlocks a more
ambitious final form. Each answer is recorded with one decision: accept, change component,
add question, or grow the final form. Answers that open ground become new spec questions
(and withdraw the approval so the owner sees them); a changed component is challenged again.
Full rounds repeat until one adds nothing new (quiescence). `max_stack_rounds` in
`spec.config.json` (default 2) is a hard cap: hitting it without quiescence is a recorded
blocker, never a pass. Model calls stay under `max_model_calls` and `max_cost_usd`; at a cap the
loop stops and hands the decision to a human. A plan is FINAL only when the spec is approved,
the stack reached quiescence and no stack question is open.

Exit codes of `spec plan` and `spec stack run`: 0 final plan, 1 refused (unapproved spec or
malformed plan), 4 no model configured (skipped loudly), 5 handed to a human (blocker or open
question).

**Agent approval (lead mode).** With an `approvers` list in the config, an agent named there may approve in lead mode for the human it is listed for: `spec approve --as <agent> [--for <human>]`, or MCP `spec_approve` with `as`/`for`. The record reads "<agent> for <human> (agent approval, lead mode)" in the spec, `spec status`, the dashboard and the trace report. Any other agent, any mode other than lead, or no list at all: refused. Like `--by`, the list is trusted config, so keep it to agents a human has chosen.

**Who is acting.** The CLI trusts its caller about who is acting: `--by` is a label, not
proof. So a person must run `spec approve` and `spec stack resolve` themselves, in human mode;
an agent that runs the CLI directly can name any identity. The MCP connector forces the
`agent` identity on every call and ignores any `--by` in its arguments, which makes it the
only agent path: through it, outside `answer_mode: agent`, an agent may propose but a human
decides (approval, ambition decisions, the tier floor, thin-word allowances, and resolving a
stack blocker). All of those share one rule, `src/discover/identity.mjs`.

## Question options and evidence config (spec 006, dogfood fixes)

**Options.** With a model configured, each core question (fullScope, v1slice, goal, behavior,
who, trigger, definitionOfWorking, constraints, outOfScope, surfaces) gets three options written
for the idea, one Recommended with a one-line reason. They come from the `options` model task
(its own system prompt), are validated (exactly three, one recommended, non-empty, at most 240
characters), sanitized as plain text, cached in `state.json`, and counted under `max_model_calls`
and `max_cost_usd`. In agent and evidence mode the agent chooses from the same tailored options.
If the call fails, hits a cap or returns a bad shape, the generic options stay. With no model
configured the question shows the generic options and the label
`(generic options: no model configured)`. The forced questions keep their fixed options.

**Lead mode answers in batches.** With `answer_mode: lead` the lead agent answers every question with a reason, and `spec next` / `spec_next` return ALL the open questions (up to 25) in one reply, each with its id, text, options and recommended answer, plus an instruction line to answer them with `spec_answer_batch` (CLI: `spec answer --batch file.json`). The loop is `next -> answer --batch -> next`, repeated until `next` says "Nothing blocks approval". One batch costs one graph redraw, one next-question call and one review-suggest call however many answers it holds, where one answer per call cost about 3.3 model calls per answer (a ~96-question spec was ~310 calls against a cap of 150; batched it took 63). A single `spec answer` still works in lead mode and prints a hint to batch. Other modes keep one question at a time.

**Agent mode.** With `answer_mode: agent` the agent answers every question and a human approves the
finished spec. A question evidence cannot prove (core, forced and probe questions) goes to the
`judgment-answer` model task: the agent picks an option letter or gives a custom answer, with a
one-line rationale, and flags what it had to assume. The answer is recorded `by: agent` with that
rationale in place of evidence, and spec.md shows "answered by agent (judgment), because: ...".
In agent mode an evidence-owned question the agent cannot prove (or cites nothing real for) also falls back to it, and the rationale starts "No evidence found". Evidence mode does not use it: a human-owned question waits for a human and an unprovable one stays declined. Long option text from the
model (over 400 characters) is trimmed at a word boundary with an ellipsis instead of being refused.

**Token limits.** Each model task asks for a generous reply limit (options 3000, judgment-answer 4000,
evidence-answer 3000, arch-draft 4000, ambition and compare 3000, plan 12000, stack-challenge 6000,
others 3000), because real models spend part of it on reasoning. Override one task with
`model.max_tokens` in `spec.config.json`, for example `"max_tokens": {"options": 5000}`. A reply cut
off at the limit is retried once with double the limit under the same `max_model_calls` and
`max_cost_usd` caps; if it is cut off again the error reads "reply cut off at the token limit (task X)".
In agent mode the state is saved after every answer, so a crash or a cap loses nothing.

**Timeouts.** One function decides each task's timeout. A `timeout_ms` in `spec.config.json` always wins: a
number sets every task, an object sets some (for example `"timeout_ms": {"plan": 600000}`), and a role's own
`timeout_ms` wins for that role. With none set, each task has its own default (plan 300 s, card-draft 300 s,
arch-draft 240 s, stack-challenge 180 s, review 180 s, next-question, review-suggest, chat-turn and kind-classify
120 s, everything else 90 s), and a model on your own hosts (the same test as the call cap and the $0 price) waits at
least 240 s for every task. `spec config check` lists `timeout.<task>` with the value and where it came from. A call that
times out is never retried; the error reads "model timed out after Ns (task X)".

**Reasoning models.** A model that reasons can spend its whole token limit before it writes the JSON.
When a reply is cut off, the error shows what the provider returned, for example
`reply cut off at the token limit (task plan) [completion_tokens=24000, reasoning_tokens=23950, content_chars=0]`.
For an openai-compatible server, `model.extra_body` (an object, merged into the request; it may not
set `model`, `messages` or `max_tokens`) passes provider options through, such as OpenRouter's
`{"reasoning": {"max_tokens": 8000}}` or vLLM options. With `"reasoning_param": "openrouter"` the
request also carries `reasoning: {effort}`: medium for plan and stack-challenge, and nothing for
other tasks unless `model.reasoning` sets one, for example `"reasoning": {"plan": "low", "options": "high"}`
(low, medium or high). Without `reasoning_param` no reasoning field is sent, and an explicit
`reasoning` inside `extra_body` wins.

**Evidence.** An agent answer must cite evidence, and a local path must exist to count. A path
(relative to the repo root, or absolute) counts only if it exists inside the repo root or inside a
directory listed in `evidence_roots`; an absolute path outside them, a `..` escape and a symlink
out do not count. A bare file name (no slash) counts only if that file exists under the repo root
or an evidence root (searched up to 8 levels, skipping `node_modules` and `.git`). URLs, ticket
ids, `#` numbers and commit shas are unchanged, and words such as "n/a" are refused.
`evidence_roots` in `spec.config.json` is an array, default empty; each entry (relative to the repo
root or absolute) must resolve, symlinks followed, to a directory inside the repo root, or the
`spec` CLI and the dashboard stop with a config error naming the entry.

Option text from the model is plain text: `*`, `_` and backticks are stripped and a leading
"Recommended" is dropped, so the Recommended label only ever comes from the real recommended
letter. A failed options reply is remembered (`optionsFailed` in `state.json`) and not asked again
until the next answer, so it is not billed on every `spec next`.

```json
{ "evidence_roots": ["../shared-rules", "/home/me/rules"] }
```

Spec files are written atomically (temp file, fsync, rename, then a fsync of the folder), so a crash
mid-write leaves the old `state.json` intact; the target keeps its file mode, and a symlink in the
spec folder is still refused. Loading a spec folder deletes leftover `.<name>.<hex>.tmp` files older
than a minute.

## Measured vs inferred

**Measured** — a literal command and its output:

- `npm test` → **138 passed / 0 failed** across 16 files: discovery engine 17,
  traceability 22, issue sync 46, Claude pack 53.
- Traceability CI: each failure mode — unapproved spec, a commit with no task, a task with
  no requirement, a requirement with no test — is proven red with a fixture pull request,
  then proven green.
- Setup: reproduced in a fresh worktree (above), well under ten minutes.
- The full loop on a real feature, end to end: the document-extractor pilot — the
  [worked example](#worked-example) above — merged after a human audit, its traceability
  gate green and all 14 requirements proven to have a test.

**Inferred / in progress** — designed and unit-tested, not yet proven end to end:

- A live Jira Cloud run. The adapter is unit-tested against a mock server; a real site
  waits on a Jira site to point at.
- A live Claude Code session. The hook, subagents, and skills are unit-tested; driving the
  whole pack in a real session is part of the pilot.

## Known limits

- **A spec added mid-PR exempts that PR's earlier commits (FR-015).** The trace
  gate's pre-activation exemption keys on the first commit in the PR's range that
  added a spec file: that PR's earlier commits are exempt from the `Task: T-###`
  trailer rule. This is by design — the gate cannot demand trailers retroactively
  for work done before any spec existed — and it is reviewer-visible: the rule is
  stated in spec 001 (FR-015) and proven by fixture-repo tests, so a reviewer can
  see exactly what the gate exempts and why.

## Layout

- `src/discover/` — the discovery engine: interview state machine, size gate, question
  packs, project context, contradiction detection, EARS requirement derivation, spec
  rendering, approval gate — plus its CLI.
- `src/sync/` — the issue sync: tasks and pull requests to GitHub Issues, and a Jira Cloud
  adapter, with its CLI.
- `src/trace/` and `scripts/trace/` — the traceability collector and checker.
- `scripts/dashboard/` and `.github/workflows/dashboard.yml` — the trace dashboard:
  generator, CI-result fetcher, one-command installer, and the workflow that refreshes it.
- `.github/workflows/trace.yml` — the traceability CI gate.
- `specs/` — approved specs (001 traceability, 002 discovery, 003 issue sync, 004 Claude
  pack), each with its tasks and open decisions.
- `.claude/` — the Claude Code pack: `agents/` (spec-compliance, reviewer), `hooks/` (the
  pre-tool-use gate that blocks `src` edits on an unapproved spec), `skills/` (the Spec Kit
  `/speckit-*` skills, `discover`, and `trace-check`), and `settings.json`.
- `.specify/` — Spec Kit artifacts, including `memory/constitution.md`.
- `test/` — the discovery, traceability, issue-sync, and Claude-pack suites.
## The trace dashboard

A live status page for the delivery chain: every approved spec, every requirement in EARS
with its task, commit, and proving test — plus the gate log showing the blocked runs and
why. Every value is generated from the collector's JSON, nothing hand-typed; it is
reduced-motion safe, WCAG AA, and carries no runtime dependencies.

Install it into a repo with one command:

    node scripts/dashboard/install.mjs

That writes `.github/workflows/dashboard.yml` and `docs/dashboard/README.md`, and lists
both. The workflow regenerates the page on every merge to main, daily regardless, and on
demand — it never commits to main. The copy under `docs/dashboard/` is a snapshot with its
own "as of" date, refreshed in normal PRs (see that README).

Buyer settings: `--approver-display role` shows the approver's role label instead of their
handle; set the repository variable `PAGES_ENABLED=true` to publish the page to GitHub
Pages.

### Support

Something wrong with the dashboard? Open an issue on this public repo — that is the
bug-report path, and we answer within 2 business days.

## Agent connector

`spec mcp` serves the verbs as MCP tools. A person answers human questions in the CLI or the dashboard, never through the agent connector: `spec_answer` and `spec_approve` always act as the agent. `spec_answer_batch` (CLI: `spec answer --batch file.json`) records up to 25 answers in one call: each goes through the same checks as a single answer, a refused one does not block the rest, and the model then writes one next question from all of them.
## The live spec dashboard

    npm run spec -- dashboard --as "<your name>"

Opens a local browser dashboard for the newest spec: the current question (A/B/C, the recommended option, a custom answer), the architecture diagram redrawn after every answer, the running tech-stack table and the live spec.md with sections still "waiting on you" in amber. It binds to 127.0.0.1 on a random port; the URL carries a one-time token, and every API call needs it. Answers from the page are recorded as `by: human` under the `--as` name (or `human_name` in spec.config.json). With no model configured the diagram shows the last `arch.json`, or a plain "no model configured" panel. Pass `--no-open` to skip launching the browser. Fonts are self-hosted; the page loads nothing from the internet.

The Connections page of the local dashboard also has a **Model key** card: choose OpenRouter or Anthropic, paste a key and save it. The key is kept in the same encrypted store as the Linear and GitHub connections (never in `spec.config.json`), is shown only by its last four characters, and can be replaced or removed there. It is only on the local address, never on a public one. An environment key (the variable `model.api_key_env` names, or `ANTHROPIC_API_KEY`) wins over the saved one, and `spec doctor` says which is used (spec 014).

**Screen level.** Every new screen in a spec is asked how rich it should be, and the person picks one of three levels (spec 015): **Clean** (React + Vite, a component kit, Motion for small transitions), **Graphical**, the recommended one (Clean, plus page and list motion, a chart library and illustrated states) or **Immersive** (Graphical, plus three.js through React Three Fiber, and a physics engine where things collide or spring). A custom answer must name a React-based stack: plain HTML, server templates without a component framework and hand-written WebGL are refused, so the answer is never plain HTML. The spec model suggests a level from what the screen is for and says why, an agent may not answer it, approval waits for it, and the level sets the front end in the plan and in a "Front end:" line on every ticket of the screen. A screen that already exists is not asked; its tickets say to keep the existing look.

## Run on demand

The dashboard can sit idle on a box and start only when someone opens the link. Three settings in `spec.config.json` under `dashboard`: `port` (the fixed port), `idle_minutes` (exit once no page is open and no request arrived for that long; 0 or unset = never), and `persist_token` (`true` keeps the token across restarts so the link stays the same). The token is stored outside the repo, in `$XDG_STATE_HOME/spec-dashboard/<id>/token` (`~/.local/state` if unset), opened without following symlinks, and must be owned by you with mode exactly 0600 and at least 32 base64url characters, or the dashboard refuses to start (it never repairs the file silently). `spec dashboard --rotate-token` deletes and recreates it; every old link stops working. Treat the token like a password. That is the local address, `127.0.0.1`, and it works exactly as it always did; a public address (`dashboard.public_origin`) does not accept the token at all and needs people to sign in (docs/SIGN-IN.md).

When started by systemd socket activation (`LISTEN_FDS`), the dashboard serves on the inherited socket instead of opening its own port. A matching pair:

    # ~/.config/systemd/user/spec-dashboard.socket
    [Socket]
    ListenStream=127.0.0.1:8447
    Accept=no
    [Install]
    WantedBy=sockets.target

    # ~/.config/systemd/user/spec-dashboard.service
    [Service]
    WorkingDirectory=/path/to/spec/repo
    ExecStart=/usr/bin/npm run spec -- dashboard --as "<your name>" --no-open

Enable only the socket (`systemctl --user enable --now spec-dashboard.socket`). The first connection starts the service; when it has been idle for `idle_minutes` it exits and the socket waits for the next one. For a phone, front the port with a private https proxy such as `tailscale serve` and set `dashboard.public_origin` to its https origin (FR-732). A public address needs sign-in, not the token: people sign in with GitHub and each is recorded under their own name (docs/SIGN-IN.md). The local address is unchanged and still takes the token.

## Who is acting

The dashboard trusts whoever launches it, exactly as the CLI does: whoever starts `spec dashboard --as "<name>"` is the human it answers as. An agent with a shell can open it, so a person must launch it themselves. An agent connected through the MCP connector cannot (the verb refuses a connector caller), but on the local address nothing in the dashboard can tell a person from a script that holds the URL and the token. Treat that URL like a password and do not paste it where an agent can read it. A public address is different: it needs sign-in, it never accepts the URL's token, and what a person answers there is recorded under their own GitHub login, never under `--as` (docs/SIGN-IN.md). The local address is unchanged.
