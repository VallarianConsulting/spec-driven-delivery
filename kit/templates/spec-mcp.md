# Connecting an agent to `spec`

The `spec` MCP server exposes the same verbs as the CLI as tools: `spec_start`, `spec_next`, `spec_answer`, `spec_status`, `spec_approve`, `spec_plan`, `spec_tier`, `spec_ambition`, `spec_compare`, `spec_allow_thin`. Refusals come back as tool errors with the same text the CLI prints.

A person answers human questions in the CLI or the dashboard, never through the agent connector: `spec_answer` always answers as the agent (evidence required) and `spec_approve` always approves as the agent, which is refused unless `answer_mode` is `agent`.

The server runs over stdio: `node scripts/spec.mjs mcp`.

## Claude Code

The kit wrote `.mcp.json` in the repo root. Or add it yourself:

    claude mcp add spec -- node scripts/spec.mjs mcp

## Cursor

The kit wrote `.cursor/mcp.json`:

    { "mcpServers": { "spec": { "command": "node", "args": ["scripts/spec.mjs", "mcp"] } } }

## Any other MCP client

Register a stdio server with command `node` and arguments `scripts/spec.mjs mcp`, working directory at the repo root.
