# Claude Code pack

What `.claude/` adds on top of the Spec Kit `speckit-*` skills (spec 004).

| Piece | File | What it does |
|---|---|---|
| Approval hook | `hooks/require-approved-spec.mjs`, wired in `settings.json` | Blocks Edit/Write/MultiEdit/NotebookEdit under `src/` while the active spec is not approved |
| Test command | `settings.json` `permissions.allow` | `npm test` and `npx vitest run ...` run without a prompt |
| Subagents | `agents/spec-compliance.md`, `agents/reviewer.md` | Read-only checks of a diff against the approved spec, and a code review |
| Skills | `skills/discover/`, `skills/trace-check/` | Point at the discovery engine and the trace check |
| Speckter MCP | `../.mcp.json`, `skills/speckter/` | Registers the `spec` MCP server (`node src/discover/spec-cli.mjs mcp`) so agents developing Speckter get its tools, and a short skill on running a spec as the lead agent |
| GitHub MCP | `../.mcp.json` | The official GitHub MCP server; token from `GITHUB_PERSONAL_ACCESS_TOKEN` |

## The active spec

The hook asks "which spec is active?" and uses the first that resolves:

1. `SPECIFY_FEATURE` in the environment (Spec Kit's own variable): `003-issue-sync` or `specs/003-issue-sync`.
2. `.specify/feature.json` `feature_directory` (Spec Kit writes it when it creates a feature).
3. The git branch, if named `NNN-slug` (optionally behind one `prefix/`, so `feat/003-issue-sync` works): it maps to the one directory `specs/NNN-*`.

If none resolves, edits under `src/` are blocked: set one of the three. A spec is approved when a
human has written a `Status: APPROVED` line, there is no open `[NEEDS CLARIFICATION]` marker
and no open entry in `open-decisions.md` (the same rules as the trace gate).

## Known limits

- Writes made through the Bash tool are covered by an obvious-write matcher:
  redirects (`>`/`>>`), `tee`, `sed -i`, `cp`/`mv` and `dd of=` into the
  protected area — top-level `src/`, plus the paths the active spec declares in
  its frontmatter. The four file-edit tools are guarded directly.
- Obfuscated Bash writes still slip through: a path held in a variable, a
  subshell, `eval`. The matcher is a heuristic and errs toward denying.

It is a guard against drifting into implementation early, and CI's trace gate
is the check that cannot be bypassed from a session.

## GitHub MCP

Export a token before starting Claude Code: `export GITHUB_PERSONAL_ACCESS_TOKEN=...`. The
config reads it from the environment; nothing secret lives in the repository.
