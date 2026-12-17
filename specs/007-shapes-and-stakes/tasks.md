# Tasks: spec 007 shapes and stakes

## Lane A: typed shapes, checklists, who runs it

- [x] T-730 (FR-760) kind on every graph box, one retry, `unknown` plus a question: src/dashboard/arch.mjs, src/discover/model.mjs, src/discover/shapes.mjs; test/shapes-checklists.test.mjs, red first.
- [x] T-731 (FR-761) the checklists as data: src/discover/shapes.json; test/shapes-checklists.test.mjs, red first.
- [x] T-732 (FR-762) checklist questions on their boxes and the approval block: src/discover/shapes.mjs, src/discover/v2.mjs; test/shapes-checklists.test.mjs, red first.
- [x] T-733 (FR-763) a ticket per answer that implies work, linked to the box: src/discover/tickets.mjs; test/shapes-checklists.test.mjs, red first.
- [x] T-734 (FR-765) who runs it: src/discover/shapes.mjs, src/dashboard/arch.mjs; test/shapes-checklists.test.mjs, red first.
- [x] T-735 (FR-764) kind change re-opens the checklist: src/discover/shapes.mjs; test/shapes-checklists.test.mjs, red first.
- [x] T-736 (FR-764) kind shape and label, open-question count, kind picker: src/dashboard/view.mjs, src/dashboard/server.mjs, src/dashboard/public/app.js; test/shapes-dashboard.test.mjs, test/spec-dashboard-arch.test.mjs, test/spec-dashboard-ui.test.mjs, red first.

# Tasks: stakes dial and plain language (lane B)

- [x] T-740 (FR-770) stakes question first, header, change re-runs reviews: src/discover/stakes.mjs, src/discover/v2.mjs, src/discover/reviews.mjs, src/discover/spec-cli.mjs, src/dashboard/server.mjs, src/dashboard/view.mjs, src/dashboard/public/app.js; test/stakes.test.mjs, red first.
- [x] T-741 (FR-771, FR-772) level rules in review and stack prompts, never-lock-out enforced in code: src/discover/stakes.mjs, src/discover/reviews.mjs, src/discover/stack.mjs, src/discover/model.mjs; test/stakes.test.mjs, red first.
- [x] T-742 (FR-773, FR-774) one plain requirement sentence and the 12-word guard: src/discover/plain.mjs, src/discover/plain-model.mjs, src/discover/engine.mjs; test/plain-language.test.mjs, red first.
- [x] T-743 (FR-775) ticket opening sentence and review-change reasons: src/discover/tickets.mjs, src/discover/plan.mjs, src/discover/reviews.mjs, src/discover/stack.mjs; test/plain-language.test.mjs, red first.
- [x] T-744 (FR-776) proportionality pass, cuts and "What we cut and why": src/discover/plain.mjs, src/discover/prepare.mjs, src/discover/v2.mjs, src/discover/spec-cli.mjs, src/dashboard/server.mjs; test/plain-language.test.mjs, red first.

# Tasks: connector and test follow-ups

- [x] T-745 (FR-770, FR-776) `spec_stakes` and `spec_cuts` tools and a `stakes` argument on `spec_start` (agent or lead mode only, as `spec stakes`): src/connector/server.mjs, src/discover/spec-cli.mjs; test/connector.test.mjs, red first.
- [x] T-746 (FR-770) the dashboard live-indicator test waits (10 s, bounded) for the stream to open instead of reading it once: test/spec-dashboard-ui.test.mjs.

# Tasks: phone layout

- [x] T-750 (FR-764) stages derived from the graph links, and the ticket titles after Done, in the view: src/dashboard/view.mjs; test/dashboard-mobile.test.mjs, red first.
- [x] T-751 (FR-764, FR-770) the phone page, four bottom tabs (Ask, Graph, Spec, Wrap-up) built from the same view as the desktop, with the stakes selector and question: src/dashboard/public/mobile.js, src/dashboard/public/index.html, src/dashboard/public/app.js, src/dashboard/server.mjs; test/dashboard-mobile.test.mjs, red first.
- [x] T-752 (FR-764) graph cards with kind label, open count and in/out, and the contract sheet with the kind picker: src/dashboard/public/mobile.js; test/dashboard-mobile.test.mjs, red first.
- [x] T-753 (FR-776) reviews, the run-a-review sheet, cuts to accept or reject, Done, downloads and tickets on Wrap-up: src/dashboard/public/mobile.js; test/dashboard-mobile.test.mjs, red first.
- [x] T-754 (FR-764) the 390px layout test now expects the phone page instead of stacked desktop columns: test/spec-dashboard-ui.test.mjs.

