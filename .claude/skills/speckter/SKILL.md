---
name: speckter
description: Run a spec through Speckter from an agent session. Use when asked to write, answer, approve or ticket a spec with the `spec` MCP tools, or to develop Speckter itself and exercise its own interview.
---

# Running a spec as the lead agent

The repo's `.mcp.json` registers the `spec` MCP server (`node src/discover/spec-cli.mjs mcp`). Its tools are the `spec_*` verbs. The answer mode comes from `spec.config.json`; an agent cannot change it.

1. Set `"answer_mode": "lead"` in `spec.config.json` (lead mode: the model never answers, you answer every question and give a reason). Use a scratch clone when you only want to try it.
2. `spec_start` with the idea, `stakes` and a `reason`. It shows the first question.
3. Answer. One question: `spec_answer {id, answer, reason}`. Several at once: `spec_answer_batch {answers: [{id, answer, reason?, evidence?}]}`, at most 25 per call (CLI: `spec answer --batch file.json`). Every item gets the same checks as a single answer; a refused item does not block the rest, and the reply lists accepted and refused items with reasons. The model then writes ONE next question from everything answered, so read `spec_next` after a batch instead of guessing the questions.
4. `spec_status` lists what still blocks approval. Repeat step 3 until nothing blocks.
5. A human approves (`spec approve --by "<name>"` in the CLI or the dashboard). Never approve on a person's behalf.
6. `spec tickets --push` makes the tickets from the approved spec.

Rules: never invent evidence; a refusal is information, not an error to route around; never edit `specs/*/state.json` by hand.
