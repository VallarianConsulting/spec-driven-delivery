---
paths:
  - src/dashboard/
  - src/dashboard-ui/
  - package.json
  - package-lock.json
  - test/
  - docs/dashboard/
---
# Spec: The dashboard in React, with real graphics

Status: APPROVED
APPROVED: Kira-prime (product owner) 2026-12-18, on Eric's delegation ("Answer your own questions this morning. Up to you.", 12:04Z) after he read the three calls (three levels with Graphical recommended, skills taken from upstream first, a Graphical not 3D dashboard) and named the product Speckter with the Graphite palette (10:42Z, 10:49Z).
Stakes: internal (it rebuilds every page a person uses to answer questions and approve specs, including sign-in and the model key)
Ticket: child of the 1.0 epic (VAL-1456); after spec 015, which it uses on itself

## Why

Eric, 2026-12-18 03:38: "to use our own medicine. Our spec model front end should be react with proper graphical elements."

Read from main (12202f9): the dashboard is plain HTML and hand-written scripts served by `src/dashboard/server.mjs`: `index.html` + `app.js` (720 lines, the answer, written spec and graph of spec 010), `mobile.js` (563), `library.html/js`, `connections.html/js`, `modelkey.js`, `signin.html/js`, `signout.js`, `closed.js`. The graph is laid out by elkjs. A tool that tells every team "never plain HTML for a new screen" (spec 015) should not be built that way itself.

## Goal

Every dashboard page runs as a React app with the same behaviour as today, then gains a graphical layer: the architecture graph is alive (boxes and lines animate as answers change it), moving between questions and tabs is smooth, and approving a spec feels like a moment. Its level is Graphical (spec 015).

## Three phases, in this order

1. **Look first.** Kira-prime draws the reference for every page (desktop and phone width), with colours, sizes, spacing, type and motion written down. Eric approves it before any build. The builder reproduces it and makes no design choices.
2. **A faithful move.** Each page moves to React with no change a person can see beyond the approved look: same routes, same requests, same sign-in, same two listeners of spec 013, same phone layout.
3. **The graphical layer.** Only after phase 2 is merged: the live graph, the transitions and the approval moment, as the approved reference shows them.

## Requirements

- **FR-1600**: The dashboard shall be a React app built with Vite from `src/dashboard-ui/`, with pinned versions, and `server.mjs` shall serve its build. The built files shall be committed, and CI shall rebuild them and fail when the committed build differs from the source.
- **FR-1601**: Every route, request, header, cookie and status code of today's server shall be unchanged by phases 2 and 3; the server's tests shall pass untouched, and a test that reads a page's HTML shall be changed only to read the built page, never to weaken what it asserts.
- **FR-1602**: Every security property of specs 009, 013 and 014 shall hold and be re-proven on the React pages: the model key field exists only on the local listener and is write-only; the public listener answers 404 for it; no page shows, returns or logs a credential; the Connections view has no form for Linear or GitHub credentials.
- **FR-1604**: The pages shall work at phone width (390 x 844) with every control at least 44 px tall, as today's `mobile.js` does, and the phone layout shall come from the same React components, not a second app.
- **FR-1605**: The graphical layer shall use Motion and the existing elkjs layout (no three.js: the dashboard is Graphical, not Immersive), shall honour "reduce motion" by turning animation off, and shall keep the first screen interactive within 2 seconds on a mid-range phone over a normal connection.
- **FR-1606**: Each page in phases 2 and 3 shall be checked against its approved reference by looking at a rendered screenshot at desktop and phone width, with any difference listed and either fixed or approved.

## Done when

- Phase 1: Eric has approved the reference for every page.
- Phase 2: every existing server test passes unchanged; the security re-proofs of FR-1602 pass on the React pages; each page matches its reference at both widths.
- Phase 3: changing an answer that adds a box animates the box into the graph; with reduce motion on nothing animates; the first-screen time is measured on a phone-class device and meets FR-1605.

## Not in this spec

- New dashboard features. Anything that changes what a page does is its own spec.
- Renaming the product to Speckter (Eric 2026-12-18; no own domain, it lives under Vallarian): its own spec.
- The colour scheme: black and gray (Eric 2026-12-18); Eric picked Graphite (pure black, neutral grays, white, no hue; mock https://claude.ai/artifact/CLCKPLHUjS2MfmgYoJgkk9), the same palette Laureline moves to; the phase 1 reference uses it.

## Process (how this spec is delivered; not product behaviour, so no FR ids)

- **P1**: Phase 2 shall not start until the phase 1 reference is approved by Eric, and phase 3 shall not start until phase 2 is merged. Each phase is its own PR.
- **P2**: The delivery shall be proven red first for each behaviour it adds (the build check, reduce motion, the security re-proofs), and no file under this spec's paths shall change until the APPROVED line is written.
