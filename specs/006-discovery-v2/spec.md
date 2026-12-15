---
paths:
  - src/discover/
  - src/dashboard/
  - src/connector/
  - kit/
  - .claude/skills/discover/
---
# Spec: Discovery v2 — the spec engine that won't let anyone rush (VAL 1419 follow-on)

Status: DRAFT
Scoped with Eric Newbury (product owner) 2026-12-15, one question at a time; his answers are quoted where they decided something.

## Goal

Turn an idea into a complete, buildable plan whose size matches the real demands of the work, by forcing the questions an agent (or a person) normally rushes past, answering each with evidence or a human decision, and antagonizing every choice until nothing new turns up. Eric: "How do we push you to expand on specifications beyond very v1 answers of the goal." The first user is Kira-prime as lead agent; the same engine ships to humans and to clients' own agents.

## Who it is for (Q1: "all of the above")

Three pathways, one engine:
1. **Integrated (us):** Vallarian's lead agents spec our own builds; Eric answers only what needs a human.
2. **Adopted by a client's agent:** any coding agent (Claude Code, Cursor, others) drives it.
3. **Install kit:** a downloadable kit a team installs in its own repo. It must assume nothing of ours (no Kira app, no fleet).

## Surfaces (Q5/Q6 discussion)

- **Files in the repo are the source of truth:** spec, question log, answers, plan, stack map, all plain files under `specs/NNN-*/`. Works anywhere git works.
- **CLI** (humans and agents; agents mostly): `spec start "<idea>"`, `spec next`, `spec answer <id> <choice|custom text>`, `spec status`, `spec plan`, `spec approve`, `spec dashboard`.
- **Local dashboard:** one command opens it in a browser; shows the spec growing live, the open questions with one-tap options, who answered what and why, the plan, the diagram, costs.
- **Agent connector:** an MCP server exposing the same verbs as tools.
- **Notifications as plug-ins:** email and Slack generic; the Kira app is our own plug-in. None required.

## Behavior

### B1. The question format (Eric's technique)
Every question is shown with exactly three concrete options, one marked **Recommended** with a one-line reason, plus a **Custom** answer that accepts free text (and combinations, e.g. "D: all of the above"). A custom answer is parsed into the same structure as an option.

### B2. Forced questions (the things lead agents rush past)
Each spec must have, before approval, an answer to each of these, by evidence or by a human:
1. What does "done" look like, and the exact command/observation that proves it (including the OFF state).
2. Which environment(s), store(s), account(s) it touches; staging first?
3. Does it already exist, fully or partly (search the repo, tickets, merged PRs)? Is the request stale?
4. Does it touch money, prices, billing, or spend?
5. Who must see it before it ships (UI the owner must eyeball, outward-facing text)?
6. What happens on failure, and how is it undone?
7. What data does it touch (personal, secret, regulated) and where does that data go?
8. What existing tool/library covers it (build vs adopt)?
9. What breaks if a dependency goes down?
Packs may add questions per project kind (existing FR-105 mechanism).

### B3. Who answers (Q2: "D", a setting per install)
Config `answer_mode`: `human` (everything to a person) / `evidence` (the lead agent answers what it can prove from code, docs, tickets and past decisions, citing the evidence; goals, money, user-visible and risk questions go to a human) / `agent` (agent answers all; human approves the finished spec). Default for Vallarian: `evidence`. Every agent answer shows "answered by agent, because: <evidence links>" and a human can overrule it; an overrule reopens dependent sections.

### B4. Live spec, size follows demand (Q3 + Eric's refinement)
The spec is written as answers land, not at the end. An answer that opens new ground spawns follow-up questions and new sections; a closed answer ends its branch. An automatic estimate (systems/files touched, user-visible, money/data/security, reversibility) sets a **floor** only: e.g. "touches payments → cannot finish as a paragraph". Bumping the size up is free; going below the floor needs a written reason. Tiers: none (one-line fix), paragraph, full (pages).

### B5. Expansion past v1 (all five enforced — Eric: "All 5 of these should exist")
1. **Final form first:** the spec states the version worth demoing in six months before any v1; v1 is an explicitly named slice.
2. **Ambition pass:** a second agent as demanding product lead proposes the 5 best things nobody asked for; each is accepted or rejected on the record.
3. **"What about" probes** on every requirement: failure, undo, scale, many users, phone, cost, security, observability, onboarding, the demo.
4. **Compare to the best:** a research step names the 2–3 best products in the category and lists what they do that the plan doesn't.
5. **Thin-spec gate:** "basic", "v1", "later", "MVP", "TODO" need a written reason and a follow-up ticket; a spec below its tier's minimum depth is refused at approval.

### B6. Output: a mapped tech stack and build plan (Q4: "go nuts")
The answers become: a plan (components, tools/services chosen, with reasons), a diagram of how pieces connect, monthly running cost, build order, and tasks handed to builders with their tests attached (existing T-###/FR-### trace contract).

### B7. Every stack choice is antagonized
When a component enters the plan it gets its own round: new security holes? cost if the price triples? lock-in and the exit? what breaks if it is down? does it unlock a more ambitious final form? Answers feed back as new questions or a larger final form. The loop ends only when a full round adds nothing new.

### B8. Approval
The existing APPROVED-marker and no-[NEEDS CLARIFICATION] rules stand (FR-103, FR-107), plus: every forced question answered, every enforced expansion step recorded, the stack antagonized to quiescence.

## Proof of done (end to end, before any real project uses it)
1. A recorded run: `spec start` on a realistic idea → questions in the 3+recommended+custom format → some answered by evidence with citations, some by a human through the dashboard → the spec visibly grows → the five expansion steps fire and are recorded → a stack is mapped and antagonized → plan, diagram, cost, build order and traced tasks produced → approval refused while anything is open, allowed after.
2. The same run driven entirely through the CLI by an agent, and through the MCP connector.
3. A fresh-machine install from the kit with no Vallarian services present.
4. Red-first tests for every gate (thin-spec gate, floor, forced questions, overrule reopening, antagonist quiescence).

## Out of scope for this spec
Picking the first Vallarian package to build through it (happens after proof of done, per Eric). Hosted/multi-tenant SaaS version.

## Open decisions
- Model(s) the lead agent and the ambition agent run on, and cost cap per spec run.
- Where the dashboard state lives (files only vs a small local DB).
