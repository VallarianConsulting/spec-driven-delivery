---
paths:
  - src/dashboard/
  - src/dashboard-ui/
  - test/
  - docs/dashboard/
---
# Spec: A home page you build from tiles

Status: DRAFT (not approved; nothing under these paths changes for this spec until an APPROVED line is written)
Stakes: internal (a new page; no existing page changes what it does)
Ticket: child of the 1.0 epic (VAL-1456); after spec 017 phase 2 (it is built in the React app, never in the old pages)

## Why

Eric, 2026-12-18 17:32 (via Kira-prime): the home should be build-your-own tiles: spec progress, open questions, a mini graph, tickets, tests, cost, activity and connections, which a person can add, remove and rearrange. The look follows the 21st.dev "Ink Orbit" bento (cards with small live diagrams), in the Graphite palette of spec 017.

## Goal

Signing in lands on a home made of tiles. Each tile answers one question at a glance and opens the page that holds the detail. A person picks which tiles they see, in what order and at what size, and the dashboard remembers it.

## Tiles, and where each one's data comes from today

Read from the base branch (`src/dashboard/view.mjs`, `server.mjs`) on 2026-12-18:

| tile | shows | source today |
|---|---|---|
| Spec progress | each open spec and how far it is (questions answered, written, approved, done) | `GET /api/specs` + `GET /api/view` |
| Open questions | the questions still waiting for an answer, newest first; a tap opens the question | `GET /api/view` |
| Mini graph | the architecture graph of the chosen spec, small and live | `GET /api/view` (elkjs layout, as spec 017) |
| Tickets | the epic and ticket titles an approved spec produced | `GET /api/view` (`tickets`, only after approval) |
| Cost | model spend against the budget, and calls against the limit | `GET /api/view` (`usage.usd`, `maxUsd`, `calls`, `maxCalls`) |
| Connections | which connectors are on and whether each one answers | `GET /api/connections` |
| Tests | the proof each requirement carries, passing or not | **NO SOURCE TODAY.** See open question 1 |
| Activity | what changed, by whom, when | **NO SOURCE TODAY.** `GET /api/events` only signals that something changed; it keeps no history. See open question 2 |

## Requirements

- **FR-1800**: The home shall be a page of the spec 017 React app, served at `/` after sign-in, and the tiles shall be React components of that app, reflowed (never a second design) at phone width.
- **FR-1801**: A person shall add a tile from a picker, remove it, drag it to a new place and choose its size (1x1, 2x1, 2x2). At phone width tiles stack in one column in the same order, and rearranging uses move-up/move-down controls at least 44 px tall instead of dragging.
- **FR-1802**: The layout shall be saved per person on the server (signed-in person, spec 013) and come back on any device. With no saved layout, the home shows the default set: Spec progress, Open questions, Mini graph, Cost.
- **FR-1803**: Each tile shall read only endpoints the dashboard already serves, with the same sign-in, headers and listeners as spec 013. A tile adds no route to the public listener and never shows, returns or logs a credential (spec 009/013/014). The model key never appears on any tile.
- **FR-1804**: Each tile shall have loading, empty, error and ready states, each carrying a `data-state`, and every tile and control a `data-testid` (spec 018). A tile whose data cannot be read shows its error state; it never blanks the home.
- **FR-1805**: Live tiles (mini graph, open questions, cost) shall refresh when `/api/events` says something changed, animate with Motion as spec 017's graphical layer does, and stop animating under "reduce motion".
- **FR-1806**: The home's look shall be drawn and approved by Eric before any build (spec 017 phase 1 includes it), and each tile shall be checked against that reference at 1440 and 390 width.
- **FR-1807**: Proven red first: layout save and restore, the error state of each tile, reduce motion, and the security re-proofs of FR-1803.

## Done when

- A signed-in person adds, removes, resizes and reorders tiles; the layout returns after sign-out and sign-in on another browser.
- Each tile at 1440 and 390 matches the approved reference.
- Turning a tile's source off shows that tile's error state while the others still work.
- The public listener serves nothing new (proven by request).

## Open questions for Eric (must be answered before APPROVED)

1. **Tests tile.** Nothing records test results today. Option A: leave the tile out until a spec adds test results. Option B: this spec adds them (bigger scope). Recommended: A.
2. **Activity tile.** Nothing keeps a history today. Option A: the server keeps the last 200 events per spec (a new small store). Option B: leave it out for now. Recommended: A, since "what changed" is half the point of a home.
3. **Who sees whose layout.** Recommended: each person their own; no shared team layout in this spec.

## Not in this spec

- New tiles beyond the eight named.
- A shared or team layout.
- Renaming to Speckter (its own spec, as 017 says).
