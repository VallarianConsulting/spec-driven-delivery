# Tasks: spec 020 agent batch mode

Dogfood: the spec was written through Speckter itself, in lead mode, in a scratch clone (answer_mode lead).

## Lane A: the spec

- [x] T-2000 (FR-2000) spec 020, interviewed in lead mode: specs/020-agent-batch-mode-a-lead-agent/spec.md and question-log.md.

## Lane B: batch answers

- [x] T-2010 (FR-2000) the batch apply, red first: src/discover/batch.mjs (applyBatch, parseBatch, checkBatchSize, MAX_BATCH 25); test/answer-batch.test.mjs.
- [x] T-2020 (FR-2000) `spec answer --batch <file.json>` and the MCP tool `spec_answer_batch`: one state read and one save, every item through applyAnswer, per-item refusals, one coverage pass, one graph redraw and one next-question call: src/discover/spec-cli.mjs, src/connector/server.mjs; test/answer-batch.test.mjs, test/connector.test.mjs.

## Lane C: agents that develop Speckter

- [x] T-2030 (FR-2000) the repo `.mcp.json` registers the `spec` server beside GitHub; a short `speckter` skill says how an agent runs a spec in lead mode; README lines: .mcp.json, .claude/skills/speckter/SKILL.md, .claude/README.md, README.md.
