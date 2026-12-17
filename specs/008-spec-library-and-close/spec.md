---
paths:
  - src/discover/
  - src/dashboard/
  - src/connector/
---
# Spec: A closed state for finished specs, and an All specs home

Status: APPROVED
APPROVED: Eric Newbury 2026-12-17 ("your mocks are good. Build them.")
Stakes: internal

## Why

A spec that has been approved, planned and ticketed had nowhere to end. It stayed editable forever, so a finished plan could be changed by one stray answer, and nothing said "this one is done". Eric's live specs also sit in separate folders (for example ~/spec-live/demobuilder and ~/spec-live/podclip), and the dashboard could only show one spec at a time, so there was no way to see all of them. On 2026-12-17 Eric reviewed two phone mocks, "All specs" and "Closed spec", and said "your mocks are good. Build them."

## Goal

A finished spec can be closed: it records who closed it and when, locks its answers, and shows a close-out screen with build progress read from the tracker. A closed spec is reopened as a new version, never edited. A home page lists every spec from every configured folder, live ones first, with filters and a way to start a new one.

## Design

The approved design is the two phone mocks (390x844), "All specs" and "Closed spec", from 2026-12-17. The phone version is built as mocked. The desktop version is the same content in a centered column no wider than 920px, with the same colours and type; there is no separate desktop design.

## Requirements: the closed state

- **FR-780**: `spec close` (CLI verb, connector tool `spec_close`, and a dashboard action `POST /api/close`) closes a spec, and is refused unless the spec is approved and its tickets exist; the refusal names what is missing. A close records who closed it (a person's name, or the agent) and when, and is saved as a version.
- **FR-781**: while a spec is closed, every answer, skip, chat message, box kind change, stakes change, cut decision, tier change, approval, plan and undo is refused with one clear message that says the spec is closed, by whom and when, and how to reopen it; this holds in the engine, the CLI, the connector and the dashboard, and undo can never open a closed spec.
- **FR-782**: `spec reopen` (CLI, connector tool `spec_reopen`, dashboard `POST /api/reopen`) creates a new version of a closed spec as its own folder (`<name>-v2`, then `-v3`), copying the closed spec's state and files, unlocked and pointing back at the one it came from; the closed spec is not touched, so it stays as the record. Reopening a spec that is not closed is refused.
- **FR-783**: `spec archive` (CLI, connector tool `spec_archive`, dashboard `POST /api/archive`) hides a spec from the Live and Closed lists, and `spec unarchive` brings it back; an archived spec keeps its state and still opens by its address.
- **FR-784**: who closed, reopened and archived a spec is recorded as agent or person, the way the stakes attribution is: an agent may close or reopen only where answer_mode is agent, a person must give a name, and each act is in the question log with its actor; the connector always acts as the agent and takes no identity from its caller.

## Requirements: the close-out screen

- **FR-785**: a closed spec opens on a close-out screen showing: a Closed badge with "Closed <date> by <who> . locked"; the one-line summary taken from the goal answer; stakes, the number of parts and the number of tickets; build progress as "N of M done" with a bar; the three most relevant tickets with their status (in review first, then building, then to do, then done); links to the final graph, the written spec, the tech stack and the build prompt; and the buttons "Reopen as v2" and "Archive" (or "Unarchive" for an archived spec).
- **FR-786**: ticket status is read through the tracker connector from the tracker the project configures (Linear), cached for five minutes, and never blocks the page: a request answers at once from the cache or from the local tickets list with the status "status unknown", and the refresh runs in the background with a time limit; with no tracker the local list is shown as "status unknown".

## Requirements: the All specs home

- **FR-787**: the dashboard lists every spec found under `specs/*` of its own root plus every root in the config `dashboard.spec_roots` (an array of paths), each with a stable id; a spec folder that does not resolve inside its root, or has no state file, is left out.
- **FR-788**: each spec is one of Needs you, Interview running, Approved, Closed or Archived; the list is ordered Needs you, Interview running, Approved (each newest change first), then Closed (newest close first), then Archived; each row carries the title, status, answered of total, stakes, last change time and, where there is one, ticket progress.
- **FR-789**: the All specs page shows the Live and Closed lists with the filters Live, Closed and Archived, with the most recent closed specs under "Recently closed" on the Live filter, and a "+ New spec" button that asks for the idea and starts the spec through the same start path as `spec start`, acting as the named person the dashboard was started for, and refusing with the same message when there is none.
- **FR-790**: a spec opens at `/s/<id>` so a bookmark carries the spec id; the existing single-spec address with `?t=` keeps opening that spec and moves the page to its `/s/<id>` address; `/` without a token query, and `/library?t=`, are the All specs page.
- **FR-791**: spec roots come only from the config file, never from a request: a request names a spec only by an id that the server looks up in its own list, an unknown or malformed id is a 404, and every request still passes the token, Host and Origin checks.
- **FR-792**: the phone version (390 wide) is built as mocked with every tap target at least 44px tall and no horizontal overflow; at 1280 wide the same content sits in a centered column no wider than 920px.

## Done when (prove each one red first)

1. Closing an unapproved spec, or an approved one with no tickets, is refused; closing a ticketed approved spec records the person or agent and the time; an answer to a closed spec is refused by the engine, the CLI and the dashboard.
2. Reopening a closed spec makes a v2 folder whose state matches the closed one, unlocked, and the closed folder's files are byte for byte unchanged.
3. Archive hides a spec from Live and Closed and shows it under Archived.
4. With specs under two roots (the dashboard's own and one in `dashboard.spec_roots`), the library lists them all, ordered by status.
5. A tracker that never answers does not delay the close-out page; with a tracker the counts come from the tracker.
6. At 390x844 and at 1280 the All specs page and the close-out screen have no horizontal overflow and tap targets of 44px or more.

## Not in this spec

- Tracker states for GitHub issues (only Linear is read; GitHub shows "status unknown").
- Deleting a spec, or editing the config from the dashboard.
