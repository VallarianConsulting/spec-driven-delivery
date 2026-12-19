---
paths: _(repo area not set — correct at approval)_
---

# Agent batch mode: a lead agent answers several interview questions in one call; the model then asks only what is still open

Status: APPROVED
APPROVED: Kira-prime (owner for agent workflows) 2026-12-19 12:03 EST, relayed by KIRA-2 from buzz kira2-direct 17:02Z
Type: build

## Final form
Capped batch, at most 25 answers per call, with the existing single answer path unchanged. Each answer goes through the same applyAnswer with the same refusals per item (owner rules by answer_mode, unknown ids, closed spec); a refused item never blocks the rest and the reply lists accepted and refused with reasons. Offered as the MCP tool spec_answer_batch and the CLI spec answer --batch file.json.

## v1 slice
The MCP tool spec_answer_batch and the CLI spec answer --batch file.json with the 25 answer cap, per item refusals, one coverage pass and one next-question call; plus the repo .mcp.json registering the spec server and a short agent skill. The final form also keeps the single spec_answer unchanged.

## Requirements
- **FR-2000**: _(needs one plain sentence: answer the follow-up question for FR-2000)_
- **FR-2010**: When a base_url is set, from the environment or the file, and no provider is named, the provider is openai-compatible; a run that resolves to no model while a base_url or a model name is set fails loudly and names the missing key; `spec config check` shows the resolved provider and where it came from.
- **FR-2020**: In lead mode a real `spec next` process lists every open question (up to 25) and prints the batch hint.
- **FR-2030**: `spec answer` and `spec answer --batch` record at once and make no model call; the graph redraw, the review suggestions and the next question run once, at the next `spec next`, however many answers were recorded; a malformed or refused answer still errors at once.
- **FR-2040**: A spec has a scope type, one-off (done once, such as a launch or a migration) or ongoing (a running system), asked once and early as its own question with a recommended answer; a one-off is not asked the operate-it questions (a schedule, who runs it, supervision, health) and keeps rollback, cutover and verification.
- **FR-2050**: In lead mode with no evidence_roots set, evidence_roots defaults to the git repo root of the working directory, and `spec config check` shows `[default: cwd repo <path>]`; human mode is unchanged.
- **FR-2060**: A free-text answer that opens with a negation (none, no, nothing, not) never counts as money, sensitive data or user-visible in the size floor; a chosen option key is read before any words.
- **FR-2070**: One function decides how long each model task may take. An explicit `model.timeout_ms` (a number for every task, or an object per task) or a role's own `timeout_ms` always wins for the task it names, so 300000 is honoured by every task including `ambition`. With none set, a task has its own default (90 s unless listed), and a model on our own hosts (the same own-host test as the call cap and the $0 price) waits at least 240 s for every task while a paid API keeps today's default. A timeout is never auto-retried. `spec config check` lists `timeout.<task>` with its value and source.
- **FR-2080**: `spec next` after answers refreshes the spec with the fewest serial model waits: the redraw runs first, and the next question and the review suggestion, which both read only the redrawn graph, run together, with the same calls, messages and state as one after the other (usage counted once per call, a failed step losing nothing of the other).
- **FR-2090**: In answer_mode lead, `spec approve --as <agent>` (and the MCP `spec_approve` tool with `as`) lets an agent approve a spec only when the `approvers` setting lists that agent; the approval records both the agent and the human it acts for (`APPROVED: <agent> for <human> (agent approval, lead mode) <date>`); an agent not on the list, any agent when there is no list, and any agent in another answer mode is refused with a plain reason; the approval still runs the preparation pass and the blockers check, and human approval is unchanged.
- **FR-2100**: `spec status`, the dashboard view and the dashboard header chip show who approved a spec and, for an agent approval, the human it was for; `approvers` is in `config doc`, the schema and `config check`.
- **FR-2110**: The trace check accepts the agent APPROVED line and still refuses a prose mention of APPROVED; its report line for the spec says `APPROVED by agent: <agent> for <human> (lead mode)` so an agent approval is never shown as a human one.

## Behavior
A lead agent sends up to 25 answers {id, answer, reason?, evidence?} in one call (MCP spec_answer_batch or CLI spec answer --batch file.json). Every answer is applied in order through the same applyAnswer under one state read and write, then coverage runs once and the model writes ONE next question from everything answered. The reply lists accepted and refused items with reasons.

