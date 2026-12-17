---
paths:
  - src/dashboard/
---
# Spec: The calm desktop layout

Status: APPROVED
APPROVED: Eric Newbury 2026-12-17 (approved the calm desktop mock with one change: "follow a similar logic as mobile. Tabs to compartmentalize, but keep chat/answer, written spec, and graph on the same page, but use more drop downs.")
Stakes: internal
Ticket: VAL-1460

## Why

The desktop dashboard put everything on one long page in a mono terminal look, with review chips, the stack table and the answer log all visible at once. On 2026-12-17 Eric approved a calmer mock (one job per screen, the question as the hero, a header split into name and status on the left and small progress and cost meters on the right, one green accent for the next action, amber only for "needs you", sans for reading and mono only for ids and paths, reviews folded into one menu). His one change: follow the phone's logic, with tabs to compartmentalize, but keep the chat and answer, the written spec and the graph on the same page, and use more drop-downs.

## Goal

At 1024px and wider the live page shows the answer column, the written spec and the shape graph side by side. Secondary detail folds into drop-downs. Tabs hold only the rest: Log and Stack, plus a link to the Library.

## Requirements

- **FR-1010**: from 1024px wide, the page shows three panes together on the Interview tab: the chat and answer column, the written spec and the shape graph, in that order, side by side, each scrolling on its own, with no sideways page scroll at 1440 and 1920.
- **FR-1016**: Eric's review 2026-12-17 ("it isnt focusing enough on the chat top left, questions right under"): the chat is the anchor, at the top left, the biggest element on the page (open by default, at least 200px tall, shrinking before the question does, and the widest pane); the question or questions to answer sit directly under it in the same column, with their answer box; the written spec and the shape graph are the narrower, calmer panes on the right, their detail in drop-downs.
- **FR-1011**: the header is split: the spec name, a status pill and the stakes selector on the left (with the folder path in mono), and on the right a progress meter ("N of M answered"), a cost meter ("Model spend $x of $y"), the live indicator, the review menu and the Done button.
- **FR-1012**: the review chips and suggestions are folded into one "Ask for a review" drop-down in the header; the Done button is the one green button only when no question is left, otherwise it is quiet.
- **FR-1013**: secondary detail is a drop-down: the session chat (open by default), every section of the written spec (the first three, and any that just changed, start open), and a picked box's build details. The open or closed state survives live updates.
- **FR-1014**: tabs hold only the rest: Log (the full answer log, report downloads, the Close this spec button), Stack (the tech stack table) and a Library link. The phone's tab bar is not built on desktop, and the graph, spec and chat are never behind a tab.
- **FR-1015**: under 1024px the page is exactly as before, and from 760px down the phone layout is byte for byte the same; the live updates, lead-mode person-only actions, close and reopen, the library and the report downloads all keep working.

## Done when

1. At 1440x900 and 1920x1080 the three panes are visible together and the page has no sideways scroll.
2. The chat, a spec section and the review menu collapse and expand; Log and Stack switch and Interview brings the three panes back.
3. The existing phone tests pass unchanged, and the full test suite is green.

## Not in this spec

- A new phone design, or changes to the library or close-out screens.
