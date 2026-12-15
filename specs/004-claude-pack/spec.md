---
paths:
  - .claude/agents/
  - .claude/hooks/
  - .claude/settings.json
  - .claude/skills/discover/
  - .claude/skills/trace-check/
  - .mcp.json
---
# Spec: Claude Code workflow pack (VAL-1419, spec 004)

Status: APPROVED
APPROVED: Kira-prime (product owner for Vallarian internal use) 2026-12-15
Approval: pending. A human (Kira-prime) replaces the Status line above with `Status: APPROVED` after review. The builder never writes it.

## Scope

The `.claude/` pack that makes Claude Code work inside the loop: two review subagents, two
skills that point at the other lanes' tools, a PreToolUse hook that refuses source edits
until the active spec is approved, a `settings.json` wiring the hook and the test command,
and an MCP config for the official GitHub MCP server. The Spec Kit `speckit-*` skills
already in `.claude/skills/` are not touched.

Out of scope: the discovery engine (`src/discover/`, Archie) and the trace gate
(`src/trace/`, `scripts/trace/`, Cyber): the pack's skills call them and never copy their
logic. The hook guards the four file-edit tools and, through an obvious-write matcher
(FR-315), writes made through the Bash tool; obfuscated writes still slip through, and the
README says so (FR-316).

## Design decisions (builder proposals for the approver)

- **Active spec, defined:** the first that resolves of (1) the `SPECIFY_FEATURE` environment
  variable, (2) `feature_directory` in `.specify/feature.json` (both are Spec Kit's own
  mechanism), (3) the current git branch when it is named `NNN-slug`, optionally behind one
  `prefix/` (for example `feat/003-issue-sync`), mapped to the one directory `specs/NNN-*`.
  No new state file is introduced.
- **Approved, defined:** the same three rules the trace gate applies (see
  `specs/001-traceability`), so hook and CI cannot disagree: a line whose value is APPROVED (`Status: APPROVED`
  or `APPROVED: <who> <date>`), no open `[NEEDS CLARIFICATION]` marker outside code spans,
  and no open entry in `open-decisions.md`.
- **Protected area:** the top-level `src/` directory, resolved after `..` and relative paths
  are normalised, so `docs/../src/x` is protected and `src/../README.md` is not.
- **Hook output:** a block is `permissionDecision: "deny"` with a reason, exit 0 (Claude Code
  hooks contract). An allow is exit 0 with no output, which leaves Claude Code's normal
  permission flow in charge; the hook never grants permission itself. A hook that cannot read
  its input exits 2 (blocking error) so a broken hook fails closed.
- **GitHub MCP token variable:** `GITHUB_PERSONAL_ACCESS_TOKEN` (the variable name the GitHub
  MCP server documents), not `GITHUB_TOKEN`, which Claude Code may treat as a covered
  credential and read as empty in remote server headers.

## Requirements

EARS form; each is proven by a test tagged with its id in `test/pack/`.

- **FR-301**: While the active spec is approved, when Claude Code is about to run Edit,
  Write, MultiEdit or NotebookEdit on a file under `src/`, the hook shall exit 0 with no
  output (no decision).
- **FR-302**: While the active spec is not approved, when Claude Code is about to run Edit,
  Write, MultiEdit or NotebookEdit on a file under `src/`, the hook shall return a
  `deny` decision whose reason names the spec and what is missing.
- **FR-303**: When the target path resolves outside `src/`, or the tool is not one of the four
  edit tools, the hook shall exit 0 with no output whatever the spec's state.
- **FR-304**: If no active spec resolves, then the hook shall deny edits under `src/` with a
  reason that says how to set the active spec.
- **FR-305**: When the hook resolves the active spec, it shall take the first that resolves of
  `SPECIFY_FEATURE`, `.specify/feature.json` `feature_directory`, then the `NNN-slug` branch.
- **FR-306**: When the hook judges approval, it shall require an APPROVED marker line, no open
  `[NEEDS CLARIFICATION]` marker and no open decision in `open-decisions.md`; a spec that
  merely mentions the word APPROVED in prose is not approved.
- **FR-307**: If the hook's input is not a JSON object with a `tool_name`, then it shall exit 2
  with the reason on stderr.
- **FR-308**: The pack's `settings.json` shall register the hook on PreToolUse for
  `Edit|Write|MultiEdit|NotebookEdit`, and the configured command, run as written, shall block
  an unapproved edit under `src/`.
- **FR-309**: The pack's `settings.json` shall allow the repository's own test command (the
  `test` script in `package.json`) without a permission prompt.
- **FR-310**: The `spec-compliance` subagent shall be read-only (no Edit, Write or NotebookEdit
  tool), shall refuse to judge against an unapproved spec, and shall report per FR id whether
  the diff implements it and a tagged test proves it.
- **FR-311**: The `reviewer` subagent shall be read-only and shall check the constitution's
  gates: tests written first, no stubs or skips, a `Task: T-###` trailer on every commit, no
  secrets in the diff.
- **FR-312**: The `discover` skill shall point at the discovery engine's CLI
  (`src/discover/cli.mjs`) and shall not restate its question bank.
- **FR-313**: The `trace-check` skill shall run the trace collector
  (`scripts/trace/collect.mjs`) and shall name every failure class it can report and the
  fix for each.
- **FR-314**: The pack's `.mcp.json` shall define the official GitHub MCP server with its
  token taken from an environment variable, and no file in the pack shall contain a literal
  token.
- **FR-315**: While the active spec is not approved, when Claude Code is about to run a Bash
  command whose obvious writes — a redirect (`>`/`>>`) target, a `tee` target, a `sed -i`
  file, a `cp`/`mv` destination, a `dd of=` value — land in the protected area (top-level
  `src/`, plus the paths the active spec declares in its frontmatter), the hook shall return
  a `deny` decision naming the targets, the spec and what is missing. When the spec is
  approved, or no obvious write lands in the protected area, the hook shall exit 0 with no
  output. Obfuscated writes (a path in a variable, a subshell, `eval`) are out of scope.
- **FR-316**: The pack's `settings.json` shall register the hook on PreToolUse for `Bash` as
  a separate matcher entry running the same command, and the pack README's Known limits
  section shall state what the Bash matcher sees and what still slips through.

## Definition of working

Piping the real PreToolUse JSON for an Edit of `src/x.mjs` into
`node .claude/hooks/require-approved-spec.mjs` prints a `deny` decision while the active
spec is `Status: DRAFT`, prints nothing once it is `Status: APPROVED`, and prints nothing for
an edit to `README.md`. Proven in `npx vitest run` by spawning the hook with those inputs.
