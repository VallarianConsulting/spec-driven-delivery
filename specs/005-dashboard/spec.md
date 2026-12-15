---
paths:
  - scripts/dashboard/
  - docs/dashboard/
  - .github/workflows/dashboard.yml
  - test/dashboard.test.mjs
---
# Spec: trace dashboard (VAL-1419)

Status: DRAFT — handoff refused until a human writes the APPROVED marker.
Type: build

## Scope

A published static dashboard for the traceability system: a generator, committed
in this repo and reusable by any repo that installs the system, renders
`docs/dashboard/index.html` from the traceability collector's JSON plus the latest
main CI result — every value derived, nothing hand-typed. The page makes the loop
visible and provable to an outsider (a prospective client sees every requirement
in an approved spec built and proven by a test; the gate log shows the gate
STOPPING work, because the blocks are the proof the control is real) and to a
maintainer (a broken chain is visible at a glance). CI regenerates on every merge
to main and on a daily schedule; publishing is Pages-or-artifact, Pages optional;
the regeneration workflow never commits to main. The committed
`docs/dashboard/index.html` is a snapshot refreshed in normal PRs with a Task
trailer, carrying its own "as of" date so it never passes for live.

Derived from a full discovery interview (20 questions, core + expanding banks;
product owner: Kira-prime; answers A1–A20 all approved, 0 contradictions).

Out of scope: interaction beyond navigation and the progressive status filter
(no editing, no backend); auth and roles; long-term history or trend charts
(bounded gate-log tail only); real-time updates (freshness is generation-time);
per-repo theming; dashboards for repos that have not installed the system;
monorepo multi-package dashboards; pagination (a later spec); the Vallarian
listing-page link itself (owned by Kira-prime on vallarianai.com — this spec only
guarantees a stable URL to link to); the findings product (a different lane).

## Requirements

EARS form ("While ⟨state⟩, when ⟨trigger⟩, the ⟨system⟩ shall ⟨response⟩");
each is testable one-to-one (the proving test is named in test/dashboard.test.mjs).

- **FR-401**: While the trace system is active, when the dashboard generator runs
  over the collector's JSON, it shall produce a page in which every value is
  derived from that JSON — no number, id, name or timestamp is hand-typed or
  authored at render time.
- **FR-402**: While the dashboard is generated, when the collector's JSON reports
  specs, requirements, tasks and tests, the page shall show the four top-level
  counts as a flow strip, each equal to the derived set.
- **FR-403**: While the dashboard is generated, when a spec is approved, the page
  shall show a per-spec approval panel — who approved it, when, and its open
  questions; a spec without the approval marker shall be shown as unapproved.
- **FR-404**: While the dashboard is generated, when a requirement exists, the
  page shall show one card per requirement carrying its EARS text, its task, its
  commit (short sha and subject line only), the proving test, and a status of
  proven / untested / blocked.
- **FR-405**: While the dashboard is generated, when the latest main CI result is
  available, each card shall show whether its proving test PASSED on that run;
  when no CI result is available, the card shall show "no CI run recorded" and
  shall never guess.
- **FR-406**: While the dashboard is generated, when the trace check reports
  failures, the page shall show a gate log including the RED runs and why (rule
  and message) — not only passes — because the blocks are the proof the control
  is real.
- **FR-407**: While the dashboard is generated, when the trace check has
  failures, the gate light shall be red and when it holds, green; every status
  light shall carry a text label, never colour alone.
- **FR-408**: While generating, when the input JSON is missing, malformed, or
  internally inconsistent (any count that disagrees with the derived sets), the
  generator shall exit non-zero and write NO page — the last good page stands
  until a good one replaces it.
- **FR-409**: While no spec exists yet (bootstrap), when the generator runs, it
  shall render the bootstrap state and shall not crash.
- **FR-410**: While the trace check fails, when the generator runs, it shall
  still generate — a red gate and the gate log are the page's job; a check
  failure is not a generation failure.
- **FR-411**: While the system is installed, when a merge lands on main, when the
  daily schedule fires, or when a manual dispatch runs, CI shall regenerate and
  publish — an artifact always, Pages when enabled — and shall never commit to
  main; there shall be no per-push regeneration runs; the page shall carry its
  generated "as of" timestamp.
- **FR-412**: While a published page is viewed, when its "as of" is older than 48
  hours on the viewer's clock, a progressive script shall show a plain "This page
  is N days old" banner; with JavaScript off, the date alone shall still show.
- **FR-413**: While a repo has no GitHub Pages (private repo, free plan), the
  dashboard shall work as a committed `docs/dashboard/index.html` snapshot —
  refreshed in normal PRs carrying a Task trailer, its own "as of" date so it
  never passes for live — and as a CI artifact.
- **FR-414**: While the viewer prefers reduced motion, the page shall suppress
  its animations.
- **FR-415**: While the page is rendered, its text shall meet WCAG AA contrast on
  the dark glass, and every status light shall carry a text label.
- **FR-416**: While JavaScript is on, the viewer shall be able to filter the
  requirement cards by status (proven / untested / failing) as progressive
  enhancement; with JavaScript off, the page shall show everything.
- **FR-417**: While the page is generated, it shall show a commit's short sha and
  subject line only — never commit bodies, author names or emails, or full file
  paths beyond the spec/test file names — because on a buyer's repo the page may
  end up public and it carries the least we can.
- **FR-418**: While the page is generated, every derived string (subjects, spec
  text, messages) shall be HTML-escaped; a commit subject or requirement text
  containing `<script>` or `onerror=` shall render as inert text.