## Goal
Shrink the number of calls and the wall-clock time a lead agent needs to finish a Speckter interview, because today one answer is one call and each call also redraws the graph and asks the model for a next question.

## Who it is for
Lead agents (Claude Code and similar) that develop Speckter or run a spec through its MCP server; a human still approves the finished spec and pushes tickets.

## Definition of working
_(not answered yet)_

## Constraints
_(not answered yet)_

## Out of scope
_(not answered yet)_

## Surfaces and dependencies
_(not answered yet)_

## Build components
_(not answered yet)_


## Decisions and who made them
- **shape:runs-it**: An agent runs it, so the graph needs an agent box
  - _answered by agent (judgment), because: An agent (the lead agent) runs the interview; the brief says the lead agent answers every question_
- **f-stakes**: Internal: our own tool or team uses it
  - _answered by human_
- **fullScope**: Capped batch, at most 25 answers per call, with the existing single answer path unchanged. Each answer goes through the same applyAnswer with the same refusals per item (owner rules by answer_mode, unknown ids, closed spec); a refused item never blocks the rest and the reply lists accepted and refused with reasons. Offered as the MCP tool spec_answer_batch and the CLI spec answer --batch file.json.
  - _answered by agent (judgment), because: Brief fixes the cap at 25 and the per-item refusal behaviour; single answers must stay as they are_
- **v1slice**: The MCP tool spec_answer_batch and the CLI spec answer --batch file.json with the 25 answer cap, per item refusals, one coverage pass and one next-question call; plus the repo .mcp.json registering the spec server and a short agent skill. The final form also keeps the single spec_answer unchanged.
  - _answered by agent (judgment), because: Brief: same scope as parts A and B_
- **goal**: Shrink the number of calls and the wall-clock time a lead agent needs to finish a Speckter interview, because today one answer is one call and each call also redraws the graph and asks the model for a next question.
  - _answered by agent (judgment), because: Brief: batch mode exists to shrink the question count and the time of the interview_
- **behavior**: A lead agent sends up to 25 answers {id, answer, reason?, evidence?} in one call (MCP spec_answer_batch or CLI spec answer --batch file.json). Every answer is applied in order through the same applyAnswer under one state read and write, then coverage runs once and the model writes ONE next question from everything answered. The reply lists accepted and refused items with reasons.
  - _answered by agent (judgment), because: Brief design section 2_
- **who**: Lead agents (Claude Code and similar) that develop Speckter or run a spec through its MCP server; a human still approves the finished spec and pushes tickets.
  - _answered by agent (judgment), because: Brief: lead mode, a human approves_
- **f-done**: Run npx vitest run --maxWorkers=2 --minWorkers=1 test/answer-batch.test.mjs: every new test is red on the base commit and green after. Off state: on the base clone the same command is red and tools/list has no spec_answer_batch.
  - _answered by agent (judgment), because: Brief section 3: tests first, each red on the base and green after_
- **f-env**: Local and development only; it touches no shared environment or account
  - _answered by agent (judgment), because: Local and development only: clones under ~/lane-scratch on basement-backend-server, deleted at the end; the PR is not merged_
- **f-exists**: It does not exist: the repo, tickets and merged PRs were searched and nothing matches
  - _answered by agent (judgment), because: The brief states single spec_answer is the only path today (server.mjs:28, spec-cli answer); no batch verb exists_
- **f-money**: No: it touches no money, prices, billing or spend
  - _answered by agent (judgment), because: No money, prices or billing involved_
- **f-eyes**: Nobody: it is internal, not user-visible, and carries no outward-facing text
  - _answered by agent (judgment), because: Internal developer tooling with no user-visible UI; a human reviews the PR, which is not merged by the agent_
- **f-failure**: It fails safe by doing nothing and retrying, and undo is a documented rollback command
  - _answered by agent (judgment), because: A refused item is skipped and logged and the rest land; undo is the existing spec undo, since the batch saves one version_
- **f-data**: No personal, secret or regulated data
  - _answered by agent (judgment), because: Spec answers only; no personal, secret or regulated data_
- **f-adopt**: An existing tool covers the core, and we write only the glue around it
  - _answered by agent (judgment), because: applyAnswer, applyCoverage and aiNextQuestion are reused; only the batch glue and two entry points are written_
