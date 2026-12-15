# Spec-Driven Delivery

A system that runs one delivery loop end to end — **idea → discovery interview →
approved spec → plan → tasks → Claude Code implementation → tests → human approval** —
built on GitHub Spec Kit v1.5.0. The point is that nothing lands on vibes: every
requirement traces to an approved spec, every task to a requirement, every commit to a
task, every test to a requirement, and a human approves before anything merges.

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

## Measured vs inferred

**Measured** — a literal command and its output:

- `npm test` → **138 passed / 0 failed** across 16 files: discovery engine 17,
  traceability 22, issue sync 46, Claude pack 53.
- Traceability CI: each failure mode — unapproved spec, a commit with no task, a task with
  no requirement, a requirement with no test — is proven red with a fixture pull request,
  then proven green.
- Setup: reproduced in a fresh worktree (above), well under ten minutes.

**Inferred / in progress** — designed and unit-tested, not yet proven end to end:

- The full loop on a real feature. The pilot in `VallarianConsulting/document-extractor`
  is the proof; its full trace lands in that repo's pull request.
- A live Jira Cloud run. The adapter is unit-tested against a mock server; a real site
  waits on a Jira site to point at.
- A live Claude Code session. The hook, subagents, and skills are unit-tested; driving the
  whole pack in a real session is part of the pilot.

## Layout

- `src/discover/` — the discovery engine: interview state machine, size gate, question
  packs, project context, contradiction detection, EARS requirement derivation, spec
  rendering, approval gate — plus its CLI.
- `src/sync/` — the issue sync: tasks and pull requests to GitHub Issues, and a Jira Cloud
  adapter, with its CLI.
- `src/trace/` and `scripts/trace/` — the traceability collector and checker.
- `.github/workflows/trace.yml` — the traceability CI gate.
- `specs/` — approved specs (001 traceability, 002 discovery, 003 issue sync, 004 Claude
  pack), each with its tasks and open decisions.
- `.claude/` — the Claude Code pack: `agents/` (spec-compliance, reviewer), `hooks/` (the
  pre-tool-use gate that blocks `src` edits on an unapproved spec), `skills/` (the Spec Kit
  `/speckit-*` skills, `discover`, and `trace-check`), and `settings.json`.
- `.specify/` — Spec Kit artifacts, including `memory/constitution.md`.
- `test/` — the discovery, traceability, issue-sync, and Claude-pack suites.