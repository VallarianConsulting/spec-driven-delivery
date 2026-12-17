---
paths:
  - src/discover/
---
# Spec: attaching `tickets --push` to an existing epic

Status: APPROVED
APPROVED: Kira-prime 2026-12-17 (VAL-1464); the two attachment kinds are Eric's decision, 2026-12-17
Stakes: internal

## Why

`spec tickets --push` always creates a NEW epic, every time it runs. A build that is
an iteration of work already in the tracker therefore gets a second epic beside the
first, and the two epics both claim the same work — so neither of them describes what
is actually being built. Eric decided on 2026-12-17 that the tickets should be able
to attach to something that already exists, in one of two ways: under a parent ticket,
or under a Linear Project.

The bug is worse than untidy. `pushTickets` records the id it created in
`report/tickets.json`, so a rerun is idempotent — but the FIRST run has already
committed the damage, and nothing in the tool can point at an existing epic instead.

## Goal

`spec tickets --push` can attach its tickets to an existing epic rather than creating
one: under a named parent ticket (the default attachment), or under a named Linear
Project. When no target is given it behaves exactly as before. A target that names
neither kind, or an unknown kind, is refused rather than silently creating a new epic.

## Design

`pushTickets` grows an options argument carrying the epic target. The client grows
`attachToProject` for the Linear case; the parent case needs no new client call
because Linear already takes a `parentId` on `issueCreate` and GitHub already links a
child to its parent in the body. The recorded id becomes the TARGET, so a rerun
attaches rather than creating, and the existing "never twice" rule still holds.

## Requirements: attaching to an existing epic

- **FR-1100**: `spec tickets --push` accepts an epic target of one of two kinds — a parent ticket (`--epic-parent <id>`, the default attachment) or a Linear Project (`--epic-project <id>`). With either, NO new epic is created: `createEpic` is not called at all. With no target, the current behaviour is unchanged and an epic IS created.
- **FR-1101**: an epic target that names neither kind, or names an unknown kind, is refused with a message that says which two kinds exist. It must not fall back to creating a new epic, because a silent fallback is the bug this spec exists to fix.
- **FR-1102**: the id recorded in `report/tickets.json` for `EPIC` is the TARGET's id when one is given. A rerun therefore attaches to the same target and creates nothing twice, exactly as the no-target case already does.
- **FR-1103**: a Linear Project target creates its children with the project set on the issue, and a parent-ticket target creates its children with that parent. The two are not interchangeable: a project is not a parent, and passing one where the other belongs leaves the ticket unattached in a way the tracker accepts silently.

## Done when (prove each one red first)

- With `--epic-parent`, `createEpic` is never called and every child is created under the named parent (FR-1100, FR-1103).
- With `--epic-project`, no epic is created and every child carries the project id (FR-1100, FR-1103).
- With no target, an epic is created exactly as before, and a rerun creates nothing twice (FR-1100, FR-1102).
- A target naming neither kind, or an unknown kind, is refused and creates nothing (FR-1101).
- The recorded `EPIC` id is the target's id, so a rerun attaches rather than creating (FR-1102).

## Not in this spec

- Choosing the target automatically. The operator names it; the tool does not guess a parent.
- Re-parenting tickets that already exist under a wrongly-created epic.
- GitHub Projects. The project kind is a Linear concept; a GitHub target takes a parent ticket.
