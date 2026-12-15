# Tasks: Claude Code workflow pack (VAL-1419, spec 004)

Each task is one commit ending `Task: T-###`; tests are written first (red), then code.

- [ ] T-301 (FR-301, FR-302, FR-303, FR-304, FR-305, FR-306, FR-307) PreToolUse hook — .claude/hooks/require-approved-spec.mjs, test/pack/hook.test.mjs spawning it with real PreToolUse JSON
- [ ] T-302 (FR-308, FR-309) settings.json wiring and pack notes — .claude/settings.json, .claude/README.md, test/pack/settings.test.mjs running the configured command
- [ ] T-303 (FR-310, FR-311) subagents — .claude/agents/spec-compliance.md, .claude/agents/reviewer.md
- [ ] T-304 (FR-312, FR-313) skills — .claude/skills/discover/SKILL.md, .claude/skills/trace-check/SKILL.md
- [ ] T-305 (FR-314) GitHub MCP config — .mcp.json with the token from the environment, secret scan over the pack
- [ ] T-306 (FR-308) pack README Known limits — the hook does not see writes made through the Bash tool; .claude/README.md, test/pack/settings.test.mjs
- [ ] T-307 (FR-315, FR-316) Bash obvious-write matcher — .claude/hooks/require-approved-spec.mjs, .claude/settings.json, .claude/README.md, test/pack/hook.test.mjs, test/pack/settings.test.mjs