- **f-deps**: Answers are recorded even when the model is down; only the next-question call is skipped with a note, the same as a single answer.
  - _answered by agent (judgment), because: Matches the existing never-block-on-the-model behaviour_
- **shape:lead-agent:agent:source**: It is Claude Code or a similar lead agent run by the person developing Speckter; it connects through the repo .mcp.json.
  - _answered by agent (judgment), because: Lead mode: answered from the brief by the lead agent_
- **shape:lead-agent:agent:interface**: The MCP tools spec_next and spec_answer_batch, or the CLI; we assume it can send up to 25 answers per call and reads the reply to see what was refused.
  - _answered by agent (judgment), because: Lead mode: answered from the brief by the lead agent_
- **shape:mcp-config:file_store:location**: In the repo root: .mcp.json and .claude/skills/speckter/SKILL.md, committed to git.
  - _answered by agent (judgment), because: Lead mode: answered from the brief by the lead agent_
- **shape:mcp-config:file_store:access**: Claude Code reads them at session start; developers write them through pull requests.
  - _answered by agent (judgment), because: Lead mode: answered from the brief by the lead agent_
- **shape:mcp-config:file_store:size**: Both files are tiny, under two kilobytes, so no limit is needed beyond normal review.
  - _answered by agent (judgment), because: Lead mode: answered from the brief by the lead agent_
- **shape:mcp-config:file_store:retention**: They live in git history for as long as the repo does.
  - _answered by agent (judgment), because: Lead mode: answered from the brief by the lead agent_
- **shape:mcp-config:file_store:backup**: Git itself, the remote repository on GitHub, is the backup.
  - _answered by agent (judgment), because: Lead mode: answered from the brief by the lead agent_
- **shape:mcp-server:service:where**: It runs in-process inside the spec CLI node process (node src/discover/spec-cli.mjs), on the developer machine, not as a separate server.
  - _answered by agent (judgment), because: Lead mode: answered from the brief by the lead agent_
- **shape:mcp-server:service:supervised**: The agent session starts it per call or per MCP stdio session; no supervisor is needed because it holds no long-lived state beyond the spec folder.
  - _answered by agent (judgment), because: Lead mode: answered from the brief by the lead agent_
- **shape:mcp-server:service:reach**: It reads and writes only the spec folder on local disk and calls the configured model through the existing metered path.
  - _answered by agent (judgment), because: Lead mode: answered from the brief by the lead agent_
- **shape:mcp-server:service:health**: The answer-batch tests and the MCP tools/list handshake prove it; the reply itself lists accepted and refused items.
  - _answered by agent (judgment), because: Lead mode: answered from the brief by the lead agent_
- **shape:spec-store:file_store:location**: In the repo working tree under specs/NNN-name/ (state.json, spec.md, question-log.md).
  - _answered by agent (judgment), because: Lead mode: answered from the brief by the lead agent_
- **shape:spec-store:file_store:access**: The spec CLI and MCP server read and write it; people read spec.md.
  - _answered by agent (judgment), because: Lead mode: answered from the brief by the lead agent_
- **shape:spec-store:file_store:size**: Small, tens of kilobytes; no limit is needed.
  - _answered by agent (judgment), because: Lead mode: answered from the brief by the lead agent_
- **shape:spec-store:file_store:retention**: Kept for the life of the repo, as the record of the spec.
  - _answered by agent (judgment), because: Lead mode: answered from the brief by the lead agent_
- **shape:spec-store:file_store:backup**: Git commits of the spec folder; spec undo steps back a version.
  - _answered by agent (judgment), because: Lead mode: answered from the brief by the lead agent_
- **shape:model-gateway:service:where**: In-process in the spec CLI node process on the developer machine, not a separate server.
  - _answered by agent (judgment), because: Lead mode: answered from the brief by the lead agent_
- **shape:model-gateway:service:supervised**: Started per call or per MCP stdio session by the agent; no supervisor, because it holds no state beyond the spec folder.
  - _answered by agent (judgment), because: Lead mode: answered from the brief by the lead agent_
- **shape:model-gateway:service:reach**: Only the spec folder on local disk and the configured model endpoint through the existing metered path.
  - _answered by agent (judgment), because: Lead mode: answered from the brief by the lead agent_
- **shape:model-gateway:service:health**: The answer-batch tests and the MCP tools/list handshake; the reply lists accepted and refused items.
  - _answered by agent (judgment), because: Lead mode: answered from the brief by the lead agent_