# Tasks: phone graph diagram

- [x] T-755 (FR-764) the diagram builder is one function shared by the desktop column and the phone: src/dashboard/public/app.js (desktop output unchanged); test/dashboard-mobile.test.mjs, red first.
- [x] T-756 (FR-764) Graph tab opens on a Diagram | List switch, Diagram by default, the choice kept in localStorage: src/dashboard/public/mobile.js; test/dashboard-mobile.test.mjs, red first.
- [x] T-757 (FR-764) the diagram fits the phone width on open, pinch zooms and drag pans with pointer events, a Fit button resets, and a tap opens the contract sheet after any zoom or pan, with a 44px tap target per box: src/dashboard/public/mobile.js; test/dashboard-mobile.test.mjs, red first.
- [x] T-758 (FR-764) the existing phone tests that read the stage list now switch to List first: test/dashboard-mobile.test.mjs.
# Tasks: stack challenge stakes and option guard

- [x] T-760 (FR-770, FR-771) the stack challenge reads the stakes level through lane B's helper; on an internal spec RTO/RPO, SLA, HA, multi-region and formal DR questions are dropped and recorded as cuts, and the outage question shrinks to "down, and how do we get back in": src/discover/stakes.mjs, src/discover/model.mjs; test/stack-stakes-options.test.mjs, red first.
- [x] T-761 (FR-772) stack proposals go through the same never-lock-out screen (Object Lock and the rest) with a customer-facing control: src/discover/stack.mjs; test/stack-stakes-options.test.mjs, red first.
- [x] T-762 (FR-774) the 12-word verbatim guard applies to question options, and the fallback option A no longer quotes the idea: src/discover/v2.mjs, src/discover/ai-question.mjs; test/stack-stakes-options.test.mjs, red first.
- [x] T-763 (FR-774) one retry when the model returns no usable options, counted in the model-call budget: src/discover/v2.mjs; test/stack-stakes-options.test.mjs, red first.

# Tasks: shapes and short labels on the graph

- [x] T-765 (FR-764) red tests: each kind draws its own svg outline, labels are at most 2 words, a legacy arch.json gets a derived short, tapping opens the sheet titled with the full name at 390 and 1280: test/shapes-diagram.test.mjs.
- [x] T-766 (FR-764) the `short` field: the arch-draft prompt asks for it (max 2 words, about 16 characters, Title Case), validateArch checks it, and a missing or invalid one is derived from the label in code: src/discover/short.mjs, src/discover/model.mjs, src/dashboard/arch.mjs.
- [x] T-767 (FR-764) every box in the shared `buildDiagram` is drawn as its kind's inline svg outline (cylinder, pipe, spark, person, cloud, clock, window, folder, device, rounded, dashed) with the one short label, the new glow and the open-count badge kept: src/dashboard/public/app.js, src/dashboard/layout.mjs (box height 56).
- [x] T-768 (FR-764) tapping a box opens the sheet with the full name as its title, kind, why, tech stack and card, on the desktop and the phone: src/dashboard/server.mjs, src/dashboard/public/app.js, src/dashboard/public/mobile.js; older shape and phone tests now read the svg kind instead of the kind label.

# Tasks: add shapes to a frozen graph

- [x] T-769 (FR-760) `spec kinds`, the `spec_kinds` tool and the dashboard "Add shapes" button: one model call gives each box that lacks a kind its kind from the fixed list (anything else becomes unknown), sets only `kind` and `short` through setKind, never changes boxes or links, recorded as the agent with its reason or as the person, refused on a closed spec: src/discover/kinds.mjs, src/discover/model.mjs, src/discover/spec-cli.mjs, src/connector/server.mjs, src/dashboard/server.mjs, src/dashboard/arch.mjs, src/dashboard/view.mjs, src/dashboard/public/app.js, src/dashboard/public/mobile.js; test/kinds.test.mjs, red first.

# Tasks: simpler shape system

- [x] T-764 (FR-764) five true geometric shapes by family (circle, square, hexagon, diamond, triangle) from one kind-to-family table, colour by state (new green, existing grey, open questions amber), shapes at least 44px with the short label under them, a 5-shape 3-colour legend under the graph on desktop and phone; replaces the 11 per-kind outlines: src/dashboard/public/app.js, src/dashboard/public/mobile.js, src/dashboard/layout.mjs; test/shapes-diagram.test.mjs, test/shapes-dashboard.test.mjs, test/spec-dashboard-arch.test.mjs, test/spec-dashboard-ui.test.mjs, red first.
