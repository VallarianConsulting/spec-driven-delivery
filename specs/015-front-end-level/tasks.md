# Tasks: spec 015 how fancy should the screens be

## Lane 0: this spec

- [x] T-1400 (FR-1408) write the spec, plan and tasks; no file under the spec's paths changes until the APPROVED line is written; the order of delivery and the approval gate are tested: specs/015-front-end-level/spec.md, specs/015-front-end-level/plan.md, specs/015-front-end-level/tasks.md; test/pack/hook.test.mjs, red first.

## Lane A: the checklist

- [x] T-1401 (FR-1400, FR-1405) the `level` item on the screen checklist: asked of a new screen only, three options with Graphical recommended and the stated reason, a custom answer accepted only when it names a React-based stack, plain HTML, server templates, hand-written WebGL and a combination refused with one sentence and the three levels: src/discover/shapes.json, src/discover/shapes.mjs; test/front-end-level-checklist.test.mjs, red first.
- [x] T-1402 (FR-1402, FR-1407) `--by agent` on `level` is refused like any human-owned question, and approval is refused while a new screen has no level, with a blocker naming the screen: src/discover/shapes.mjs; test/front-end-level-approval.test.mjs, red first.

## Lane B: the suggestion

- [x] T-1403 (FR-1401) the spec model suggests a level per new screen from what it is for (staff table Clean, customer page Graphical, 3D or game or physics Immersive) with a one-line reason, shown as the recommended option; a bad reply falls back to the rule; the person's answer wins: src/discover/level.mjs, src/discover/shapes.mjs, src/dashboard/arch.mjs, src/discover/model.mjs; test/front-end-level-suggest.test.mjs, red first.

## Lane C: the plan and the stack round

- [x] T-1404 (FR-1403) the answered level sets the screen's front-end stack in the plan (Immersive puts React Three Fiber in it) and the model is told it is decided: src/discover/plan.mjs, src/discover/shapes.mjs; test/front-end-level-plan.test.mjs, red first.
- [x] T-1405 (FR-1403) the stack round may challenge a library inside the stack but a change that drops React, or three.js for an Immersive screen, is kept as accept and recorded as a refused cut: src/discover/stack.mjs; test/front-end-level-stack.test.mjs, red first.

## Lane D: the tickets

- [x] T-1406 (FR-1404, FR-1405) every ticket of a new screen carries "Front end: <level> (<stack>)", an existing screen's say "Front end: keep the existing look" and it was never asked: src/discover/tickets.mjs, src/discover/shapes.mjs; test/front-end-level-tickets.test.mjs, red first.

## Lane E: the drafting prompt

- [x] T-1407 (FR-1406) the prompts lean to richer front ends, never propose plain HTML for a new screen and name the level in the spec's own words: kit/templates/spec-model.md, src/discover/model.mjs; test/front-end-level-prompt.test.mjs, red first.

## Lane F: the documents

- [x] T-1408 (FR-1400, FR-1408) the guide and the README say the question exists, inside the guide's limits: docs/GUIDE.md, README.md; test/front-end-level-docs.test.mjs, red first.
