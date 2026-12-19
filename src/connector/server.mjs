// MCP connector for the `spec` verbs (spec 006 FR-640..643).
// Each tool runs the CLI's own main() with the matching argv and captures what
// it prints, so the connector can never drift from the CLI: same text, same
// exit code, same refusals. Everything arriving here is an agent: answer and
// approve take no caller-supplied identity (FR-649). A non-zero exit is a tool error carrying the text.
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import { z } from 'zod';
import { realpathSync, lstatSync } from 'node:fs';
import { loadConfigOrThrow } from '../config/load.mjs';
import { resolve, dirname, sep, join } from 'node:path';
import { main } from '../discover/spec-cli.mjs';

const common = {
  spec: z.string().optional().describe('spec directory (default: the latest spec)'),
};
const noDash = z.string().regex(/^[^-]/, 'must not start with "-"');
const opt = (flag, v) => (v === undefined || v === null || v === '' ? [] : [`--${flag}`, String(v)]);

// name -> [description, extra zod shape, (args) => argv]
export const TOOLS = {
  spec_start: ['Start a spec from an idea and show the first question. The answer mode comes from spec.config.json; it cannot be chosen here.', {
    idea: z.string(), paths: z.string().optional(),
    stakes: z.enum(['internal', 'customer', 'sensitive']).optional().describe('what is at stake: internal, customer or sensitive. Allowed only where answer_mode lets the agent decide (agent or lead); left out, the first question asks it.'),
    reason: z.string().optional().describe('why this stakes level (required when the agent sets it; stored with the answer)'),
  }, (a) => ['start', [...opt('paths', a.paths), ...opt('stakes', a.stakes), ...opt('reason', a.reason)], [a.idea]]],
  spec_next: ['Show the next open question, or what still blocks approval. In answer_mode lead it returns ALL open questions (up to 25) with options and recommended answers: answer them in one call with spec_answer_batch, then call spec_next again until nothing blocks approval.', {}, () => ['next', [], []]],
  spec_answer: ['Record ONE agent answer (A, B, C, recommended or free text) with evidence. In answer_mode lead prefer spec_answer_batch: it answers every open question in one call for far fewer model calls. Always answers as the agent: human-owned questions are refused, except in answer_mode lead, where the lead agent answers every question with a reason. A person can overrule in the CLI or the dashboard.', {
    id: noDash, answer: z.string(), evidence: z.array(z.string()).optional(), reason: z.string().optional().describe('lead/agent mode: why this answer (the rationale stored with it)'),
  }, (a) => ['answer', [...opt('evidence', (a.evidence || []).join(',')), ...opt('reason', a.reason)], [a.id, a.answer]]],
  spec_answer_batch: ['The default way to answer in lead mode: record several answers in one call (at most 25), as the agent, one graph redraw, one next question and one review suggestion for the whole batch. Each goes through the same checks as spec_answer (owner rules by answer_mode, unknown ids, a closed spec); a refused item does not block the rest. The model then writes ONE next question from everything answered, so the interview stays adaptive. The reply lists accepted and refused items with reasons.', {
    answers: z.array(z.object({
      id: noDash, answer: z.string(), reason: z.string().optional().describe('lead/agent mode: why this answer (the rationale stored with it)'), evidence: z.array(z.string()).optional(),
    })).min(1).max(25).describe('the answers, applied in order'),
  }, () => ['answer', [], []]],
  spec_graph: ['Show the current architecture graph: each piece, whether it is assumed or confirmed, why it was picked, one alternative, and the connections. The same graph a person sees on the dashboard.', {}, () => ['graph', [], []]],
  spec_versions: ['List every saved version of this spec: number, time, what triggered it, and what changed in the graph.', {}, () => ['versions', [], []]],
  spec_undo: ['Go back to an earlier version (default: one step back). The undo is saved as a new version, so it can be undone too.', { to: z.number().int().optional() }, (a) => ['undo', opt('to', a.to), []]],
  spec_chat: ['Say something to the spec model in the session chat, as the agent. It replies, redraws the graph if the message clearly calls for a change, and may open a question that goes next. The person sees the same chat on the dashboard.', { message: noDash }, (a) => ['chat', [], [a.message]]],
  spec_latest: ['Read the latest: the spec model\'s last chat reply and the question waiting now.', {}, () => ['latest', [], []]],
  spec_cards: ['Draft one contract card per graph piece (what it does, in and out, who calls it, what it keeps, key choices) into the Build components section, or with show=true print them. Machines stay roles.', { show: z.boolean().optional() }, (a) => ['cards', a.show ? ['--show'] : [], []]],
  spec_bind: ['Record which real machine or service fills a graph role in this setup (e.g. render-host -> "basement-backend-server"). Kept apart from the design so the spec works anywhere.', { piece: noDash, where: z.string() }, (a) => ['bind', [], [a.piece, a.where]]],
  spec_report: ['Write the report from what the spec recorded (no model): report/architecture.svg (the graph), report/stack.md (each box, its choices, where it runs) and report/build-prompt.md (the full brief for a builder). Done writes it too.', {}, () => ['report', [], []]],
  spec_reviews: ['Show the reviews the spec model suggests for this project (with reasons), the menu of all review kinds, and which have run.', {}, () => ['reviews', [], []]],
  spec_review: ['Run ONE review over the architecture graph: security, cost, lock-in, outage or think-bigger. One pass, never a loop; gaps become questions in the session.', { kind: z.enum(['security', 'cost', 'lock-in', 'lockin', 'outage', 'think-bigger', 'bigger']) }, (a) => ['review', [], [a.kind]]],
  spec_done: ['Press Done: approve the spec and draft the build plan. Refused with the list of what is still open; the agent may press it only in answer_mode agent.', {}, () => ['done', [], []]],
  spec_close: ['Close a finished spec: it must be approved and its tickets must exist. Records the agent as who closed it and locks every answer. Refused unless answer_mode is agent; a named person closes in the CLI or the dashboard.', {}, () => ['close', [], []]],
  spec_reopen: ['Reopen a closed spec as a new version (<name>-v2) that copies its state, unlocked. The closed spec is not touched. Refused unless answer_mode is agent.', {}, () => ['reopen', [], []]],
  spec_archive: ['Hide a spec from the Live and Closed lists (recorded as the agent). Nothing is deleted; a person brings it back with spec unarchive.', {}, () => ['archive', [], []]],
  spec_status: ['Show answers done, size tier and every approval blocker.', {}, () => ['status', [], []]],
  spec_approve: ['Approve the spec. In answer_mode agent, as the agent. In answer_mode lead, pass `as` (your agent name): it works only when that agent is on the approvers list of the config, and the approval records the agent and the human it acts for. Refused otherwise, and whenever something still blocks; a named human approves in the CLI or the dashboard.', { as: noDash.optional().describe('lead mode: the agent name on the approvers list'), for: noDash.optional().describe('lead mode: the human, when the agent is listed for more than one') }, (a) => ['approve', [...opt('as', a.as), ...opt('for', a.for)], []]],
  spec_plan: ['Build the plan from an approved spec. Refuses on an unapproved spec.', {}, () => ['plan', [], []]],
  spec_stakes: ['Show the stakes level (no level), or set it: internal, customer or sensitive. A change withdraws approval and re-runs the review rounds. Refused unless answer_mode is agent or lead.', {
    level: z.enum(['internal', 'customer', 'sensitive']).optional(),
    reason: z.string().optional().describe('why this level (required when setting it; stored with the answer)'),
  }, (a) => ['stakes', opt('reason', a.reason), a.level ? [a.level] : []]],
  spec_kinds: ['Give every graph box that has no kind its kind (one model call; only kind and short are set, no box or link changes). Each new kind opens its checklist. Recorded as the agent with the reason; refused on a closed spec or unless answer_mode is agent or lead.', {
    reason: z.string().optional().describe('why the agent adds kinds (required; stored with the change)'),
  }, (a) => ['kinds', opt('reason', a.reason), []]],
  spec_cuts: ['The proportionality pass: list the cuts offered (no arguments), run the pass (run=true), or accept or reject one (id + decision). An open cut blocks approval.', {
    id: noDash.optional(), decision: z.enum(['accept', 'reject']).optional(), run: z.boolean().optional(),
  }, (a) => ['cuts', [], a.id ? [a.id, a.decision ?? ''] : a.run ? ['run'] : []]],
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

// A root or spec path must resolve (through symlinks) inside the server's working directory.
export function confine(cwd, p) {
  const base = realpathSync(cwd);
  const full = resolve(cwd, p);
  if (String(p).split(/[\\/]/).includes('..')) throw new Error(`path "${p}" is outside the server working directory`);
  // lstat, not existsSync: existsSync follows links, so a dangling symlink looked missing and the
  // walk went on past it to a parent inside the directory.
  let probe = full;
  for (;;) {
    try { lstatSync(probe); break; } catch (e) {
      if (e.code !== 'ENOENT' && e.code !== 'ENOTDIR') throw e;
      const up = dirname(probe);
      if (up === probe) break;
      probe = up;
    }
  }
  let real;
  try { real = realpathSync(probe); } catch { throw new Error(`path "${p}" is outside the server working directory or a dangling link: it does not resolve`); }
  if (real !== base && !real.startsWith(base + sep)) throw new Error(`path "${p}" is outside the server working directory`);
  return full;
}

export function createServer({ cwd = process.cwd(), env = process.env, notifyTransports = {}, notifier = null, name = 'spec', version = '0.1.0', model = null } = {}) {
  const server = new McpServer({ name, version });
  // The mode an agent works under is the SERVER's, read once, here, from the working directory's
  // config. The agent cannot point at another config (no root input) or edit this one mid-run.
  let serverAnswerMode = 'human';
  // Spec 009 FR-902: a wrong settings file stops the connector at start (ConfigError, exit 2), with every problem named.
  serverAnswerMode = loadConfigOrThrow(cwd, { env }).answer_mode || 'human';
  // stdout is the protocol stream: a notify plug-in must never write there.
  const transports = { stdout: process.stderr, ...notifyTransports };
  for (const [tool, [description, shape, toArgv]] of Object.entries(TOOLS)) {
    server.registerTool(tool, { description, inputSchema: { ...common, ...shape } }, async (a) => {
      const lines = [];
      let paths;
      try {
        paths = [...opt('spec', a.spec && confine(cwd, a.spec))];
      } catch (e) {
        return { content: [{ type: 'text', text: e.message }], structuredContent: { exit: 2, text: e.message }, isError: true };
      }
      const [verb, flags, values] = toArgv(a);
      // Identity travels outside argv (forcedBy); user values sit after `--`.
      const exit = await main([...paths, verb, ...flags, '--', ...values], {
        ...(tool === 'spec_answer_batch' ? { batchItems: a.answers } : {}),
        cwd, env, notifyTransports: transports, notifier, model, forcedBy: 'agent', serverAnswerMode, out: (s) => lines.push(String(s)), err: (s) => lines.push(String(s)),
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
