---
paths:
  - src/dashboard/
  - src/dashboard-ui/
  - test/
  - docs/dashboard/
---
# Spec: A home page you build from tiles

Status: APPROVED
APPROVED: Kira-prime (product owner) 2026-12-19 12:41Z, on Eric's delegation (07:40 EST: "stop waiting in questions, build"). The look is spec-driven-delivery #336 (approved as the base). The three open questions are answered below.
Stakes: internal (a new page; no existing page changes what it does)
Ticket: child of the 1.0 epic (VAL-1456); built in the spec 017 React app, never in the old pages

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
| Tests | the project's real CI for this spec: the GitHub check runs on the spec's PRs, pass / fail / pending, newest first | **NEW** `GET /api/tests` (answer 1), read through the GitHub connection that already exists |
| Activity | what changed, by whom, when: commits, PR events and stage changes | **NEW** `GET /api/activity` (answer 2), built from git history plus the PR timeline; nothing new is stored |

## Requirements

- **FR-1800**: The home shall be a page of the spec 017 React app, served at `/` after sign-in, and the tiles shall be React components of that app, reflowed (never a second design) at phone width.
- **FR-1801**: A person shall add a tile from a picker, remove it, drag it to a new place and choose its size (1x1, 2x1, 2x2). At phone width tiles stack in one column in the same order, and rearranging uses move-up/move-down controls at least 44 px tall instead of dragging.
- **FR-1802**: The layout shall be saved per person on the server (signed-in person, spec 013) and come back on any device. With no saved layout, the home shows the default set: Spec progress, Open questions, Mini graph, Cost.
- **FR-1803**: Each tile shall read endpoints the dashboard already serves, plus the two read-only routes this spec adds (`GET /api/tests`, `GET /api/activity`) and the layout routes of FR-1802. Every one of them sits behind the same sign-in, headers and listeners as `/api/view` (spec 013), answers 401 when signed out, and never shows, returns or logs a credential (spec 009/013/014): the GitHub token stays on the server. The model key never appears on any tile.
- **FR-1808**: `GET /api/tests` shall return the GitHub check runs of the PRs that belong to the chosen spec (name, conclusion pass / fail / pending, when, link), newest first. With no GitHub connection the Tests tile shows its empty state saying so, never an error page.
- **FR-1809**: `GET /api/activity` shall return the chosen spec's commits (from git, touching its spec folder or its paths), its PR events (opened, reviewed, merged, closed, from the PR timeline) and its stage changes (questions answered, written, approved, done, read from the spec's history), each with who and when, newest first, capped at 200. Nothing new is stored; it is derived on request.
- **FR-1804**: Each tile shall have loading, empty, error and ready states, each carrying a `data-state`, and every tile and control a `data-testid` (spec 018). A tile whose data cannot be read shows its error state; it never blanks the home.
- **FR-1805**: Live tiles (mini graph, open questions, cost) shall refresh when `/api/events` says something changed, animate with Motion as spec 017's graphical layer does, and stop animating under "reduce motion".
- **FR-1806**: The home's look shall be drawn and approved by Eric before any build (spec 017 phase 1 includes it), and each tile shall be checked against that reference at 1440 and 390 width.
- **FR-1807**: Proven red first: layout save and restore, the error state of each tile, reduce motion, the security re-proofs of FR-1803 (signed out gets 401 on every new route, no token in any response), and the shapes of FR-1808 and FR-1809.

## Done when

- A signed-in person adds, removes, resizes and reorders tiles; the layout returns after sign-out and sign-in on another browser.
- Each tile at 1440 and 390 matches the approved reference.
- Turning a tile's source off shows that tile's error state while the others still work.
- The public listener serves nothing new (proven by request).

## Answers (Kira-prime on Eric's delegation, 2026-12-19 12:41Z)

1. **Tests tile:** it reads the project's real CI, the GitHub check runs on the spec's PRs (FR-1808).
2. **Activity tile:** it reads the spec system's own record: commits, PR events and stage changes, from git plus the PR timeline (FR-1809). No new event store.
3. **Layout:** per person. Each signed-in person arranges their own tiles; a new person gets the default set (FR-1802).

## Not in this spec

- New tiles beyond the eight named.
- A shared or team layout.
- Renaming to Speckter (its own spec, as 017 says).
