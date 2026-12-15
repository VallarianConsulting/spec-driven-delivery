---
name: discover
description: "Use when a raw idea, feature request or bug has to become an approved spec before any implementation. Drives the discovery interview (one question at a time) with the product owner through the discovery engine, which writes spec.md, open-decisions.md and the contradictions list."
---

# Discover

This skill drives the discovery engine; it does not hold the questions. The engine, its
question bank, the question packs and the project-context layer live in `src/discover/`
(`engine.mjs` is the single source of truth). Read them there, not here.

## Run it

- Interactive interview, one question at a time: `node src/discover/cli.mjs --interactive`
- Scripted run from an answers file: `node src/discover/cli.mjs --fixture <file> --out <dir>`

Ask the product owner each question the engine returns, in plain English, one at a time. Do not
batch questions and do not answer for them. When an answer is vague, probe; when it contradicts an
earlier one, say so and let them resolve it.

## What comes out

`specs/NNN-slug/spec.md` (requirements as EARS statements with `FR-###` ids),
`open-decisions.md`, and the contradictions list. Spec Kit's `/speckit-clarify` then works through
any `[NEEDS CLARIFICATION]` markers.

## The gate

The spec is `Status: DRAFT` until a human writes `Status: APPROVED`. You never write that marker.
Until it is there, the PreToolUse hook in `.claude/settings.json` blocks edits under `src/`, and
CI's trace check fails the pull request.
