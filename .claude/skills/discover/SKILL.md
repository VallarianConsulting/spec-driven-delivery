---
name: discover
description: "Use when a raw idea, feature request, bug, or \"let's build/fix X\" must become a complete, buildable spec before implementation. Runs a one-question-at-a-time discovery interview with the product owner, reads the target codebase for context, writes spec.md + open-decisions.md + a contradictions list, and refuses handoff until a human writes the APPROVED marker."
metadata:
  type: reference
---

# Discover — the scoping interview

Turn a raw idea into a complete spec through a scoping dialogue, so the builder
executes a full spec and never has to guess. The spec is built *through* the
interview, so it carries the product owner's full intent before any builder sees
it. A thin or mis-scoped spec ships thin work that still "passes" the downstream
gates — the fix is upstream, in the interview.

**The principle:** you cannot fix unreliable AI judgment with more AI
judgment-gates (it is circular). The reliable lever is a richly guided interview
plus asking the product owner when you genuinely do not know. Their judgment is
the reliable input; the builder then follows instructions instead of guessing.

## When to run this

Run this before writing any spec or ticket, whenever you have an idea, a feature
request, a bug, a production incident, a "we should…", or a vague want. Do not
translate the raw words straight into a thin spec.

## The protocol

1. **Classify the type.** Build (new capability — full dialogue, scope is
   everything), Debug (medium — repro plus expected/actual), Prod-incident (fast
   — speed beats a long Q&A), Refactor (medium — the invariant is everything),
   Research/spike (medium — deliverable plus time-box), Ops/infra (medium —
   draft-only prod writes). The type sets the form and the tempo.

2. **Read the target codebase first.** Before asking anything, read the repo the
   change will land in — its structure, existing conventions, and the surfaces it
   will touch. Context lets you ask sharper questions and propose concretely.

3. **Scope it — one question at a time.** Ask the type's questions (the question
   bank below) and *propose*: give the 80% solid spec, then invite the product
   owner to add the 20% and push it to 110%. Propose capabilities, approaches,
   and nice-to-haves they did not name. Never fire a wall of questions — one at a
   time, following up dynamically on whatever matters.

4. **Converge — never guess.** Iterate in natural language. Anything you cannot
   fill with confidence: ask one tight question. Never guess, never silently
   scope down. A thin spec does not hand off.

5. **Produce the artifacts.** Write `spec.md` (the Build form below, filled to
   the maximum information a builder needs), `open-decisions.md` (everything not
   answered with confidence), and a contradictions list (anything the interview
   stated both ways). Surface contradictions to the product owner; do not
   silently resolve them.

6. **Refuse handoff without approval.** The spec carries `Status: DRAFT` until a
   human writes the APPROVED marker. No work proceeds on an unapproved spec.

## Behavior framing (non-negotiable)

Frame behavior with behavior-verbs, not implementation-nouns: "When ⟨trigger⟩,
the system does ⟨Y⟩ and ⟨who⟩ gets ⟨Z⟩." Not "add a field." A noun-framed spec
lets a no-op satisfy it; a behavior-framed one cannot.

## Full scope, never a silent v1

State the complete final form, including nice-to-haves. Never the minimum. No
"v1 / MVP / minimal" unless the product owner explicitly says so.

## The question bank

The core questions live in `src/discover/engine.mjs` (`QUESTION_BANK`) — the
single source of truth. Core fields: behavior, goal, who it is for, trigger,
full scope, definition of working, constraints, out of scope, surfaces and
dependencies, build components; then expanding questions (data, errors, success,
frequency, integration, scale, security, rollout, priority, owner). Ask them one
at a time; follow up dynamically when an answer is thin or contradictory.

## Definition of working

Every spec states the exact command or observation that proves it works at
runtime — what the verifier must run.

## The approval gate

The engine's `checkApproval` refuses handoff while `Status: DRAFT`. A human
writes the APPROVED marker before the spec hands off to planning.

## Driving it

- Interactive interview: `node src/discover/cli.mjs --interactive`
- Scripted fixture (tests): `node src/discover/cli.mjs --fixture <file> --out <dir>`
- The pure logic is in `src/discover/engine.mjs` (createInterview, askNext,
  answer, detectContradictions, renderSpec, checkApproval, runFixture).

## The bar

A spec leaves this interview only when: behavior is framed as observable
behavior, full scope is stated, the definition of working is concrete, and every
field that could not be filled confidently was asked rather than guessed. If it
is thin, it does not hand off.