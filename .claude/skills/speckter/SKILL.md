---
name: speckter
description: Run a spec through Speckter from an agent session. Use when asked to write, answer, approve or ticket a spec with the `spec` MCP tools, or to develop Speckter itself and exercise its own interview.
---

# Running a spec as the lead agent

The repo's `.mcp.json` registers the `spec` MCP server (`node src/discover/spec-cli.mjs mcp`). Its tools are the `spec_*` verbs. The answer mode comes from `spec.config.json`; an agent cannot change it.

1. Set `"answer_mode": "lead"` in `spec.config.json` (lead mode: the model never answers, you answer every question and give a reason). Use a scratch clone when you only want to try it.
2. `spec_start` with the idea, `stakes` and a `reason`. It shows the first question.
3. Read the questions: `spec_next` returns ALL open questions (up to 25), each with id, text, options and the recommended answer.
4. Answer them in ONE call, by default: `spec_answer_batch {answers: [{id, answer, reason, evidence?}]}` (CLI: `spec answer --batch file.json`). Do not answer one question per call: each single answer costs about 3.3 model calls (graph redraw, next question, review suggestion), a batch costs the same for the whole batch, and a long spec answered one at a time goes over the 150-call cap. Every item gets the same checks as a single answer; a refused item does not block the rest, and the reply lists accepted and refused items with reasons.
5. Loop `spec_next -> spec_answer_batch -> spec_next` until `spec_next` says "Nothing blocks approval". `spec_status` lists what still blocks. `spec_answer` (one answer) still works but is not the path.
6. A human approves (`spec approve --by "<name>"` in the CLI or the dashboard). In lead mode only, an agent named in the `approvers` config list may approve for the human it is listed for: `spec approve --as <agent> [--for <human>]` (MCP `spec_approve` with `as`/`for`). It records "<agent> for <human> (agent approval, lead mode)". Do it only when that human has said yes; an agent not on the list is refused.
7. `spec tickets --push` makes the tickets from the approved spec.

Rules: never invent evidence; a refusal is information, not an error to route around; never edit `specs/*/state.json` by hand.