- **shape:interviewer-model:agent:source**: The configured cluster model (mithra) through the existing metered model path; nothing new is added.
  - _answered by agent (judgment), because: Lead mode: answered from the brief by the lead agent_
- **shape:interviewer-model:agent:interface**: The MCP tools spec_next and spec_answer_batch, or the CLI; we assume it can send up to 25 answers per call and reads the reply to see what was refused.
  - _answered by agent (judgment), because: Lead mode: answered from the brief by the lead agent_
- **shape:human-approver:person:who**: The person who owns the repo and reviews the pull request.
  - _answered by agent (judgment), because: Lead mode: answered from the brief by the lead agent_
- **shape:human-approver:person:decides**: Whether the finished spec is approved and whether tickets are pushed.
  - _answered by agent (judgment), because: Lead mode: answered from the brief by the lead agent_
- **shape:human-approver:person:noanswer**: The spec stays a draft; nothing is approved, built or pushed until a person answers.
  - _answered by agent (judgment), because: Lead mode: answered from the brief by the lead agent_
- **ai-q1**: Capped batch, at most 25 answers per call, with the existing single answer path unchanged. Each answer goes through the same applyAnswer with the same refusals per item (owner rules by answer_mode, unknown ids, closed spec); a refused item never blocks the rest and the reply lists accepted and refused with reasons. Offered as the MCP tool spec_answer_batch and the CLI spec answer --batch file.json.
  - _answered by agent (judgment), because: Brief fixes the cap at 25 and the per-item refusal behaviour; single answers must stay as they are_
- **ai-q2**: Keep the existing interviewer model as the only asker: after the batch is applied it is called ONCE with every answer in its input and writes the next open question; no new agent is added.
  - _answered by agent (judgment), because: Lead mode: answered from the brief by the lead agent; brief says one aiNextQuestion call per batch_
- **behavior-frame**: When a lead agent calls spec_answer_batch with up to 25 answers, the system applies each through applyAnswer, then asks the model for one next question, and the lead agent gets the accepted and refused lists plus the next question.
  - _answered by agent (judgment), because: Lead mode: answered from the brief by the lead agent_
- **ai-q3**: No database at all. The batch reads the spec folder state.json once, applies every answer in memory and writes it once; sqlite and postgres are not involved and nothing moves to a server.
  - _answered by agent (judgment), because: Lead mode: answered from the brief by the lead agent_
- **probe:FR-2000:failure**: A refused or malformed item is skipped and logged with its reason; the others still land; a model failure skips only the next question.
  - _answered by agent (judgment), because: Lead mode: answered from the brief by the lead agent_
- **probe:FR-2000:undo**: The batch saves one version, so spec undo steps back the whole batch in one move.
  - _answered by agent (judgment), because: Lead mode: answered from the brief by the lead agent_
- **probe:FR-2000:scale**: The batch is capped at 25 answers, so ten times the volume is more calls, never a bigger single call.
  - _answered by agent (judgment), because: Lead mode: answered from the brief by the lead agent_
- **probe:FR-2000:many-users**: Two writers on one spec are not coordinated today; the batch does one read and one write so its own window is short.
  - _answered by agent (judgment), because: Lead mode: answered from the brief by the lead agent_
- **probe:FR-2000:phone**: Not applicable: it is a developer tool used from a terminal or an agent session.
  - _answered by agent (judgment), because: Lead mode: answered from the brief by the lead agent_
- **probe:FR-2000:cost**: It costs fewer model calls than answering one by one: one redraw and one next question per batch; a price rise only widens that saving.
  - _answered by agent (judgment), because: Lead mode: answered from the brief by the lead agent_
- **probe:FR-2000:security**: Each item keeps the same owner rules by answer_mode, so an agent cannot answer human-owned questions outside lead and agent mode; the path stays confined to the spec folder.
  - _answered by agent (judgment), because: Lead mode: answered from the brief by the lead agent_
- **probe:FR-2000:observability**: The reply lists accepted and refused items with reasons, and the question log records every answer and refusal.
  - _answered by agent (judgment), because: Lead mode: answered from the brief by the lead agent_
- **probe:FR-2000:onboarding**: The speckter skill in the repo and the README line describe the tool in a few sentences.
  - _answered by agent (judgment), because: Lead mode: answered from the brief by the lead agent_
