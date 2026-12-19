---
paths:
  - src/discover/shapes.json
  - src/discover/shapes.mjs
  - src/discover/model.mjs
  - src/discover/tickets.mjs
  - src/discover/plan.mjs
  - kit/skills/
  - kit/templates/spec-model.md
  - docs/GUIDE.md
---
# Spec: QA hooks in everything we build, by default

Status: APPROVED
APPROVED: Kira-prime (product owner) 2026-12-18, on Eric's request (voice, 12:57Z: "we want to have the model suggest to people putting in QA code itself... that should be a default... prompt it for all components, pages, signals, statuses, just filling it with the code that is necessary for the AI to be able to QA what they're looking at").
Stakes: internal (it adds a requirement to every spec the tool writes and every ticket it makes)
Ticket: child of the 1.0 epic (VAL-1456); follows spec 015 (front-end level) and 016 (skills library)

## Why

The same morning, agents walked the Laureline tours "about 20 times" (Eric) and never saw the overlaps, clutter and duplicate buttons he saw at a glance, because nothing in the code told an agent what was on screen. An agent can only check what the product reports. Today the tool asks no question about it and no ticket carries it, so QA hooks are added after the fact, if at all.

## Goal

Every spec the tool writes requires, by default, the code an agent needs to check the product: a stable test id on every component, page and control; a readable state for every loading, empty, error, success and status condition; and signals for what is on screen and whether it worked. Every ticket says so, and a spec without them cannot be approved unless a person waives it, in writing, for a named reason.

## Words used here

"QA hooks" means: (1) a stable `data-testid` on every page, component and control a person can act on or read; (2) a `data-state` (or an equivalent attribute the stack uses) that names the current state of anything that loads, fails, empties or changes status; (3) for a backend or agent, a health or status output and a structured log line per action an agent can read; (4) for 3D/canvas content, an exposed state (scene id, ready flag, frame stats) because a canvas has no DOM.

## Requirements

- **FR-1700**: Every box of kind `screen`, `service`, `agent` and `schedule` shall gain one checklist item, `qa-hooks`, whose recommended option is "Full QA hooks (test ids, states, signals), the default" and whose reason is "an agent can only check what the product reports". The other two options are a narrower set the person names, and "None", which requires a written reason and is recorded as a waiver.
- **FR-1701**: The item is pre-answered with the recommended option for every new box; a person may change it, and an agent may not change it to "None" (`--by agent` refused for a waiver).
- **FR-1702**: The spec model shall write a "QA hooks" section into every spec, listing per screen the controls and states that get test ids and state markers, and per service or agent the status output and log line, in the spec's own words.
- **FR-1703**: Every ticket that builds a box with QA hooks shall carry the line "QA hooks: test ids on every control; states: <list>; signals: <list>", and its done-when shall include a check that reads them (a test that finds each id and reaches each state).
- **FR-1704**: Approval shall be refused while any new box has no `qa-hooks` answer, or has "None" without a reason, with a blocker naming the box.
- **FR-1705**: The skills library (spec 016) shall carry a `qa-hooks` skill describing the conventions per stack (React, plain DOM, React Three Fiber/canvas, backend service, agent) that every build agent loads when a ticket carries the QA hooks line.
- **FR-1706**: `spec doctor` shall report, for each approved spec, the share of its named test ids and states that exist in the code, read from the code, never typed.
- **FR-1707**: The delivery shall go in the order checklist, pre-answer and waiver, spec model section, tickets, approval check, skill, doctor, documents, each task proven red first, and no file under this spec's paths shall change until the APPROVED line is written.

## Done when (prove each one red first)

- A new screen in a spec is pre-answered "Full QA hooks"; changing it to "None" without a reason is refused; `--by agent` cannot waive it (FR-1700, FR-1701, FR-1704).
- The written spec has a QA hooks section naming the screen's controls and states (FR-1702), and every ticket of that screen carries the QA hooks line and a done-when check (FR-1703).
- `spec doctor` reports 0% on an empty repo and 100% after the ids and states exist in a fixture app (FR-1706).

## Not in this spec

- The visual layout check (overlap, clutter, frame stutter): it is built per product (Laureline's walker) and may become its own spec once proven.

- **FR-9901**: Throwaway proof requirement with no test, to show the ratchet fails a NEW untested requirement.
