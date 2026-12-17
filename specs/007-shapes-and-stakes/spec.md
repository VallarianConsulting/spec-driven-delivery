---
paths:
  - src/discover/
  - src/dashboard/
  - kit/
---
# Spec: Typed shapes, a stakes dial and plain-language tickets

Status: APPROVED
APPROVED: Kira-prime (product owner for Vallarian internal use) 2026-12-17
Scoped with Eric Newbury 2026-12-17 (he answered "Yes, but the agent part needs more" and, after the shape list, "Nope, you got it").

## Why

The demo-builder spec (2026-12-16) was the first real build through this tool. It went wrong in three ways:
1. **Agents drawn but not specified.** The graph contained several agent boxes, but nothing said where each agent comes from or what it needs. Eric: "It installed a lot of agents in its own diagram without actually speccing agents."
2. **Security out of proportion.** Signed manifests, mutual TLS and undeletable backups showed up for a one-person internal tool. Some of those could lock an operator out of their own systems. All were cut by hand on 2026-12-17 (vallaryn-products b73e7c4a).
3. **Unreadable requirement lines.** Every ticket's requirement line was a garbled paste of the original idea, so builders worked from the "done when" line instead.

## Goal

A box on the graph is a typed promise. Each type of box carries the questions it must answer. A spec cannot be approved while any placed box has an open question, and every answer that implies work becomes its own ticket. Security depth follows a stakes level the person sets. Every requirement and every change made by a review round is written as one plain sentence a person can read.

## B1. Typed shapes on the graph

Every component in `arch.json` has a `kind` from a fixed list:

| kind | what it is |
|---|---|
| `agent` | an AI agent that decides or acts |
| `service` | our code that runs (API, worker, web server) |
| `database` | a store with a schema |
| `file_store` | files or blobs |
| `queue` | jobs or messages waiting to be handled |
| `outside_service` | someone else's API or SaaS |
| `browser` | a driven browser |
| `schedule` | something time-triggered |
| `person` | a human step |
| `screen` | a page or UI a person uses |

- Each kind is drawn as its own shape, with a small kind label, so the type is readable without colour.
- Components a person sees as new and ones that already exist stay visually distinct, as they are today.
- The model that drafts the graph must assign a kind to every box. A box with no valid kind is rejected, and the draft is retried once. If the retry also fails, the box is marked `unknown` and becomes a question for the human.
- A person can change a box's kind in the dashboard. That change re-opens the box's checklist.

## B2. Each kind carries a must-answer checklist

These checklists live in one data file, `src/discover/shapes.json`, not in prompts, so a team can add a kind or a question without touching the code.

**agent**
- **Source:** (a) we build it, (b) it already exists in the customer's repo (path required), or (c) a person does this part.
- **If we build it, all of the following:**
  - model, and its fallback when that model is down
  - tools, and what each tool may touch
  - how it is woken (event, schedule, message)
  - how it talks to other agents and people (comms)
  - memory: what it keeps across runs, and where
  - its spend cap
  - what happens while it is down or offline
  - who reviews its output before it has an effect
- **If it exists:** which interface we call, and what we assume about its behaviour.

**database:** engine, where it is hosted, who reads and who writes, how the schema changes (migrations), backups and the restore test, retention.

**file_store:** where it lives, who reads and who writes, size limit, retention, backup.

**queue:** what goes in, who drains it, what happens on failure (retry, dead letter), ordering.

**outside_service:** account and key name (vault name only), cost and limits, what happens when it is down, the exit path if we leave it.

**service:** where it runs, how it is started and supervised, what it may reach, how it is health-checked.

**browser:** which browser and profile, which logins it may use, which sites it may visit.

**schedule:** when it runs, what it starts, what happens if a run is missed or overlaps.

**person:** who, what they decide, and what happens if they don't answer.

**screen:** who uses it, and the main actions on it. Any new screen also needs the product owner's sign-off on its look.

Rules:
- Each checklist item becomes a question in the interview, in the existing three-options-plus-custom format, on the box it belongs to.
- Approval is blocked while any placed box has an unanswered checklist item. The dashboard shows each box's open count on the box itself.
- Every checklist answer that implies work produces its own ticket, linked to the box. For example, an agent we build gets separate tickets for its tools, its memory and its wake-up.

## B3. The stakes dial

The first question of every spec: **What is at stake?**
- **Internal:** our own tool or team.
- **Customer-facing:** outside users see it or rely on it.
- **Money, health or personal data.**

The stakes level sets how hard the security and outage review rounds push:
- **Internal:** basic hygiene only.
  - Keys are referenced by vault name and never written into files.
  - Nothing unapproved is published.
  - No private data in logs.
  - Nothing may make an operator unable to get back in.
- **Customer-facing:** adds authentication, rate limits, backups with a restore test, and monitoring.
- **Money, health or personal data:** adds an audit trail, encryption at rest, least privilege, and data retention rules.

Every level carries the **never-lock-out rule**: a review round may not add anything that cannot be undone by an operator with normal access. This rules out undeletable data, irreversible key rotations, and deny-all firewalls on shared machines, unless the person explicitly asks for one.

The dial is shown in the header and can be changed later. Changing it re-runs the review rounds.

## B4. Plain language

- **Requirement lines:** every requirement is one sentence in the form "When X, the system does Y, so that Z", rewritten from the answers. The raw idea text is never pasted into a requirement or a ticket. If a sentence cannot be made, the requirement becomes a question.
- **Ticket openings:** every ticket opens with one plain sentence saying what it does and why, before the box and the "done when" line.
- **Review-round changes:** every change a review round makes carries a one-line reason a non-engineer can read.
- **Cuts:** the spec ends with a "What we cut and why" list.
- **Proportionality check:** before approval, one pass asks "is any of this out of proportion for the stakes level?" Its findings are offered as cuts, and the person accepts or rejects each one.