- **FR-419**: While the page is served, it shall carry a meta
  Content-Security-Policy: `default-src 'none'`, `script-src` for the inline
  script hashes only, `style-src` covering the inline styles, and no external
  loads.
- **FR-420**: While a requirement has an issue-sync mapping (FR → task → issue,
  read-only from the sync's output and tasks.md), its card shall link to the
  issue; when the mapping is absent, the card shall show no link and never guess.
- **FR-421**: While the page is generated, a requirement card shall deep-link its
  commit and its proving test on GitHub, and each spec's panel shall carry an
  anchor so a reviewer can deep-link one spec.
- **FR-422**: While the generated page would pass 1 MB or the repo carries more
  than 500 requirements, the generator shall still write the page, print a clear
  warning, and place a visible "large repo: pagination not built yet" note at the
  top; there shall be no silent truncation of cards or of the gate log beyond
  the stated bounded tail.
- **FR-423**: While a repo installs the system, running the one-command installer
  shall wire the collector, the generator, and a ready workflow file into the repo
  and list the files it wrote; the buyer commits them with their own git like any
  change — no scope warnings, no reach into their box after install.
- **FR-424**: While a buyer configures the dashboard, showing the approver handle
  shall be a setting — default on, with an option to show a role label (e.g.
  "Tech lead") instead — because some teams will not want names on a public page.
- **FR-425**: While the system is documented, the README shall name where a buyer
  reports a generator bug (an issue on the public repo) and the answer promise —
  within 2 business days — the support promise we sell.

## Behaviour, goal, audience (from the interview)

- **Trigger**: every merge to main, plus one scheduled run per day, plus manual
  dispatch; the published page is a static file — viewing costs nothing and runs
  no server-side work.
- **Goal**: make the traceability loop visible and provable to an outsider; the
  process itself is the sales asset; for maintainers, a broken chain visible at a
  glance.
- **Audience**: the repo's maintainers, reviewers, and prospective clients. The
  page is public; no internal names appear on the page or in the spec.

## Definition of working

1. Generate: `node scripts/trace/collect.mjs --base <sha> --head <sha>
   --json-out trace.json && node scripts/dashboard/generate.mjs --json trace.json
   --out docs/dashboard/index.html` — exit 0 and the file exists.
2. Test: `npm test` includes test/dashboard.test.mjs — red proven first against
   the unfixed generator, then green, on the backend server; a page generated
   from JSON with a MISMATCHED count fails the generator test.
3. Observe: the published URL shows the gate status, the four counts, the
   per-spec approval panel, requirement cards with their statuses, and the gate
   log, every value matching the collector JSON; the "as of" timestamp equals the
   last generation run.
4. OFF-state proof: in a fixture repo, an approved FR with no test and a
   requirement whose proving test fails render untested and failing, gate light
   red.
5. Reuse proof: the one-command installer in document-extractor produces its own
   dashboard from ITS collector JSON.

## Constraints

- Plain static HTML/CSS/JS from a Node (.mjs) generator — the repo's existing
  stack; no framework, no build step; zero runtime npm dependencies; the page
  loads no third-party resources (system font stacks; the mock's webfonts are
  not loaded under the CSP).
- Fully rendered HTML: data baked in at generation; renders with JavaScript off.
- The built-in GITHUB_TOKEN (read-only actions scope) only — no new secret, never
  embedded in the HTML.
- Public-safe: no secrets, no internal names, data-minimised per FR-417.
- The regeneration workflow never commits to main (a bot commit would fail the
  trace gate — `.html` is not a docs extension). The tested `docs/dashboard/`-
  scoped exemption is the named alternative, not the default.
- The builder's bot token cannot push workflow files: the workflow ships as a
  ready file described in the PR; Kira-prime commits it. The installer lists the
  files it wrote; the buyer's own git commits them.

## Rollout and gates (PO-ruled)

- Stage 1 (this repo): one PR; live on first merge to main. **Target: live by end
  of 2026-12-17** — the Upwork/Vallarian listing waits on it.
- Stage gate: Stage 2 (document-extractor) starts only after Stage 1's dashboard
  has been live for one full daily run AND Kira-prime has looked at it; Stage 3
  (buyers) only after document-extractor's is live and checked. Each stage's
  proof is the live URL plus that run's Actions id.
- Success a week in (all observable): live and fresh ("as of" within a day, no
  staleness banner); every requirement on the page with its true status and
  spec 005's own FR-4xx shown as proven (the dashboard dogfooded the loop);
  document-extractor's dashboard generated by the one command; the suite
  red-first-proven then green on every PR with no wrong number ever shipped; no
  false greens; a public-page audit finds no author emails, commit bodies, or
  internal names; the dashboard is linked from the system README and from the
  Vallarian listing page.
- Rollback: delete the workflow and `docs/dashboard/`; the generated page is
  inert HTML nothing depends on. A bad generation writes no page, so a broken
  generator can never replace a good page with a wrong one.

## Known limits (carried from the system README)

- A spec added mid-PR exempts that PR's earlier commits (spec 001's
  pre-activation exemption — by design, reviewer-visible) — the same exemption
  principle the dashboard renders.
- One dashboard per repo; no multi-repo aggregation; pagination is a later spec.
- Octopus merges beyond pairwise tree checks; the page rendered inside another
  site (it stands alone).

## Open questions

None — all 20 interview questions answered and approved by the product owner
(A1–A20, 2026-12-15), 0 contradictions detected. The two design decisions the
interview settled are recorded above: no-commit publishing with human-refreshed
snapshots (option a), and the listing-page link owned by Kira-prime on
vallarianai.com.
