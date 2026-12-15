---
name: spec
description: Drive the spec discovery interview and approval with the `spec` verbs. Use when asked to write, answer, check or approve a spec, or before building a feature that has no approved spec.
---

# Driving `spec`

Run from the repo root with `node scripts/spec.mjs <verb>`, or call the MCP tools of the same names (`spec_start`, `spec_next`, ...).

1. `start "<idea>"` creates `specs/NNN-slug/` and shows the first question.
2. `next` shows the next open question. Each has three options, one marked Recommended, plus a custom answer.
3. `answer <id> <A|B|C|recommended|text>` records it.
4. `status` shows progress and every blocker. `approve --by "<name>"` refuses while any blocker remains.
5. `plan` works only on an approved spec.

## Rules you must follow

- Some questions are human-owned (goals, money, what users see, risk). You may not answer them: `--by agent` is refused. Ask the human and relay their words.
- Answer other questions with `--by agent --evidence "<file:line or command output>"`, and only when you can cite evidence. Never invent evidence.
- A person answers human questions in the CLI or the dashboard, never through the agent connector. The MCP tools `spec_answer` and `spec_approve` always act as the agent and take no identity.
- Never approve on your own. `approve` takes the name of a human who said yes.
- A refusal is information, not an error to route around. Read the blockers, then fix them.
- Never edit `specs/*/state.json` by hand.

Other verbs: `tier <tier> --reason`, `ambition run|add|decide`, `compare run|decide`, `allow-thin <term> --reason --ticket`.
