---
paths:
  - src/discover/
  - .claude/skills/discover/
  - .specify/
---
# Spec: discovery agent (VAL-1419, Principle III)

Status: APPROVED
APPROVED: Kira-prime (product owner for Vallarian internal use) 2026-12-15

## Scope

The discovery agent: a Spec Kit extension that turns a raw idea into a complete,
buildable spec through a one-question-at-a-time scoping interview with the
product owner. It size-gates the request, asks a core question bank plus a
per-project-kind question pack plus a project-context file, surfaces
contradictions instead of resolving them, derives FR-### EARS requirements from
the answers, and refuses handoff until a human writes the APPROVED marker and no
`[NEEDS CLARIFICATION]` marker remains.

Out of scope: the traceability CI (spec 001), issues/Jira sync, the Claude Code
pack, the pilot — other lanes of VAL-1419.

## Requirements

EARS form ("While ⟨state⟩, when ⟨trigger⟩, the ⟨system⟩ shall ⟨response⟩");
each is testable one-to-one (the proving test is named in test/discover*.test.mjs).

- **FR-101**: While an interview is scripted, when a complete fixture is
  processed, the agent shall produce a behavior-framed spec carrying every
  Build-form section, plus an open-decisions record for anything not answered
  with confidence.
- **FR-102**: While answers contradict, when a concept is asserted both ways
  across different answers, the agent shall flag the contradiction — surfaced to
  the product owner, never silently resolved; a coherent interview shall not be
  flagged.
- **FR-103**: While a spec is not approved, when no human has written the
  APPROVED marker, the agent shall refuse handoff; once the marker is present,
  it shall allow handoff.
- **FR-104**: While an interview runs, the agent shall ask one question at a
  time and advance on answer, firing a dynamic follow-up when an answer is thin
  or contradictory.
- **FR-105**: While a project-kind question pack is selected, the agent shall
  extend the question set with the pack's questions, each carrying its purpose.
- **FR-106**: While a project-context file lists questions the code or docs
  already answer, the agent shall skip those questions.
- **FR-107**: While any `[NEEDS CLARIFICATION]` marker remains, the agent shall
  block approval even when the APPROVED marker is present.
- **FR-108**: While a request is triaged, when it is tiny (a one-liner or a
  bug), the agent shall route it to the bugfix path rather than the full
  ceremony.
- **FR-109**: While a request takes the bugfix path, the agent shall produce a
  spec shaped current behaviour / expected behaviour / behaviour that must not
  change.
- **FR-110**: While answers exist, the agent shall derive FR-### requirements
  from them as EARS statements, with no separate interview field.
- **FR-111**: While a requirement is approved, the agent shall keep FR numbering
  stable — never renumber an approved FR, only add.
- **FR-112**: While a spec is rendered, the agent shall carry frontmatter
  `paths:` and a Requirements section holding the FR-### entries, for the
  product owner to review, edit, or reject each before approval.
- **FR-113**: While `paths:` is resolved, the agent shall take it from
  repoContext plus any area the product owner names, shown at approval so it can
  be corrected.

## Conventions the pipeline must follow

- Test tags are comment lines carrying `R: FR-###` (one id per line).
- Tasks reference their FRs on the task's own line (`- [ ] T-101 (FR-101) …`).
- Spec areas are path prefixes in frontmatter `paths:`.
- The APPROVED marker is a line whose value is APPROVED (`Status: APPROVED` or
  `APPROVED: <who> <date>`), never a mention in prose.
- FR ids are unique repo-wide, in per-spec blocks: 001 trace = FR-0xx,
  002 discovery = FR-1xx, 003 issue/Jira sync = FR-2xx, 004 Claude pack = FR-3xx.
  Task ids follow the same block per spec: 002 discovery = T-1xx.