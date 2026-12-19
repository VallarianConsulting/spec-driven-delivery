# Tasks: spec 022 agent batch mode

Dogfood: the spec was written through Speckter itself, in lead mode, in a scratch clone (answer_mode lead).

## Lane A: the spec

- [x] T-2000 (FR-2000) spec 022, interviewed in lead mode: specs/022-agent-batch-mode-a-lead-agent/spec.md and question-log.md.

## Lane B: batch answers

- [x] T-2010 (FR-2000) the batch apply, red first: src/discover/batch.mjs (applyBatch, parseBatch, checkBatchSize, MAX_BATCH 25); test/answer-batch.test.mjs.
- [x] T-2020 (FR-2000) `spec answer --batch <file.json>` and the MCP tool `spec_answer_batch`: one state read and one save, every item through applyAnswer, per-item refusals, one coverage pass, one graph redraw and one next-question call: src/discover/spec-cli.mjs, src/connector/server.mjs; test/answer-batch.test.mjs, test/connector.test.mjs.

## Lane C: agents that develop Speckter

- [x] T-2030 (FR-2000) the repo `.mcp.json` registers the `spec` server beside GitHub; a short `speckter` skill says how an agent runs a spec in lead mode; README lines: .mcp.json, .claude/skills/speckter/SKILL.md, .claude/README.md, README.md.

## Lane D: batch is the default in lead mode

- [x] T-2050 (FR-2000) `spec next` / `spec_next` in lead mode list every open question (up to 25) with options, recommendations and the batch instruction; a single lead answer prints a batch hint; skill, README and MCP descriptions say batch by default; one batch of N answers is one arch-draft and one review-suggest call: src/discover/v2.mjs, src/discover/spec-cli.mjs, src/connector/server.mjs; test/lead-batch-default.test.mjs.

## Lane E: fixes from the first real lead-mode run (Laureline go-live)

- [x] T-2060 (FR-2010) a base_url means openai-compatible (env or file); a model meant but not built fails loudly naming the key; `config check` shows the provider and its source: src/discover/model.mjs, src/config/check.mjs; test/lead-mode-fixes.test.mjs.
- [x] T-2065 (FR-2020) a real `node src/discover/spec-cli.mjs next` process in lead mode lists several questions and the batch hint: test/lead-mode-fixes.test.mjs.
- [x] T-2070 (FR-2030) `spec answer` and `spec answer --batch` record at once; the model work is owed in state.pendingWork and done once at the next `spec next`: src/discover/spec-cli.mjs; test/lead-mode-fixes.test.mjs.
- [x] T-2080 (FR-2040) scope type one-off or ongoing: the `f-scope` question, the operate-it items marked in shapes.json, the checklist scaled: src/discover/scope.mjs, src/discover/shapes.mjs, src/discover/shapes.json, src/discover/v2.mjs; test/lead-mode-fixes.test.mjs.
- [x] T-2090 (FR-2050) lead mode defaults evidence_roots to the cwd repo root: src/discover/evidence-default.mjs, src/discover/spec-cli.mjs, src/config/check.mjs; test/lead-mode-fixes.test.mjs.
- [x] T-2095 (FR-2060) a negated free-text answer never raises the size floor: src/discover/v2.mjs; test/data-negation.test.mjs.
- [x] T-2100 (FR-2070) one function decides every task's timeout: an explicit timeout_ms (model or role) wins, a self-hosted model waits at least 240 s, a paid API keeps its default, shown by `spec config check` as `timeout.<task>`: src/config/timeouts.mjs, src/discover/model.mjs, src/config/check.mjs, src/config/definition.mjs; test/task-timeouts.test.mjs (red first).
- [x] T-2110 (FR-2080) `spec next` and `spec start` run the next question and the review suggestion together after the redraw (two serial waits, not three); two calls in flight keep their own role and usage: src/discover/spec-cli.mjs, src/discover/v2.mjs (mergeBranches), src/config/roles.mjs; test/task-timeouts.test.mjs.

## Lane F: an agent may approve in lead mode

- [x] T-2120 (FR-2090) the `approvers` setting, the gate and `spec approve --as <agent> [--for <human>]` and the MCP `spec_approve` `as` and `for` inputs: src/config/definition.mjs, src/discover/agent-approval.mjs, src/discover/spec-cli.mjs, src/connector/server.mjs; test/agent-approval.test.mjs.
- [x] T-2130 (FR-2100) status, dashboard view and header chip show the approver; settings doc and schema regenerated: src/dashboard/view.mjs, src/dashboard-ui/spec/Page.jsx, src/dashboard/public/app.js, docs/SETTINGS.md, spec.config.schema.json; test/agent-approval.test.mjs.
- [x] T-2140 (FR-2110) the trace report names an agent approval: src/trace/check.mjs; test/agent-approval.test.mjs.
