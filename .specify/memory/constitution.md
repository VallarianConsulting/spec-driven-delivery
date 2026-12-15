# Spec-Driven Delivery Constitution

The principles below govern every change to this repository and every feature delivered
through it with the loop. They are non-negotiable: a change that violates one is sent
back, not rationalised. Amendments follow the Governance section.

## Core Principles

### I. Tests First (NON-NEGOTIABLE)
Every feature, fix, and CI check is written test-first: a failing test exists before the
code that makes it pass. Red is proven, then green. No stubs, no placeholders, no
`|| true`, no `skip`/`xfail`, no deleted test used to turn a check green — fix the real
thing. A suppression stays only where its comment names the specific reason. The full
suite runs green in CI on every pull request.

### II. Spec Traceability (NON-NEGOTIABLE)
Nothing lands without a chain: requirement id (FR-###) in an approved spec → task id (T-###)
in tasks.md → commit trailer (`Task: T-###`) → a test tagged `R: FR-###`. Requirements are
EARS statements derived from the discovery answers, FR numbering is stable (never renumber,
only add), and the spec declares its area in frontmatter `paths:`. CI fails a pull request
whose commits or tasks do not map to an approved spec; fails if the spec lacks the approval
marker; fails on a task with no requirement; and fails on a requirement with no test. Each
failure mode is proven red with a fixture pull request, then proven green.

### III. Human Approval Gates (NON-NEGOTIABLE)
No work proceeds on an unapproved spec. The discovery agent interviews the product owner
one question at a time, reads the target codebase for context, writes spec.md plus
open-decisions.md plus a contradictions list, and refuses to hand off until a human writes
the APPROVED marker. Merges to main are gated by a human; builders never self-merge and
never self-arm auto-merge.

### IV. No Invented Facts (NON-NEGOTIABLE)
No fabricated results, no client names, no invented numbers, no "demo" label. The README
separates what is measured (a literal command and its output) from what is inferred. A
claim without provenance is removed or explicitly marked as such. Test corpora are public
sample corpora only; no client documents, ever.

## The Delivery Loop
idea → discovery interview → approved spec → technical plan → sequenced tasks → Claude
Code implementation → tests → human approval. Each stage is a gate; the next does not
start until the current one is approved. Built on GitHub Spec Kit v1.5.0 (`/speckit-*`
skills); the discovery agent is a Spec Kit extension that runs before `/speckit-specify`.

## Quality Gates
- Full test suite green in CI; shared runners capped with `--maxWorkers=2`.
- Traceability CI green (Principle II), each red proven with a fixture.
- Setup reproduces in under 10 minutes on a clean machine, proven in a fresh worktree.
- Heavy compute only via `cy-agent-job` on basement-backend-server.

## Governance
This constitution supersedes ad-hoc practice. Amendments require a written rationale,
human approval, and a migration note for anything already built against the prior text.