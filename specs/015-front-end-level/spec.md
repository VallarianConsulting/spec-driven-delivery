---
paths:
  - src/discover/shapes.json
  - src/discover/shapes.mjs
  - src/discover/plan.mjs
  - src/discover/stack.mjs
  - src/discover/tickets.mjs
  - kit/templates/spec-model.md
  - docs/GUIDE.md
---
# Spec: How fancy should the screens be?

Status: APPROVED
APPROVED: Kira-prime (product owner) 2026-12-18, on Eric's delegation ("Answer your own questions this morning. Up to you.", 12:04Z) after he read the three calls (three levels with Graphical recommended, skills taken from upstream first, a Graphical not 3D dashboard) and named the product Speckter with the Graphite palette (10:42Z, 10:49Z).
Stakes: internal (it changes what every new screen the tool specs is built with)
Ticket: child of the 1.0 epic (VAL-1456)

## Why

Eric, 2026-12-18 03:15-03:38: when a spec has a front end, the drafting agent should "care about this and lean heavier front end", ask "how fancy or graphical they want the front end", and "if fancy at all, three.js or something else". "Html, imo, will die soon in the age of coding agents." The fleet rule since 2026-12-17 says the same: new app-like screens are React (Vite), anything 3D is three.js through React Three Fiber, never hand-written WebGL.

Read from main (12202f9): every box of kind `screen` already gets a checklist from `src/discover/shapes.json` (who uses it, the main actions, the look sign-off). Nothing in it asks how rich the screen should be, and nothing stops a plan from choosing plain HTML; the stack round (src/discover/stack.mjs) challenges cost, lock-in and security, never the look.

## Goal

For every new screen in a spec, a person picks how rich it is from three levels before approval. The level fixes the front-end stack in the plan and in every ticket the screen produces, so a builder never has to guess, and plain HTML is never the answer for a new screen.

## The levels

| Level | What the person gets | The stack it fixes |
|---|---|---|
| **Clean** | a tidy app: clear layout, good components, light transitions | React + Vite, a component kit, Motion for small transitions |
| **Graphical** (recommended) | the app feels alive: smooth motion, charts, diagrams, illustrated empty and loading states | Clean, plus Motion for page and list motion, a chart library, illustrated states |
| **Immersive** | 3D, particles, physics, a scene you move through | Graphical, plus three.js through React Three Fiber (drei, postprocessing), a physics engine where things collide or spring |

## Requirements

- **FR-1400**: The `screen` checklist shall gain one item, `level`, asked of every new screen (`isNew`), with the three levels above as its options, Graphical recommended, and the reason "a richer screen costs little more with an agent building it and reads as a finished product". The custom answer shall be accepted only when it names a React-based stack; an answer naming plain HTML, server templates without a component framework, or hand-written WebGL shall be refused with one plain sentence saying why and the three levels again.
- **FR-1401**: The spec model shall suggest a level for each screen from what it is for (a staff table suggests Clean; a customer-facing page suggests Graphical; anything the idea calls 3D, a scene, a game or a physics feel suggests Immersive) and say why in one line. The suggestion is shown as the recommended option; the person's answer wins.
- **FR-1402**: The `level` item is human-owned: an agent answer (`--by agent`) shall be refused, as for other questions about what users see.
- **FR-1403**: The answered level shall set the screen's front-end stack in the plan using the table above. The stack round shall treat that stack as decided: it may challenge a library inside it (which chart library, which physics engine) but shall not propose dropping React, or dropping three.js for an Immersive screen.
- **FR-1404**: Every ticket a screen produces shall carry a line "Front end: <level> (<stack>)", so the builder reads the level without opening the spec.
- **FR-1405**: A screen that already exists (`isNew` false) shall not be asked `level`; its tickets shall say "Front end: keep the existing look", in line with the fleet rule that working simple pages are not rewritten just to switch stacks.
- **FR-1406**: The drafting prompt (`kit/templates/spec-model.md`) shall tell the spec model to lean towards richer front ends, never to propose plain HTML for a new screen, and to name the level in the spec's own words for every screen.
- **FR-1407**: Approval shall be refused while any new screen has no `level` answer, with a blocker naming the screen, the same way as the other checklist items (spec 007 FR-762).
- **FR-1408**: The delivery shall go in the order checklist, suggestion, plan, tickets, prompt, documents, each task proven red first, and no file under this spec's paths shall change until the APPROVED line is written (the approval hook of spec 004 enforces it).

## Done when (prove each one red first)

- A spec with one new screen cannot be approved until `level` is answered; the blocker names the screen (FR-1400, FR-1407).
- Answering "plain HTML" as a custom answer is refused with the three levels shown; answering Immersive puts React Three Fiber in the plan and the stack round does not remove it (FR-1400, FR-1403).
- `--by agent` on `level` is refused (FR-1402).
- Every ticket of that screen carries the "Front end:" line; an existing screen's tickets say "keep the existing look" and it was never asked (FR-1404, FR-1405).
- The spec model's suggestion for "a 3D product viewer" is Immersive and for "an admin table of orders" is Clean, run against the stand-in model (FR-1401).

## Not in this spec

- Which skills a level loads into the builder's harness: spec 016.
- The tool's own dashboard: spec 017.
- Mobile-native screens (React Native); a mobile screen keeps today's checklist until a spec adds it.