## B5. Who runs it

An early question asks: who runs this day to day — a person, an agent, or a schedule?
- **An agent or a schedule:** the graph must contain that agent or schedule as a box, which brings in its checklist (B2).
- **A person:** a `person` box.

## Done when (prove each one red first)

1. A draft graph containing a box with no kind is refused and retried. A fixture with an `agent` box and an empty source blocks `spec approve` with a message naming the box and the missing items.
2. Answering "we build it" on an agent box opens all eight of its questions. Answering all of them produces at least the tools, memory, wake-up and comms tickets, each linked to the box.
3. On an internal-stakes fixture, the review rounds propose no undeletable backups, mutual TLS or signed manifests. On a money-stakes fixture they do propose an audit trail. A proposal that would lock an operator out is refused at every level.
4. On the demo-builder idea replayed as a fixture, no generated requirement contains a verbatim run of 12 or more words from the raw idea.
5. In the dashboard, each box shows its kind label and its open-question count. Changing a box's kind re-opens its checklist.

## Requirements: shapes, checklists, who runs it (lane A)

- **FR-760**: every box the graph draft returns carries a `kind` from the fixed list (agent, service, database, file_store, queue, outside_service, browser, schedule, person, screen); a draft with a box that has no valid kind is retried once (the retry names the boxes), and a box still without a kind is stored as `unknown` and asks a person one question, "what kind of box is this", whose answer must name a kind.
- **FR-761**: the checklists live in `src/discover/shapes.json`, one list per kind, each item with three options, a recommended one and a reason; an agent we build has the eight items model, tools, wake, comms, memory, spend, downtime and review, and an agent that exists has its interface; adding a kind or an item needs no code change.
- **FR-762**: each checklist item is asked as a three-options-plus-custom question on its box (`shape:<box>:<kind>:<item>`), and approval is refused while any placed box has an open item, with a blocker that names the box and the missing items; an agent that already exists must give its path in the answer.
- **FR-763**: every answered checklist item that implies work becomes its own ticket, linked to its box (`S-<box>-<item>`, a plain opening sentence, "Linked box:" in the ticket file); an answer that implies no work (for example "nothing kept between runs") makes none.
- **FR-764**: the dashboard graph draws each box in the outline of its kind with the kind written on it and the count of its open questions; a person changes a box's kind from the picker (`POST /api/kind`), which drops that box's checklist answers, withdraws approval and asks the new kind's questions.
- **FR-765**: once a graph exists the first checklist question is "who runs this day to day: a person, an agent, or a schedule"; the answer adds a person, agent or schedule box to the graph when it has none of that kind (with its checklist), and approval is refused while the graph lacks the box the answer names.

## Not in this spec

- **Desktop layout cleanup:** the mock is with Eric for a look: https://claude.ai/artifact/CjPzCQt9Gzebf1kpocKWjq.
- **Making the tool installable for other teams:** Linear OAuth, a GitHub connector, model choice, and config instead of hardcoded values. That is spec 008.

## Requirements: stakes dial and plain language (lane B)

- **FR-770**: "What is at stake?" (internal, customer-facing, money/health/personal data) is the first question of every spec started by the CLI or dashboard; the answer is stored in state as `stakes`, shown in the dashboard header, changeable there or with `spec stakes <level>`, and a change withdraws approval and re-runs the review rounds that had run.
- **FR-771**: the stakes level and its rules go into every review, review-suggest and stack-challenge call; on an internal spec a proposal of mutual TLS, signed manifests or undeletable backups is dropped (mutual TLS and signed manifests become an optional cut), and on a money-stakes spec the rules ask for an audit trail.
- **FR-772**: the never-lock-out rule is enforced in code at every level: a review or stack proposal with undeletable data (Object Lock), an irreversible key rotation or a deny-all firewall is refused and recorded as a cut, unless the idea or the persons own answers asked for that thing.

## Requirements: stakes dial and plain language (lane B)

- **FR-770**: "What is at stake?" (internal, customer-facing, money/health/personal data) is the first question of every spec started by the CLI or dashboard; the answer is stored in state as `stakes`, shown in the dashboard header, changeable there or with `spec stakes <level>`, and a change withdraws approval and re-runs the review rounds that had run.
- **FR-771**: the stakes level and its rules go into every review, review-suggest and stack-challenge call; on an internal spec a proposal of mutual TLS, signed manifests or undeletable backups is dropped (mutual TLS and signed manifests become an optional cut), and on a money-stakes spec the rules ask for an audit trail.
- **FR-772**: the never-lock-out rule is enforced in code at every level: a review or stack proposal with undeletable data (Object Lock), an irreversible key rotation or a deny-all firewall is refused and recorded as a cut, unless the idea or the person's own answers asked for that thing.
- **FR-773**: every requirement is one sentence "When X, the system does Y, so that Z", written from the answers (a model-written sentence when it passes, else composed), never the raw idea pasted in.
- **FR-774**: a guard rejects requirement or ticket text with 12 or more consecutive words copied verbatim from the raw idea; ticket and epic text is repaired before it is written.
- **FR-775**: every ticket opens with one plain what-and-why sentence, and every change a review round makes carries a one-line reason.
- **FR-776**: a proportionality pass before approval offers cuts the person accepts or rejects (an open cut blocks approval), and the spec ends with a "What we cut and why" list.
