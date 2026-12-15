// MCP connector for the `spec` verbs (spec 006 FR-640..643).
// Each tool runs the CLI's own main() with the matching argv and captures what
// it prints, so the connector can never drift from the CLI: same text, same
// exit code, same refusals. Everything arriving here is an agent: answer and
// approve take no caller-supplied identity (FR-649). A non-zero exit is a tool error carrying the text.
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import { z } from 'zod';
import { main } from '../discover/spec-cli.mjs';

const common = {
  root: z.string().optional().describe('project root (default: the server working directory)'),
  spec: z.string().optional().describe('spec directory (default: the latest spec)'),
};
const noDash = z.string().regex(/^[^-]/, 'must not start with "-"');
const opt = (flag, v) => (v === undefined || v === null || v === '' ? [] : [`--${flag}`, String(v)]);

// name -> [description, extra zod shape, (args) => argv]
const TOOLS = {
  spec_start: ['Start a spec from an idea and show the first question.', {
    idea: z.string(), mode: z.enum(['human', 'evidence', 'agent']).optional(), pack: z.string().optional(), paths: z.string().optional(),
  }, (a) => ['start', [...opt('mode', a.mode), ...opt('pack', a.pack), ...opt('paths', a.paths)], [a.idea]]],
  spec_next: ['Show the next open question, or what still blocks approval.', {}, () => ['next', [], []]],
  spec_answer: ['Record an agent answer (A, B, C, recommended or free text) with evidence. Always answers as the agent: human-owned questions are refused. A person answers those in the CLI or the dashboard.', {
    id: noDash, answer: z.string(), evidence: z.array(z.string()).optional(),
  }, (a) => ['answer', opt('evidence', (a.evidence || []).join(',')), [a.id, a.answer]]],
  spec_status: ['Show answers done, size tier and every approval blocker.', {}, () => ['status', [], []]],
  spec_approve: ['Approve the spec as the agent. Refused unless answer_mode is agent and nothing blocks; a named human approves in the CLI or the dashboard.', {}, () => ['approve', [], []]],
  spec_plan: ['Build the plan from an approved spec. Refuses on an unapproved spec.', {}, () => ['plan', [], []]],
  spec_tier: ['Set the spec size tier.', { tier: noDash, reason: z.string().optional() }, (a) => ['tier', opt('reason', a.reason), [a.tier]]],
  spec_ambition: ['Ambition pass: run, add <text>, or decide <n> accepted|rejected <reason>.', {
    sub: z.enum(['run', 'add', 'decide']), text: z.string().optional(), n: z.number().int().optional(), decision: z.enum(['accepted', 'rejected']).optional(), reason: z.string().optional(),
  }, (a) => ['ambition', [], subArgs(a)]],
  spec_compare: ['Compare-to-best pass: run, or decide <n> accepted|rejected <reason>.', {
    sub: z.enum(['run', 'decide']), n: z.number().int().optional(), decision: z.enum(['accepted', 'rejected']).optional(), reason: z.string().optional(),
  }, (a) => ['compare', [], subArgs(a)]],
  spec_allow_thin: ['Allow a thin-spec word with a written reason and a follow-up ticket.', {
    term: noDash, reason: z.string(), ticket: z.string(), answer: z.string().optional(),
  }, (a) => ['allow-thin', [...opt('reason', a.reason), ...opt('ticket', a.ticket), ...opt('answer', a.answer)], [a.term]]],
};
function subArgs(a) {
  if (a.sub === 'add') return ['add', a.text ?? ''];
  if (a.sub === 'decide') return ['decide', String(a.n), a.decision, a.reason ?? ''];
  return ['run'];
}

export function createServer({ cwd = process.cwd(), env = process.env, notifyTransports = {}, notifier = null, name = 'spec', version = '0.1.0' } = {}) {
  const server = new McpServer({ name, version });
  for (const [tool, [description, shape, toArgv]] of Object.entries(TOOLS)) {
    server.registerTool(tool, { description, inputSchema: { ...common, ...shape } }, async (a) => {
      const lines = [];
      const [verb, flags, values] = toArgv(a);
      // Identity travels outside argv (forcedBy); user values sit after `--`.
      const exit = await main([...opt('root', a.root), ...opt('spec', a.spec), verb, ...flags, '--', ...values], {
        cwd, env, notifyTransports, notifier, forcedBy: 'agent', out: (s) => lines.push(String(s)), err: (s) => lines.push(String(s)),
      });
      const text = lines.join('\n');
      return { content: [{ type: 'text', text }], structuredContent: { exit, text }, isError: exit !== 0 };
    });
  }
  return server;
}

export async function startStdio(opts = {}) {
  const server = createServer(opts);
  await server.connect(new StdioServerTransport());
  return server;
}
