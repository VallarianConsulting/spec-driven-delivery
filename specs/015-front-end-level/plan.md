# Plan: spec 015 how fancy should the screens be

## What changes, in the real files

| Area | Today (12202f9) | After this spec |
|---|---|---|
| Checklist | the `screen` kind in `src/discover/shapes.json` asks users, actions, signoff | one more item, `level`, asked only of a new screen (`when: {isNew: true}`), three options (Clean, Graphical recommended, Immersive), each with its stack kept as data in the item (`levels`); `shapes.mjs` reads that data |
| Custom answer | a question may carry a `check` (agent source needs a path, runs-it names a runner) | `level` gets a `check`: a custom answer must name a React-based stack, and plain HTML, server templates without a component framework, hand-written WebGL and a combination of levels are refused with one sentence and the three levels again |
| Who may answer | every checklist question already has `owner: 'human'`, and `applyAnswer` refuses `--by agent` on a human-owned question outside agent and lead mode | nothing new: `level` is built by the same `itemQuestion`, so it is refused the same way; no second mechanism |
| Approval | `shapeBlockers` names each box with open items | unchanged code: the new item is an open item, so the blocker names the screen and `level` (FR-762 path) |
| Suggestion | none; the recommended option is fixed data | new `src/discover/level.mjs`: `suggestLevel` (plain rule over the idea and the screen's name) and `ensureLevelSuggestions`, which asks the spec model once per new screen (task `level-suggest`), validates the reply and falls back to the rule; the result is kept in `state.levelSuggest[box]` and `shapes.mjs` shows it as the recommended option with its one-line reason; called from `draftArch` after the boxes are mirrored |
| Plan | `draftPlan` sends idea, answers, requirements | also sends `screens` (box, label, level, stack) and the rule; the engine, not the model, writes `plan.frontEnd` and puts the stack on the screen's component; `plan.md` gets a "Front end" section |
| Stack round | five questions per component; `screenProposal` refuses lock-out and gold-plating | a `change` that would drop React from a screen's component, or three.js from an Immersive one, is kept as "accept" and recorded as a refused cut, by the same `recordCut` path; the prompt says the stack is decided |
| Tickets | shape tickets carry box and answer; plan tickets carry the component | every ticket of a screen box (and every plan task on its component) carries "Front end: <level> (<stack>)"; an existing screen's say "Front end: keep the existing look" |
| Prompts | `SYSTEM` strings in `src/discover/model.mjs`; `kit/templates/spec-model.md` is the "bring your own model" page | the arch-draft, plan, options and new level-suggest prompts lean to richer front ends, never plain HTML, and name the level; `spec-model.md` carries the same rule in a short section |
| Documents | GUIDE and README say nothing of levels | one sentence each, inside the guide's limits |

New files: `src/discover/level.mjs`, `test/front-end-level-*.test.mjs`.

## Decisions

- **The levels are data on the item**, next to the options, so the checklist, the plan and the tickets read one table and cannot drift.
- **The suggestion is a rule first, a model second.** The model reply must name one of the three levels with a one-line reason; anything else falls back to the rule (3D, scene, game, physics, particles: Immersive; staff, admin, table, internal, back office: Clean; otherwise Graphical). The person's answer always wins, and the suggestion never answers anything.
- **A custom answer is judged by what it names.** React (or Next.js, Remix, React Three Fiber) is required; a banned phrase refuses it even beside React. Choosing A, B or C needs no check.
- **The engine writes the front end into the plan**, like the cost total: a model that forgets the stack cannot change the level a person picked. The stack round guards only React and, for Immersive, three.js; which chart library or physics engine stays open to challenge.
- **A screen's tickets are found by the box id**: shape tickets by `box`, plan tasks by `component` equal to the box id or to the plan component the engine matched to it.
- **`src/discover/model.mjs`, `arch.mjs` and the new `level.mjs` are outside the spec's `paths`** but carry the prompt, the call and the suggestion the spec asks for; the spec names `kit/templates/spec-model.md` as the drafting prompt, which in the repo is the model-setup page, so the rule goes to both.
- **Existing screens are never asked**: `isNew` false hides `level`; nothing else changes for them.

## Order and risk

Checklist, suggestion, plan, stack round, tickets, prompt, documents (FR-1408), each task's test written and seen failing first. Risks: the `shapes-checklists` tests count screen items (a new screen now has four); the plan fixture has no screen so existing plan tests must not change; the guide has a 900-word limit (827 now), so the sentence is short; a state without `levelSuggest` must keep working, so every reader defaults to the fixed recommendation.