- **probe:FR-2000:demo**: Run spec answer --batch with five answers and watch one next question come back instead of five.
  - _answered by agent (judgment), because: Lead mode: answered from the brief by the lead agent_

## What is at stake
- internal

## Size
- floor: paragraph (nothing raises it); chosen: paragraph

## Ambition pass
- #1 Add a `dry_run: true` flag to spec_answer_batch and `--dry-run` to `spec answer --batch` that runs the per-item apply and coverage in memory and returns the accepted/refused lists plus the next question without writing state.json, the question log, or a version, so a lead agent can fix a malformed batch before it counts.: rejected (Out of scope for the first cut: the brief fixes the batch at 25 answers with per item refusals; this is a later follow-up)
- #2 Accept a client-supplied `batch_id` on each batch call and persist the reply keyed by it, so a lead agent retrying after a timeout gets the original accepted/refused reply with `replayed: true` and no answer is applied twice.: rejected (Out of scope for the first cut: the brief fixes the batch at 25 answers with per item refusals; this is a later follow-up)
- #3 Give every refusal a stable machine-readable code (`owner_human`, `unknown_id`, `spec_closed`, `malformed_item`) and return a `retry` array of the refused items pre-shaped as {id, answer, missing_fields}, so the lead agent can resubmit only the fixable items without parsing prose.: rejected (Out of scope for the first cut: the brief fixes the batch at 25 answers with per item refusals; this is a later follow-up)
- #4 Stamp state.json with a `state_rev` counter and require the batch call to echo the `state_rev` it read, returning a `state_conflict` listing the changed question IDs and writing nothing when they differ, so a human's concurrent CLI answer is never silently overwritten by a batch.: rejected (Out of scope for the first cut: the brief fixes the batch at 25 answers with per item refusals; this is a later follow-up)
- #5 Include in the batch reply an `agent_answerable_ids` list of the open questions the current answer_mode lets the lead agent answer, so the agent can assemble its next batch without a separate spec_next round trip.: rejected (Out of scope for the first cut: the brief fixes the batch at 25 answers with per item refusals; this is a later follow-up)

## Compared to the best
- #1 GitHub Spec Kit: a project constitution file whose rules are injected into every model call and checked against each generated artifact: rejected (Not part of agent batch mode; covered by other specs or later work)
- #2 GitHub Spec Kit: a cross-artifact consistency audit command that flags contradictions between spec, plan and tasks before a human approves: rejected (Not part of agent batch mode; covered by other specs or later work)
- #3 GitHub Spec Kit: a clarify step that ranks open questions by impact and offers suggested answer options instead of only asking: rejected (Not part of agent batch mode; covered by other specs or later work)
- #4 GitHub Spec Kit: agent-agnostic prompt templates so the same workflow runs on Copilot, Cursor, Gemini and Claude, not just Claude Code: rejected (Not part of agent batch mode; covered by other specs or later work)
- #5 Kiro: requirements rewritten into numbered, auto-validated acceptance criteria (EARS-style) rather than free-form answers: rejected (Not part of agent batch mode; covered by other specs or later work)
- #6 Kiro: derives a design document and a tasks document from approved requirements, each task traced back to a criterion: rejected (Not part of agent batch mode; covered by other specs or later work)
- #7 Kiro: steering files: persistent project rules auto-loaded into every session without per-session setup: rejected (Not part of agent batch mode; covered by other specs or later work)
- #8 Kiro: a supervised-vs-autopilot mode with per-file diff review before writes land: rejected (Not part of agent batch mode; covered by other specs or later work)
- #9 Taskmaster AI: a dependency graph across items with automatic selection of the next unblocked item when the agent asks: rejected (Not part of agent batch mode; covered by other specs or later work)
- #10 Taskmaster AI: complexity scoring per item to decide which answers need follow-up expansion into subtasks: rejected (Not part of agent batch mode; covered by other specs or later work)
- #11 Taskmaster AI: tag-scoped state per branch or feature so parallel spec efforts do not overwrite each other: rejected (Not part of agent batch mode; covered by other specs or later work)
- #12 Taskmaster AI: one call that expands a coarse item into concrete subtasks with implementation hints: rejected (Not part of agent batch mode; covered by other specs or later work)

## Model use
- 63 model call(s), about $1.6655 estimated from returned token usage

## Open questions
- None: every required question is answered.

## What we cut and why
- Nothing cut.
