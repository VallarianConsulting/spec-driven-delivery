#!/usr/bin/env node
// `spec` — the discovery v2 CLI (spec 006 FR-614). Thin over v2.mjs/store.mjs:
// all behaviour lives in the engine; this parses verbs, reads/writes the plain
// files under specs/NNN-slug/, and prints.
//
//   spec start "<idea>" [--mode human|evidence|agent] [--pack file] [--paths p]
//   spec next                       auto-answers agent-routed questions, shows the next one
//   spec answer <id> <A|B|C|text>   [--by agent --evidence a,b]
//   spec answer --batch <file.json>  several answers in one call (at most 25), then one next question
//   spec status | spec approve --by "<name>" | spec approve --as <agent> [--for <human>] (lead mode, approvers list) | spec tier <tier> [--reason r]
//   spec ambition run|add <text>|decide <n> <accepted|rejected> <why>
//   spec compare  run|decide <n> <accepted|rejected> <why>
//   spec allow-thin <term> [--answer <id>] --reason r --ticket T-###   (no --answer: one note covers every current occurrence)
//   spec dashboard [--as <name>] [--no-open]   the live local dashboard (stage 3); answers as a human named by --as or config human_name
//   spec plan [--redraft]           approved spec -> plan.md, plan.json, stack.json, diagram.mmd, then the stack challenge
//   spec stack run | status | resolve --by <name> --reason <text>
//
// Exit codes: 0 ok (a final plan); 1 refused (approval, bad answer, malformed
// plan); 2 usage; 3 later-stage verb; 4 a model step was skipped (no model
// configured); 5 plan or stack handed to a human (blocker, open question, cap).
import { draftArch, graphText } from '../dashboard/arch.mjs';
import { recordVersion, undo as undoTo, versionsText } from './versions.mjs';
import { chatTurn, latestText } from './chat.mjs';
import { aiNextQuestion, applyCoverage } from './ai-question.mjs';
import { applyBatch, parseBatch, checkBatchSize, MAX_BATCH } from './batch.mjs';
import { suggestReviews, runReview, reviewsText, reviewKind, rerunReviews } from './reviews.mjs';
import { STAKES, STAKES_LABEL, stakesOf } from './stakes.mjs';
import { classifyKinds } from './kinds.mjs';
import { decideCut, openCuts } from './plain.mjs';
import { prepareForApproval } from './prepare.mjs';
import { readFileSync, existsSync, realpathSync } from 'node:fs';
import { join, resolve, basename } from 'node:path';
import { pathToFileURL } from 'node:url';
import { spawn } from 'node:child_process';
import {
  nextItem, openQuestions, ensureOptions, checkEvidenceRoots, OPTION_IDS, applyAnswer, autoAnswer, approve, approvalBlockers, setTier, estimateFloor, effectiveTier,
  RefusalError, DEFAULT_BUDGET, budgetOf, runAmbition, addAmbition, runCompare, decideItem, allowThin, v2Questions, mergeBranches,
} from './v2.mjs';
import { renderQuestion } from './answer-format.mjs';
import { resolveModel, keySource, NO_MODEL_MESSAGE } from './model.mjs';
import { draftPlan, PlanRefusal } from './plan.mjs';
import { runStack, stackStatus, planIsFinal, resolveStackBlocker, DEFAULT_MAX_STACK_ROUNDS } from './stack.mjs';
import { writePlanFiles } from './plan-store.mjs';
import { makeNotifier, emit } from './events.mjs';
import { agentRefusal, logRefusal } from './identity.mjs';
import { agentGate, approverOf } from './agent-approval.mjs';
import { beginSpec, latestSpecDir, loadState, saveState as saveStateFile } from './store.mjs';
import { assertOpen } from './lock.mjs';
import { loadConfig } from '../config/load.mjs';
import { configCheckText } from '../config/check.mjs';
import { writeGenerated } from '../config/generate.mjs';
import { ConnectionStore } from '../connectors/store.mjs';
import { readModelKey, modelKeyStatus } from '../connectors/model-key.mjs';
import { connectionStatuses, statusText } from '../connectors/status.mjs';
import { connectLinear } from '../connectors/linear-oauth.mjs';
import { connectionClient, revokeLinear } from '../connectors/linear.mjs';
import { cwdRepoRoot } from './evidence-default.mjs';
import { linkTickets } from '../connectors/link.mjs';
import { pickLinearTarget } from '../connectors/pick.mjs';
import { connectGitHub } from '../connectors/github-device.mjs';
import { githubClientFor, makeRemoteVerifier, revokeGitHub } from '../connectors/github.mjs';
import { closeSpec, reopenSpec, archiveSpec, unarchiveSpec } from './lifecycle.mjs';

// Every save also settles the plan's status and rewrites its files, so plan.md and plan.json never read
// FINAL while the plan is not final (an answer withdrew the approval, say).
function saveState(dir, state) {
  const next = state.plan ? { ...state, plan: { ...state.plan, status: planIsFinal(state) ? 'final' : 'draft' } } : state;
  saveStateFile(dir, next);
  writePlanFiles(dir, next);
  return next;
}

const sessionOptsOf = (co = {}) => Object.fromEntries(['now', 'sleep', 'retries', 'backoffMs', 'lockWaitMs'].filter((k) => co[k] !== undefined).map((k) => [k, co[k]]));

export const USAGE = 'usage: spec doctor|uninstall [--yes] [--dry-run] [--discard-edits] [--connections]|start|next|answer [--batch file.json]|status|chat|latest|graph|reviews|review <kind>|cards [--show]|bind <piece> <where>|report|tickets [--push|--link [--repo owner/name]] [--epic <id or key>|--epic-parent <id>|--project <id>|--epic-project <id>] [--use-api-key]|done|close|reopen|archive|unarchive|versions|undo [--to N]|stakes [level]|kinds|cuts [id accept|reject]|tier|ambition|compare|allow-thin|approve|plan [--redraft]|stack run|status|resolve|dashboard|mcp|config check|config doc|connect status|linear|github|revoke|reset|auth allow|remove|list|sessions|revoke|link|reset|status';

// `no-open` was never in either list: it was silently dropped into the positionals,
// which is why the dashboard checks `argv.includes('--no-open')` as well as
// `pos.includes(...)`. Making unknown flags an error surfaced it. Listed here now,
// so the flag is parsed rather than smuggled.
export const BOOL_FLAGS = ['push', 'show', 'redraft', 'no-open', 'use-api-key', 'link', 'yes', 'dry-run', 'discard-edits', 'connections', 'rotate-token'];
export const VALUE_FLAGS = ['batch', 'stakes', 'to', 'mode', 'pack', 'paths', 'root', 'spec', 'by', 'evidence', 'reason', 'ticket', 'answer', 'as', 'for', 'epic-parent', 'epic-project', 'epic', 'project', 'repo'];

function parse(argv) {
  const pos = [];
  const flags = {};
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--') { pos.push(...argv.slice(i + 1)); break; } // everything after is a value, never a flag
    if (a.startsWith('--') && BOOL_FLAGS.includes(a.slice(2))) flags[a.slice(2)] = true;
    else if (a.startsWith('--') && VALUE_FLAGS.includes(a.slice(2))) flags[a.slice(2)] = argv[++i];
    else if (a.startsWith('--') && a.length > 2) {
      // VAL-1464: an unknown --flag is an ERROR, not a silent drop into the
      // positionals. `spec tickets --push --epic-parentx 5` used to be ignored
      // entirely and the push ran anyway, attaching to nothing and reporting
      // success — the same class of bug as the epic one.
      throw new Error(`unknown flag "${a}"; the flags this tool knows are: ${[...BOOL_FLAGS, ...VALUE_FLAGS].map((f) => `--${f}`).join(', ')}`);
    }
    else pos.push(a);
  }
  return { pos, flags };
}

export async function main(argv, opts = {}) {
  const { checkExec = undefined, nodeVersion = undefined, cwd = process.cwd(), env = process.env, out = (s) => console.log(s), err = (s) => console.error(s), model: injected = null, notifyTransports = {}, notifier = null, startMcp = null, forcedBy = null, batchItems = null, serverAnswerMode, notifyWaitMs = 3000, onServer = null, exit = (c) => process.exit(c) } = opts;
  // A bad flag is answered, not thrown: an uncaught parse error surfaces as a
  // rejected promise, which is a crash rather than a message an operator can read.
  let pos;
  let flags;
  try {
    ({ pos, flags } = parse(argv));
  } catch (e) {
    err(`${e.message}`);
    err(USAGE);
    return 2;
  }
  if (forcedBy) flags.by = forcedBy; // identity set by the caller, outside argv, beats any --by in it
  const [verb, ...rest] = pos;
  const root = resolve(cwd, flags.root || '.');
  const dirOf = () => {
    const d = flags.spec ? resolve(cwd, flags.spec) : latestSpecDir(root);
    if (!d) throw Object.assign(new Error('no spec found: run `spec start "<idea>"` first'), { exit: 2 });
    // A connector serves one answer mode, fixed at its start: a spec recorded under another mode is not its to touch.
    if (serverAnswerMode !== undefined && existsSync(join(d, 'state.json'))) {
      const recorded = loadState(d).answerMode;
      if (recorded !== serverAnswerMode) throw Object.assign(new Error(`refused: this spec was recorded with answer_mode=${recorded} but this server is configured answer_mode=${serverAnswerMode}`), { exit: 1 });
    }
    return d;
  };
  const actor = forcedBy ? 'agent' : (flags.by === 'agent' ? 'agent' : 'human');
  // Spec 009 FR-902/FR-903: the whole file is read and checked once, by the one loader. A wrong file stops every verb
  // below with exit 2 and ONE message listing every problem; `spec config` and `spec connect` are the way in when it
  // is wrong (FR-913, FR-960), so they read what they can and never refuse.
  const loaded = loadConfig(root, { env });
  const config = () => loaded.config;
  // Spec 009 FR-953: evidence citations of the form owner/name@ref:path[:line] are checked against GitHub, read only, through the stored connection.
  const remoteVerifier = makeRemoteVerifier({ clientFor: async () => githubClientFor(new ConnectionStore({ root, env }), config(), { fetch: (opts.connect || {}).fetch, endpoints: (opts.connect || {}).githubEndpoints, sessionOpts: sessionOptsOf(opts.connect || {}) }) });
  // FR-692: a root outside the repo is a config error. T-2090 (FR-2050): in lead mode with nothing configured, the agent sees the cwd's git repo.
  const evidenceRoots = (mode = configMode()) => {
    const c = config().evidence_roots;
    if ((c === undefined || c === null) && mode === 'lead') { const repo = cwdRepoRoot(cwd); return repo ? checkEvidenceRoots(root, [repo], { strict: false }) : []; }
    return checkEvidenceRoots(root, c);
  };
  const notifyAbout = (event, payload) => emit(makeNotifier({ root, transports: notifyTransports, notifier }), event, payload, notifyWaitMs);
  const refuse = (dir, st, verb, reason) => {
    saveState(dir, logRefusal(st, verb, actor, reason)); // the refusal is logged
    err(`Refused: ${reason}`);
    return 1;
  };
  // Spec 014: the key saved from the dashboard, read when no environment key is set (an environment key wins)
  const storedModelKey = () => { try { return readModelKey(new ConnectionStore({ root, env, uid: (opts.connect || {}).uid })); } catch { return null; } };
  const model = () => (injected ? { model: injected, note: null } : resolveModel({ env, config: config(), readFile: (p) => readFileSync(resolve(cwd, p), 'utf8'), stored: storedModelKey() }));
  const maxRounds = () => config().max_stack_rounds ?? DEFAULT_MAX_STACK_ROUNDS;
  // FR-713/714: the spec model (re)draws the graph; a model problem never blocks the spec.
  const redraw = async (dir, qid) => {
    const { model: m } = model();
    if (!m) return;
    try {
      const d = await draftArch({ state: loadState(dir), dir, model: m, budget: budget(), qid });
      saveState(dir, d.state);
      if (d.note) err(`!! ${d.note}`);
    } catch (e) { err(`!! diagram not drawn: ${e.message}`); }
  };
  // FR-723: the spec model writes the next question from the graph and the written spec; never blocks.
  const askNext = async (dir) => {
    const { model: m } = model();
    if (!m) return;
    try {
      const r = await aiNextQuestion(loadState(dir), { model: m, budget: budget(), dir });
      saveState(dir, r.state);
      if (r.note) err(`!! ${r.note}`);
    } catch (e) { err(`!! no AI question: ${e.message}`); }
  };
  // FR-2080: the next question and the review suggestions both read the redrawn graph and nothing the other writes, so they run together
  // (the shared gate allows two calls at once) and their two states are put back into one. Same calls, same messages, in the same order.
  const askAndSuggest = async (dir) => {
    const { model: m } = model();
    if (!m) return;
    const base = loadState(dir);
    const run = async (step, say) => { try { return { r: await step(), say: null }; } catch (e) { return { r: null, say: `!! ${say}: ${e.message}` }; } };
    const [a, s] = await Promise.all([
      run(() => aiNextQuestion(base, { model: m, budget: budget(), dir }), 'no AI question'),
      run(() => suggestReviews(base, { model: m, budget: budget(), dir, force: false }), 'no review suggestions'),
    ]);
    const next = mergeBranches(base, a.r ? a.r.state : base, s.r ? s.r.state : base, ['reviews']);
    saveState(dir, next);
    for (const x of [a, s]) { if (x.say) err(x.say); else if (x.r && x.r.note) err(`!! ${x.r.note}`); }
  };
  // Spec 007 B3: review rounds queued by a stakes change run again.
  const rerun = async (dir) => {
    const { model: m } = model();
    if (!m || !(loadState(dir).reviews?.rerun || []).length) return;
    try {
      const r = await rerunReviews(loadState(dir), { model: m, budget: budget(), dir });
      saveState(dir, r.state);
      for (const s of r.summaries) out(`Re-run: ${s}`);
      if (r.note) err(`!! ${r.note}`);
    } catch (e) { err(`!! the review rounds were not re-run: ${e.message}`); }
  };
  // FR-726: when the graph changed, the spec model suggests the reviews this project needs; never blocks.
  const suggest = async (dir, force = false) => {
    const { model: m } = model();
    if (!m) return;
    try {
      const r = await suggestReviews(loadState(dir), { model: m, budget: budget(), dir, force });
      saveState(dir, r.state);
      if (r.note) err(`!! ${r.note}`);
    } catch (e) { err(`!! no review suggestions: ${e.message}`); }
  };
  // T-2070 (FR-2030): answers are recorded at once; the model work they owe is written down in state.pendingWork and done by the next `spec next`.
  const OWED = 'Recorded. The graph, the review suggestions and the next question refresh at the next `spec next`.';
  const owe = (st, qids) => ({ ...st, pendingWork: { qids: [...new Set([...((st.pendingWork || {}).qids || []), ...qids])] } });
  const settle = async (dir) => {
    const pw = loadState(dir).pendingWork;
    if (!pw || !pw.qids || !pw.qids.length) return;
    const { model: m } = model(); // a model that was meant but cannot be built throws here: loud
    if (!m) return; // no model at all: the work stays owed for a run that has one
    await redraw(dir, pw.qids[pw.qids.length - 1]); // once
    await askAndSuggest(dir); // once each, together: both need only the redrawn graph (FR-2080)
    await rerun(dir);
    const { pendingWork, ...rest } = loadState(dir);
    saveState(dir, rest);
    recordVersion(dir, { by: 'agent', trigger: `refresh after ${pw.qids.length} answer${pw.qids.length === 1 ? '' : 's'}` });
  };
  const configMode = () => (serverAnswerMode !== undefined ? serverAnswerMode : config().answer_mode || null);
  const budget = () => budgetOf(config());

  // Challenge the stack, save everything, write the plan files, report.
  const runStackVerb = async (dir, state, m) => {
    const c = config();
    const r = await runStack(state, m, { maxRounds: maxRounds(), budget: budget(), concurrency: c.stack_concurrency ?? undefined, onProgress: (s) => saveState(dir, s) });
    saveState(dir, r.state);
    if (r.skipped) { err(`!! stack challenge ${r.skipped}: the plan stays a draft`); return 4; }
    writePlanFiles(dir, r.state);
    const st = r.state;
    out(`Plan written to ${dir}: plan.md, plan.json, stack.json, diagram.mmd (total $${st.plan.totalMonthlyUsd.toFixed(2)} per month).`);
    out(stackStatus(st));
    const open = st.pendingFollowUps.filter((f) => /^stack-/.test(f.id) && !(f.id in st.answers));
    if (open.length) out(`New spec questions from the challenge (answer them, \`spec approve\`, then \`spec stack run\`):\n${open.map((f) => `  - ${f.id}: ${f.prompt}`).join('\n')}`);
    if (st.stack.blocker) err(`!! blocker (${st.stack.blocker.kind}): ${st.stack.blocker.message}\n   resolve with: spec stack resolve --by <name> --reason <text>`);
    return planIsFinal(st) ? 0 : 5;
  };

  // Spec 008 FR-781: a closed spec is locked. Every verb that changes it, or runs a step that would, is refused with one message.
  const changing = () => {
    const sub = rest[0];
    switch (verb) {
      case 'answer': return 'take an answer';
      case 'chat': return 'take a chat message';
      case 'tier': return 'change its size tier';
      case 'allow-thin': return 'allow a thin word';
      case 'approve': case 'done': return 'be approved again';
      case 'plan': return 'be planned again';
      case 'undo': return 'be undone';
      case 'next': return 'ask the next question';
      case 'cards': return flags.show ? null : 'draft cards';
      case 'bind': return 'bind a piece';
      case 'review': return 'run a review';
      case 'stakes': return sub ? 'change its stakes' : null;
      case 'kinds': return 'add shapes to its graph';
      case 'cuts': return sub ? 'decide a cut' : null;
      case 'ambition': case 'compare': return sub ? 'run that step' : null;
      case 'stack': return sub === 'run' || sub === 'resolve' ? 'run the stack challenge' : null;
      default: return null;
    }
  };
  const nameForAct = () => (actor === 'agent' ? null : (flags.as || (flags.by && !['human', 'agent'].includes(flags.by) ? flags.by : null) || config().human_name || null));
  if (!loaded.ok && verb !== 'config' && verb !== 'connect' && verb !== 'doctor' && verb !== 'uninstall' && verb !== 'auth') { err(`${loaded.error}\nTo work without this file for now, run with SPEC_SAFE_MODE=1: the built-in defaults, with a person answering.`); return 2; }
  // Spec 009 FR-960, FR-962: safe mode ignores spec.config.json for every command and logs each start in connections.log.
  const safe = !!loaded.safeMode;
  if (safe && verb !== undefined) new ConnectionStore({ root, env, uid: (opts.connect || {}).uid }).appendLog('safe-mode start', `spec ${verb}`);
  try {
    const what = verb ? changing() : null;
    if (what) {
      const st = loadState(dirOf());
      if (st.closed) { assertOpen(st, what); }
    }
    switch (verb) {
      case 'connect': {
        // Spec 009 FR-924, FR-961: the connection commands are the operator's, at a terminal. An agent that reaches this
        // verb through the MCP connector (forcedBy) is refused before anything is read or changed.
        if (forcedBy) { err('spec connect: connections are managed by a person at a terminal, not through the connector'); return 1; }
        const sub = rest[0];
        const store = new ConnectionStore({ root, env, uid: (opts.connect || {}).uid });
        if (sub === 'status') { out(statusText(connectionStatuses(store))); return 0; }
        if (sub === 'linear') {
          // Spec 009 FR-930, FR-931: connect through the shared Linear app. `opts.connect` is how the tests stand in for the browser and Linear.
          const co = opts.connect || {};
          const opener = process.platform === 'darwin' ? 'open' : process.platform === 'win32' ? 'cmd' : 'xdg-open';
          const openUrl = co.openUrl || ((u) => { try { spawn(opener, process.platform === 'win32' ? ['/c', 'start', '', u] : [u], { detached: true, stdio: 'ignore' }).on('error', () => {}).unref(); } catch { /* the address is printed */ } });
          try {
            const r = await connectLinear({ store, config: config(), env, fetch: co.fetch, endpoints: co.endpoints, port: co.port, ttlMs: co.ttlMs, openUrl, say: out });
            out(`Connected to Linear workspace "${r.workspace.name}" as ${r.user.name}. Granted: ${r.scopes.join(', ')}.`);
          } catch (e) { err(`spec connect linear: ${e.message}`); return e.exit || 1; }
          if (!(co.ask || process.stdin.isTTY)) { out('Run `spec connect pick` in a terminal to choose the team, project and epic.'); return 0; }
        }
        if (sub === 'github') {
          // Spec 009 FR-950: the device flow. No callback address, no secret: the person types a code at github.com.
          const co = opts.connect || {};
          const opener = process.platform === 'darwin' ? 'open' : process.platform === 'win32' ? 'cmd' : 'xdg-open';
          const openUrl = co.openUrl || ((u) => { try { spawn(opener, process.platform === 'win32' ? ['/c', 'start', '', u] : [u], { detached: true, stdio: 'ignore' }).on('error', () => {}).unref(); } catch { /* the address is printed */ } });
          try {
            const r = await connectGitHub({ store, config: config(), fetch: co.fetch, endpoints: co.githubEndpoints, say: out, openUrl, sleep: co.sleep });
            out(`Connected to GitHub as ${r.user.name} (${r.workspace.name}). Granted: ${r.permissions.join(', ') || 'nothing yet'}.`);
            if (!r.installations.length) out('The App is not installed on any of your repos yet: an organization owner (or you, for your own repos) installs it from github.com, and then the tool can read them.');
            return 0;
          } catch (e) { err(`spec connect github: ${e.message}`); return e.exit || 1; }
        }
        if (sub === 'linear' || sub === 'pick') {
          // FR-933: the pickers, then one validated edit of spec.config.json.
          const co = opts.connect || {};
          let rl = null;
          const ask = co.ask || (async (q) => { const { createInterface } = await import('node:readline/promises'); rl = rl || createInterface({ input: process.stdin, output: process.stdout }); return rl.question(q); });
          try {
            await pickLinearTarget({ client: connectionClient(store, { fetch: co.fetch, endpoints: co.endpoints, ...sessionOptsOf(co) }), ask, out, root, env });
            return 0;
          } catch (e) { err(`spec connect ${sub}: ${e.message}`); return e.exit || 1; } finally { rl && rl.close(); }
        }
        if (sub === 'revoke') {
          // Spec 009 FR-940: tell the service to revoke, then delete the stored copy even if it could not be told.
          const co = opts.connect || {};
          if (rest[1] === 'linear') {
            try { store.assertOwned(); const r = await revokeLinear(store, { fetch: co.fetch, endpoints: co.endpoints }); store.appendLog('revoke', 'linear'); out(r.message); return 0; } catch (e) { err(`spec connect revoke: ${e.message}`); return e.exit || 1; }
          }
          if (rest[1] === 'github') { try { store.assertOwned(); } catch (e) { err(`spec connect revoke: ${e.message}`); return 2; } const r = revokeGitHub(store); store.appendLog('revoke', 'github'); out(r.message); return 0; }
          err('usage: spec connect revoke <linear|github>'); return 2;
        }
        if (sub === 'reset') {
          // Spec 009 FR-960: deletes the stored connection and its key. Local only: no network, no valid spec.config.json needed.
          const what = rest[1];
          if (!['all', 'linear', 'github', 'model'].includes(what)) { err('usage: spec connect reset <linear|github|model|all>'); return 2; }
          try { store.assertOwned(); } catch (e) { err(`spec connect reset: ${e.message}`); return 2; }
          if (what === 'all') store.removeAll(); else store.remove(what);
          store.appendLog('reset', what);
          out(what === 'all' ? 'Deleted every stored connection and the connection key on this machine.' : what === 'model' ? 'Deleted the saved model key on this machine.' : `Deleted the stored ${what} connection on this machine.`);
          return 0;
        }
        err('usage: spec connect status | linear | github | revoke <linear|github> | reset <linear|github|model|all>');
        return 2;
      }

      case 'doctor': {
        // It reads the saved-key record and the environment's names: not for the MCP connector, as spec connect is not.
        if (forcedBy) { err('spec doctor: it is run by a person at a terminal, not through the connector'); return 1; }
        // Spec 012 FR-1212: the install's checks again, plus the record of what it wrote. Read only, offline, and it runs on a broken settings file because that is one of the things it checks.
        const { runDoctor, formatCheck } = await import('../../kit/checks.mjs');
        const { kitFiles } = await import('../../kit/install.mjs');
        const results = await runDoctor({ cwd: root, dests: kitFiles(), exec: checkExec, nodeVersion });
        for (const r of results) out(formatCheck(r));
        const bad = results.filter((r) => !r.ok).length;
        out(bad ? `${bad} problem${bad === 1 ? '' : 's'} found. Doctor changed nothing.` : 'Everything checked is in order. Doctor changed nothing.');
        // Spec 014 FR-1305: which key a model step uses, never the key.
        const ks = keySource({ env, config: config(), stored: storedModelKey() });
        const stat = (() => { try { return modelKeyStatus(new ConnectionStore({ root, env })); } catch { return { saved: false }; } })();
        out(ks.source === 'env' ? `model key: ${ks.name} from the environment${stat.saved ? ' (it wins over the saved key)' : ''}` : ks.source === 'saved' ? `model key: the saved ${stat.label || ks.provider} key${ks.last4 ? ` (ends …${ks.last4})` : ''}` : stat.unreadable ? 'model key: the saved key cannot be read (spec connect reset all clears it); a model step is skipped' : 'model key: none (a model step is skipped; save one in the dashboard, or see docs/GUIDE.md, section 4)');
        if (ks.source !== 'none') out(`model: ${ks.model || 'not named (set model.name)'}; extra_body from spec.config.json: ${ks.extraBody}`);
        out('To use your own model key (OpenRouter or Anthropic): docs/GUIDE.md, section 4.');
        return bad ? 2 : 0;
      }

      case 'auth': {
        // Spec 013 FR-1265..FR-1270: the operator's controls over who may sign in. Offline, and it runs on a broken settings file (the gate above lets it through).
        const { runAuth } = await import('../auth/cli.mjs');
        return runAuth({ rest, root, env, loaded, forcedBy, byAgent: flags.by === 'agent', out, err, now: opts.now, uid: (opts.auth || {}).uid });
      }

      case 'uninstall': {
        // Spec 012 FR-1214..FR-1218: it deletes files, so a person at a terminal runs it, never an agent through the connector.
        if (forcedBy) { err('spec uninstall: removing the install is done by a person at a terminal, not through the connector'); return 1; }
        const { uninstall } = await import('../../kit/uninstall.mjs');
        const ask = opts.ask || (process.stdin.isTTY ? async (q) => { const { createInterface } = await import('node:readline/promises'); const rl = createInterface({ input: process.stdin, output: process.stdout }); try { return await rl.question(q); } finally { rl.close(); } } : null);
        return uninstall({ cwd: root, yes: !!flags.yes, dryRun: !!flags['dry-run'], discardEdits: !!flags['discard-edits'], connections: !!flags.connections, hooks: opts.uninstallHooks || {}, store: new ConnectionStore({ root, env, uid: (opts.connect || {}).uid }), ask, exec: checkExec, out, err });
      }

      case 'config': {
        // Spec 009 FR-913: runs on a broken file too (the gate above lets this verb through) and never needs the network.
        if (rest[0] === 'check') {
          if (!loaded.ok) { err(loaded.error); return 2; }
          out(configCheckText(loaded, env, { cwd }));
          return 0;
        }
        if (rest[0] === 'doc') { for (const f of writeGenerated(root)) out(`wrote ${f}`); return 0; }
        err('usage: spec config check | spec config doc'); return 2;
      }

      case 'close': case 'reopen': case 'archive': case 'unarchive': {
        const dir = dirOf();
        const st = loadState(dir);
        const who = { by: actor, name: nameForAct() };
        const at = new Date().toISOString();
        try {
          if (verb === 'close') {
            saveState(dir, closeSpec(st, dir, { ...who, at }));
            recordVersion(dir, { by: who.name || 'agent', trigger: 'closed' });
            out(`Closed by ${who.name || 'the agent'} on ${at.slice(0, 10)}. Its answers are locked; reopen it as a new version with spec reopen.`);
          } else if (verb === 'reopen') {
            const r = reopenSpec(dir, { ...who, at });
            out(`Reopened as specs/${r.name} (version ${r.state.version}). ${basename(dir)} stays closed as the record.`);
          } else if (verb === 'archive') {
            saveState(dir, archiveSpec(st, { ...who, at }));
            out(`Archived by ${who.name || 'the agent'}: it is hidden from the Live and Closed lists. spec unarchive brings it back.`);
          } else {
            saveState(dir, unarchiveSpec(st, { ...who, at }));
            out('Unarchived: it is back in its list.');
          }
        } catch (e) { err(`Refused: ${e.message}`); return 1; }
        return 0;
      }

      case 'mcp': {
        // stdio MCP connector exposing every verb as a tool (FR-643)
        const start = startMcp || (async (o) => (await import('../connector/server.mjs')).startStdio(o));
        await start({ cwd: root, env, notifyTransports, notifier });
        return 0;
      }

      case 'start': {
        const idea = rest.join(' ').trim();
        if (!idea) { err('usage: spec start "<idea>"'); return 2; }
        const answerMode = safe ? 'human' : forcedBy ? (configMode() || 'human') : (flags.mode || env.SPEC_ANSWER_MODE || configMode() || 'human');
        if (!['human', 'evidence', 'agent', 'lead'].includes(answerMode)) { err(`unknown answer_mode "${answerMode}": human, evidence, agent or lead`); return 2; }
        const packText = !forcedBy && flags.pack ? readFileSync(resolve(cwd, flags.pack), 'utf8') : null;
        if (flags.stakes !== undefined) { // answers the first question ("What is at stake?") up front
          // an agent gives it only where its answer_mode lets it decide (same rule as `spec stakes`)
          if (forcedBy && !['agent', 'lead'].includes(answerMode)) { err(`the agent may not set stakes unless answer_mode is agent or lead (it is ${answerMode}): a human decides`); return 2; }
          if (!['internal', 'customer', 'sensitive'].includes(String(flags.stakes))) { err(`unknown --stakes "${flags.stakes}": internal, customer or sensitive`); return 2; }
        }
        // the same start path the dashboard's "+ New spec" uses; who set the stakes is recorded, an agent must give its reason
        const { dir, name } = beginSpec(root, { idea, answerMode, packText, paths: flags.paths || null, stakes: flags.stakes !== undefined ? String(flags.stakes) : null, rationale: flags.reason || null, by: actor, name: actor === 'human' ? (flags.as || config().human_name || null) : null });
        await redraw(dir, 'start'); // FR-713: the graph exists from the first message
        await askAndSuggest(dir); // FR-723, FR-726: the first question and the review suggestions, together
        recordVersion(dir, { by: forcedBy ? 'agent' : 'human', trigger: 'start' }); // FR-716
        out(`Started specs/${name} (answer_mode=${answerMode}). The spec is live at specs/${name}/spec.md and grows with every answer.`);
        return await main(['next', '--spec', dir], opts);
      }

      case 'next': {
        const dir = dirOf();
        await settle(dir); // T-2070: the model work the recorded answers owe runs here, once
        let state = loadState(dir);
        if (state.answerMode !== 'human' && !safe) {
          const { model: m, note } = model();
          const r = await autoAnswer(state, m, budget(), { root, evidenceRoots: evidenceRoots(state.answerMode), save: (st) => saveState(dir, st), remoteVerifier });
          state = r.state;
          for (const e of r.events) {
            if (e.type === 'agent-answered' && e.judgment) out(`[agent] ${e.qid} answered by agent (judgment), because: ${e.rationale}`);
            else if (e.type === 'agent-answered') out(`[agent] ${e.qid} answered by agent, because: ${e.evidence.join('; ')}`);
            else if (e.type === 'skipped') err(`!! [${e.qid}] evidence answering ${NO_MODEL_MESSAGE}; this question goes to a human`);
            else if (e.type === 'budget') err(`!! model use stopped: ${e.message}`);
            else err(`[agent] ${e.qid}: ${e.type} (${e.message}); this question goes to a human`);
          }
          if (note && !r.events.length) err(`!! evidence answering ${note}`);
          saveState(dir, state);
        }
        let item = nextItem(state);
        let noModel = true;
        if (item.kind === 'question') {
          let m = null;
          try { m = model().model; } catch (e) { err(`!! options: ${e.message}`); }
          noModel = !m;
          if (m && OPTION_IDS.includes(item.q.id)) {
            // FR-682: idea-specific options from the model, once per question, cached in state.
            const r = await ensureOptions(state, m, budget(), item.q.id);
            for (const e of r.events) if (e.type !== 'options-generated') err(`!! [${e.qid}] ${e.type}: ${e.message}; the generic options stay`);
            if (r.state !== state) { state = r.state; saveState(dir, state); item = nextItem(state); }
          }
        }
        if (item.kind === 'question' && state.answerMode === 'lead' && !safe) {
          // Spec 022: the lead agent answers in batches, so it gets every open question (up to 25) in one call.
          const open = openQuestions(state, MAX_BATCH);
          out(`\n${open.length} open question${open.length === 1 ? '' : 's'} (answer them all in one call):\n`);
          for (const q of open) out(`${renderQuestion(q, { noModel })}\n`);
          out('Answer them with ONE call: spec_answer_batch / spec answer --batch <file.json>, each item {id, answer: A|B|C|recommended|"free text", reason}.');
          out('Then run `spec next` again until it says nothing blocks approval.');
          await notifyAbout('question', { id: item.q.id, text: item.q.ask || item.q.id, spec: basename(dir) });
          return 0;
        }
        if (item.kind === 'question') {
          out(`\n${renderQuestion(item.q, { noModel })}\n`);
          out(`Answer with: spec answer ${item.q.id} <A|B|C|recommended|"free text">`);
          await notifyAbout('question', { id: item.q.id, text: item.q.ask || item.q.id, spec: basename(dir) });
          return 0;
        }
        out('All required questions are answered.');
        const blockers = approvalBlockers(state);
        if (blockers.length) {
          out('Still blocking approval:');
          for (const b of blockers) out(`  - ${b}`);
        } else out('Nothing blocks approval: run `spec approve --by "<name>"`.');
        return 0;
      }

      case 'answer': {
        const dir = dirOf();
        if (flags.batch !== undefined || batchItems) {
          if (flags.by !== undefined && !['human', 'agent'].includes(flags.by)) { err(`unknown --by "${flags.by}": human or agent`); return 2; }
          let items;
          try { items = batchItems || parseBatch(readFileSync(resolve(cwd, String(flags.batch)), 'utf8')); } catch (e) { err(`spec answer --batch: ${e.message}`); return 2; }
          const tooMany = checkBatchSize(items);
          if (tooMany) { err(`Refused: ${tooMany}`); return 1; }
          const by = flags.by === 'agent' || forcedBy ? 'agent' : 'human';
          const before = loadState(dir);
          // One read, every answer in memory through applyAnswer, one save.
          const r = await applyBatch(before, items, { by, root, evidenceRoots: evidenceRoots(before.answerMode), verify: remoteVerifier });
          for (const n of r.notes) err(`!! evidence not counted: ${n}`);
          const report = () => {
            if (r.accepted.length) out(`Accepted (${r.accepted.length}): ${r.accepted.join(', ')}`);
            if (r.refused.length) out(`Refused (${r.refused.length}):\n${r.refused.map((x) => `  - ${x.id}: ${x.why}`).join('\n')}`);
          };
          saveState(dir, r.state); // refusals are logged even when nothing was accepted
          if (!r.accepted.length) { report(); return 1; }
          let cov = loadState(dir);
          for (const id of r.accepted) cov = applyCoverage(cov, id, { by }); // FR-724, one pass over the batch
          saveState(dir, owe(cov, r.accepted)); // T-2070: recorded, nothing more; the model work waits for the next `spec next`
          recordVersion(dir, { by, trigger: `answer batch (${r.accepted.length})` });
          report();
          out(OWED);
          const after = loadState(dir);
          const reopened = after.reopened.slice(before.reopened.length);
          if (reopened.length) out(`Reopened by these answers (answer them again): ${reopened.map((x) => x.qid).join(', ')}`);
          const spawned = after.pendingFollowUps.filter((f) => !before.pendingFollowUps.some((b) => b.id === f.id));
          if (spawned.length) out(`New follow-up: ${spawned.map((f) => f.id).join(', ')}`);
          return 0;
        }
        const [qid, ...text] = rest;
        if (!qid || !text.length) { err('usage: spec answer <id> <A|B|C|text>'); return 2; }
        if (flags.by !== undefined && !['human', 'agent'].includes(flags.by)) { err(`unknown --by "${flags.by}": human or agent`); return 2; }
        const before = loadState(dir);
        const evidence = flags.evidence ? flags.evidence.split(',').map((x) => x.trim()).filter(Boolean) : [];
        let after;
        const rv = await remoteVerifier(evidence);
        for (const n of rv.notes) err(`!! evidence not counted: ${n}`);
        try {
          after = applyAnswer(before, qid, text.join(' '), { by: flags.by === 'agent' ? 'agent' : 'human', evidence, root, evidenceRoots: evidenceRoots(before.answerMode), rationale: flags.reason || null, remote: rv.verified });
        } catch (e) {
          if (e instanceof RefusalError) saveState(dir, e.state); // the refusal is logged (FR-604)
          throw e;
        }
        saveState(dir, after);
        saveState(dir, applyCoverage(loadState(dir), qid, { by: flags.by === 'agent' || forcedBy ? 'agent' : 'human' })); // FR-724
        // T-2070 (FR-2030): the answer is recorded and the call returns. The graph redraw (FR-714), the next question (FR-723),
        // the review suggestions (FR-726) and the review re-runs (spec 007 B3) run ONCE at the next `spec next`, however many answers came before it.
        saveState(dir, owe(loadState(dir), [qid]));
        recordVersion(dir, { by: flags.by === 'agent' || forcedBy ? 'agent' : 'human', trigger: `answer ${qid}` }); // FR-716
        out(`Recorded ${qid}: ${after.answers[qid]}`);
        out(OWED);
        if (after.answerMode === 'lead') out('Tip: in lead mode answer every open question in one call: `spec next` lists them, then `spec answer --batch` / spec_answer_batch.');
        if (after.orphans?.[qid] && !before.orphans?.[qid]) out(`Note: ${after.orphans[qid].note}.`); // T-2040
        const reopened = after.reopened.slice(before.reopened.length);
        if (reopened.length) out(`Reopened by this answer (answer them again): ${reopened.map((r) => r.qid).join(', ')}`);
        const spawned = after.pendingFollowUps.filter((f) => !before.pendingFollowUps.some((b) => b.id === f.id));
        if (spawned.length) out(`New follow-up: ${spawned.map((f) => f.id).join(', ')}`);
        return 0;
      }

      case 'status': {
        const state = loadState(dirOf());
        const qs = v2Questions(state).filter((q) => q.required);
        const done = qs.filter((q) => q.id in state.answers).length;
        const f = estimateFloor(state);
        out(`idea: ${state.idea}`);
        out(`answer_mode: ${state.answerMode}   status: ${state.closed ? `CLOSED by ${state.closed.by === 'agent' ? 'the agent' : state.closed.name} on ${String(state.closed.at).slice(0, 10)}${state.archived ? ' (archived)' : ''}` : state.approved ? `APPROVED by ${state.approvedBy}` : 'DRAFT'}`);
        out(`required questions answered: ${done}/${qs.length}`);
        for (const [oq, o] of Object.entries(state.orphans || {})) out(`orphan answer ${oq}: ${o.note}`); // T-2040
        out(`size: floor ${f.tier} (${f.reasons.join('; ') || 'nothing raises it'}); chosen ${effectiveTier(state)}`);
        const blockers = approvalBlockers(state);
        out(stackStatus(state));
        out(blockers.length ? `blocking approval (${blockers.length}):\n${blockers.map((b) => `  - ${b}`).join('\n')}` : 'nothing blocks approval');
        return 0;
      }

      case 'tier': {
        const dir = dirOf();
        const st = loadState(dir);
        const no = agentRefusal(st, 'tier', actor, { tier: rest[0] });
        if (no) return refuse(dir, st, 'tier', no);
        saveState(dir, setTier(st, rest[0], flags.reason, actor));
        out(`Tier set to ${rest[0]}.`);
        return 0;
      }

      case 'allow-thin': {
        const dir = dirOf();
        const st = loadState(dir);
        const no = agentRefusal(st, 'allow-thin', actor);
        if (no) return refuse(dir, st, 'allow-thin', no);
        const next = allowThin(st, rest[0], flags.reason, flags.ticket, flags.answer || null, actor);
        saveState(dir, next);
        out(`Allowed "${rest[0]}" in ${next.log.at(-1).qids.join(', ')} with reason and ticket ${flags.ticket}.`);
        return 0;
      }

      case 'ambition':
      case 'compare': {
        const dir = dirOf();
        const [sub, ...a] = rest;
        let state = loadState(dir);
        if (sub === 'run') {
          const { model: m } = model();
          state = await (verb === 'ambition' ? runAmbition : runCompare)(state, m, budget());
          saveState(dir, state);
          const rec = state[verb];
          if (rec.status !== 'recorded') { err(`!! ${verb} ${rec.note}: the gate stays closed until this runs or a human supplies it`); return 4; }
          out(`${verb} recorded: ${rec.items.map((it, i) => `\n  #${i + 1} ${it.text || `${it.product}: ${it.gap}`}`).join('')}\nDecide each: spec ${verb} decide <n> accepted|rejected "<reason>"`);
          return 0;
        }
        if (sub === 'add' && verb === 'ambition') { saveState(dir, addAmbition(state, a.join(' '), actor)); out('Added.'); return 0; }
        if (sub === 'decide') {
          const no = agentRefusal(state, `${verb} decide`, actor);
          if (no) return refuse(dir, state, `${verb} decide`, no);
          saveState(dir, decideItem(state, verb, parseInt(a[0], 10), a[1], a.slice(2).join(' '), actor));
          out(`#${a[0]} ${a[1]}.`);
          return 0;
        }
        err(`usage: spec ${verb} run | decide <n> <accepted|rejected> <reason>${verb === 'ambition' ? ' | add <text>' : ''}`);
        return 2;
      }

      case 'approve': {
        const dir = dirOf();
        // Spec 022 FR-2090: `--as <agent>` is an agent approval: lead mode only, and only for an agent on the approvers list.
        let approver = flags.by;
        if (flags.as !== undefined) {
          const st0 = loadState(dir);
          const g = agentGate(st0, flags.as, config().approvers, flags.for);
          if (!g.ok) return refuse(dir, st0, 'approve', g.reason);
          approver = g.name;
        } else if (approverOf(approver)) {
          return refuse(dir, loadState(dir), 'approve', 'a human name may not carry the agent approval tag: an agent approves with --as <agent>');
        }
        { const { model: pm } = model(); const pr = await prepareForApproval(loadState(dir), { model: pm, budget: budget(), dir }); saveState(dir, pr.state); for (const n of pr.notes) err(`!! ${n}`); }
        const r = approve(loadState(dir), approver);
        if (!r.approved) {
          err(`Approval refused (${r.blockers.length}):`);
          for (const b of r.blockers) err(`  - ${b}`);
          await notifyAbout('approval-refused', { spec: basename(dir), blockers: r.blockers });
          return 1;
        }
        saveState(dir, r.state);
        out(`APPROVED by ${r.state.approvedBy} on ${r.state.approvedOn}. Handoff allowed.`);
        await notifyAbout('spec-approved', { spec: basename(dir), by: r.state.approvedBy });
        return 0;
      }

      case 'plan': {
        const dir = dirOf();
        let state = loadState(dir);
        const { model: m } = model();
        try {
          if (!state.approved) await draftPlan(state, m, { budget: budget() }); // throws the refusal with every blocker
          if (!state.plan || flags.redraft) {
            const r = await draftPlan(state, m, { budget: budget() });
            saveState(dir, r.state);
            if (r.skipped) { err(`!! plan ${r.skipped}: no plan was written`); return 4; }
            if (r.blocker) { err(`!! plan stopped: ${r.blocker.message}`); return 5; }
            state = r.state;
          }
        } catch (e) {
          if (e instanceof PlanRefusal) {
            if (e.state) saveState(dir, e.state);
            err(`plan refused: ${e.message}`);
            for (const b of e.blockers) err(`  - ${b}`);
            for (const p of e.problems) err(`  - ${p}`);
            return 1;
          }
          throw e;
        }
        return await runStackVerb(dir, state, m);
      }

      case 'stack': {
        const dir = dirOf();
        const [sub] = rest;
        const state = loadState(dir);
        if (sub === 'status') { out(stackStatus(state)); return 0; }
        if (sub === 'run') {
          if (!state.plan) { err('no plan yet: run `spec plan` first'); return 1; }
          return await runStackVerb(dir, state, model().model);
        }
        if (sub === 'resolve') {
          if (!flags.by || !flags.reason) { err('usage: spec stack resolve --by <name> --reason <text>'); return 2; }
          const no = agentRefusal(state, 'stack resolve', actor);
          if (no) return refuse(dir, state, 'stack resolve', no);
          let next;
          try { next = resolveStackBlocker(state, flags.reason, flags.by, { actor }); } catch (e) { if (e instanceof RefusalError) saveState(dir, e.state); throw e; }
          saveState(dir, next);
          writePlanFiles(dir, next);
          out(`Stack blocker resolved by ${flags.by}. ${stackStatus(next)}`);
          return 0;
        }
        err('usage: spec stack run | status | resolve --by <name> --reason <text>');
        return 2;
      }

      case 'chat': {
        const dir = dirOf();
        const text = rest.join(' ').trim();
        if (!text) { err('usage: spec chat "<message>"'); return 2; }
        const { model: m } = model();
        let r;
        try { r = await chatTurn(loadState(dir), { text, from: actor, who: actor === 'human' ? (flags.as || config().human_name || null) : null, model: m, budget: budget(), dir }); } catch (e) { err(`spec chat: ${e.message}`); return 1; }
        saveState(dir, r.state);
        if (r.redraw) await redraw(dir, 'chat');
        await askNext(dir); // FR-723
        await suggest(dir); // FR-726
        recordVersion(dir, { by: actor, trigger: 'chat' });
        if (r.reply) out(`Spec model: ${r.reply}`);
        if (r.note) err(`!! ${r.note}`);
        if (r.questionId) out(`New question ${r.questionId} is next.`);
        return 0;
      }

      case 'latest': {
        out(latestText(loadState(dirOf())));
        return 0;
      }

      case 'stakes': { // spec 007 B3: show or change the stakes level; a change re-runs the review rounds
        const dir = dirOf();
        const st = loadState(dir);
        if (!rest[0]) { out(`stakes: ${stakesOf(st) ? `${stakesOf(st)} (${STAKES_LABEL[stakesOf(st)]})` : 'not answered yet'}`); return 0; }
        const no = agentRefusal(st, 'stakes', actor);
        if (no) return refuse(dir, st, 'stakes', no);
        if (!STAKES.includes(rest[0])) { err(`usage: spec stakes <${STAKES.join('|')}> (got "${rest[0]}")`); return 2; }
        const base = st.askStakes || 'f-stakes' in st.answers ? st : { ...st, askStakes: true };
        const next = applyAnswer(base, 'f-stakes', { internal: 'A', customer: 'B', sensitive: 'C' }[rest[0]], { by: actor, rationale: flags.reason || null });
        saveState(dir, next);
        out(`Stakes set to ${rest[0]} (${STAKES_LABEL[rest[0]]}).`);
        await rerun(dir);
        recordVersion(dir, { by: actor, trigger: `stakes ${rest[0]}` });
        return 0;
      }

      case 'kinds': { // T-769: one model call gives every box that lacks a kind its kind; nothing else about the graph changes
        const dir = dirOf();
        const st = loadState(dir);
        const no = agentRefusal(st, 'add kinds', actor);
        if (no) return refuse(dir, st, 'kinds', no);
        if (actor === 'agent' && !flags.reason) { err('the agent must give a --reason for adding kinds (it is stored with the change)'); return 2; }
        const { model: m } = model();
        const r = await classifyKinds({ state: st, dir, model: m, budget: budget(), by: actor, name: actor === 'agent' ? null : nameForAct(), rationale: flags.reason || null });
        saveState(dir, r.state);
        out(r.set.length ? `${r.note}.` : `${r.note}`);
        if (r.set.length) recordVersion(dir, { by: actor, trigger: 'kinds' });
        return 0;
      }

      case 'cuts': { // spec 007 B4: the proportionality pass; with an id and accept|reject it records the decision
        const dir = dirOf();
        let st = loadState(dir);
        if (rest[0] && rest[0] !== 'run') {
          const no = agentRefusal(st, 'cut', actor);
          if (no) return refuse(dir, st, 'cut', no);
          try { st = decideCut(st, rest[0], rest[1], actor); } catch (e) { err(e.message); return 2; }
          saveState(dir, st);
          out(`Cut ${rest[0]}: ${rest[1]}.`);
        } else if (rest[0] === 'run') {
          const { model: pm } = model();
          const pr = await prepareForApproval({ ...st, proportionality: null }, { model: pm, budget: budget(), dir });
          saveState(dir, pr.state); st = pr.state;
          for (const n of pr.notes) err(`!! ${n}`);
        }
        const cuts = st.proportionality?.cuts || [];
        out(cuts.length ? cuts.map((c) => `${c.id} [${c.decision || 'open'}] ${c.what} (why: ${c.why})`).join('\n') : (st.proportionality ? 'Nothing is out of proportion.' : 'The proportionality pass has not run (it runs before approval; or `spec cuts run`).'));
        if (openCuts(st).length) out('Decide each open cut: spec cuts <id> accept|reject');
        return 0;
      }

      case 'reviews': {
        out(reviewsText(loadState(dirOf())));
        return 0;
      }

      case 'review': {
        const dir = dirOf();
        const kind = reviewKind(rest[0]);
        if (!kind) { err(`usage: spec review <security|cost|lock-in|outage|think-bigger> (got "${rest[0] || ''}")`); return 2; }
        const { model: m } = model();
        const r = await runReview(loadState(dir), kind, { model: m, budget: budget(), dir, by: actor });
        saveState(dir, r.state);
        if (r.note) { err(`!! ${r.note}`); return 4; }
        await askNext(dir);
        recordVersion(dir, { by: actor, trigger: `review ${kind}` }); // FR-716
        out(r.summary);
        return 0;
      }

      case 'cards': { // FR-738: one contract card per graph piece; --show prints them without drafting
        const dir = dirOf();
        const { cardsText, draftCards } = await import('./cards.mjs');
        if (flags.show) { out(cardsText(loadState(dir), dir)); return 0; }
        const { model: m } = model();
        const r = await draftCards({ state: loadState(dir), dir, model: m, budget: budget() });
        saveState(dir, r.state);
        if (!r.ok) { err(`!! ${r.note}`); return 4; }
        recordVersion(dir, { by: actor, trigger: 'cards' }); // FR-716
        out(`Drafted ${Object.keys(r.state.cards.byId).length} card(s) into Build components.${r.missing.length ? ` !! no card for: ${r.missing.join(', ')}` : ''}`);
        return 0;
      }

      case 'bind': { // FR-740: which real machine or service fills a graph role in this setup
        const dir = dirOf();
        const { applyBinding } = await import('./cards.mjs');
        const [id, ...where] = rest;
        let st;
        try { st = applyBinding(loadState(dir), dir, id, where.join(' ')); } catch (e) { err(`spec bind: ${e.message}`); return 2; }
        saveState(dir, st);
        recordVersion(dir, { by: actor, trigger: `bind ${id}` });
        out(`Bound ${id} -> ${st.bindings[id]} (Where it runs, this setup).`);
        return 0;
      }

      case 'done': {
        const dir = dirOf();
        let st = loadState(dir);
        // FR-730: Done approves the spec, so the lead agent may press it only in agent mode.
        const no = agentRefusal(st, 'press done', actor);
        if (no) return refuse(dir, st, 'done', no);
        await suggest(dir, true); // the final suggestions
        { const { model: pm } = model(); const pr = await prepareForApproval(loadState(dir), { model: pm, budget: budget(), dir }); saveState(dir, pr.state); for (const n of pr.notes) err(`!! ${n}`); } // spec 007 B4: plain sentences and the proportionality pass
        st = loadState(dir);
        const who = actor === 'agent' ? 'agent' : (flags.by || flags.as || config().human_name || '');
        const r = approve(st, who);
        if (!r.approved) {
          saveState(dir, { ...st, log: [...st.log, { ev: 'done-refused', by: who || actor, blockers: r.blockers.length }] });
          err(`Not done yet. ${r.blockers.length} thing(s) still open:`);
          for (const b of r.blockers) err(`  - ${b}`);
          const sug = (st.reviews?.suggested || []);
          if (sug.length) err(`Suggested reviews before done: ${sug.map((x) => x.kind).join(', ')}`);
          return 1;
        }
        saveState(dir, r.state);
        recordVersion(dir, { by: who, trigger: 'done' });
        const { model: m } = model();
        try {
          const p = await draftPlan(r.state, m, { budget: budget() });
          saveState(dir, p.state);
          if (p.skipped) { err(`!! plan ${p.skipped}: approved, but no plan was written`); return 4; }
          if (p.blocker) { err(`!! plan stopped: ${p.blocker.message}`); return 5; }
        } catch (e) {
          if (e instanceof PlanRefusal) { if (e.state) saveState(dir, e.state); err(`approved, but the plan was refused: ${e.message}`); return 1; }
          throw e;
        }
        recordVersion(dir, { by: who, trigger: 'plan' });
        const { writeReport } = await import('./report.mjs');
        await writeReport(loadState(dir), dir); // FR-741
        { const { buildTickets, writeTicketFiles } = await import('./tickets.mjs'); const ts = buildTickets(loadState(dir), dir); if (ts) writeTicketFiles(ts, dir); } // FR-742: files only; a tracker push is an explicit spec tickets --push
        out(`Done. Approved by ${r.state.approvedBy}. The build plan is in plan.md, plan.json and diagram.mmd; the report (graph, stack, build prompt) is in report/.`);
        const left = (loadState(dir).reviews?.suggested || []);
        if (left.length) out(`Reviews still suggested (optional): ${left.map((x) => x.kind).join(', ')}`);
        return 0;
      }

      case 'report': { // FR-741: (re)write the report from the record; assembled, no model call
        const dir = dirOf();
        const { writeReport } = await import('./report.mjs');
        const files = await writeReport(loadState(dir), dir);
        out(`Report written to ${dir.split(/[\\/]/).pop()}/report/: ${files.join(', ')}`);
        return 0;
      }

      case 'tickets': { // FR-742: the epic and its tickets from the plan; --push creates them in config.tracker
        const dir = dirOf();
        const { buildTickets, writeTicketFiles, pushTickets, trackerClient, epicTargetFrom } = await import('./tickets.mjs');
        const { createdIds } = await import('./ticket-status.mjs');
        const ts = buildTickets(loadState(dir), dir);
        if (!ts) { err('no plan yet: tickets come from the plan Done writes (spec done, or spec plan)'); return 4; }
        if (flags.link) {
          // Spec 009 FR-955: pull requests to Linear attachments, by the Task: T-### trailers. Reads GitHub, writes only to Linear.
          if (flags.push) { err('spec tickets: --link and --push are two steps: push first, then link'); return 2; }
          const co = opts.connect || {};
          const cfg = config();
          const known = [...(cfg.evidence_repos || []).map((e) => String(e).split('@')[0]), ...(cfg.tracker && cfg.tracker.repo ? [cfg.tracker.repo] : [])];
          const repo = flags.repo || (cfg.tracker && cfg.tracker.repo) || (known.length === 1 ? known[0] : null);
          if (!repo) { err('spec tickets --link: no repo to read pull requests from: pass --repo owner/name, or set tracker.repo (or one evidence_repos entry) in spec.config.json'); return 2; }
          const lstore = new ConnectionStore({ root, env });
          try {
            const gh = githubClientFor(lstore, cfg, { fetch: co.fetch, endpoints: co.githubEndpoints, sessionOpts: sessionOptsOf(co) });
            if (!gh.allowed.has(repo.toLowerCase())) { err(`spec tickets --link: ${repo} is not listed in evidence_repos or tracker.repo in spec.config.json, so the tool will not touch it`); return 2; }
            const linear = connectionClient(lstore, { fetch: co.fetch, endpoints: co.endpoints, ...sessionOptsOf(co) });
            const created = createdIds(dir);
            if (!Object.keys(created).some((k) => k.startsWith('T-'))) { err('spec tickets --link: no tickets were pushed yet (report/tickets.json): run `spec tickets --push` first'); return 2; }
            const bodies = new Map(ts.tickets.map((t) => [t.id, t.body]));
            const r = await linkTickets({ gh, linear, repo, created, bodies, say: out });
            for (const s of r.skipped) err(`!! not linked: ${s}`);
            out(`Linked ${r.added.length} address(es) to Linear (${r.already} already there). Read from ${repo}; nothing was written to GitHub.`);
            return 0;
          } catch (e) {
            if (e.needsReconnect) { err(`spec tickets --link stopped: ${e.message}`); return 2; }
            if (e.transient) { err(`spec tickets --link stopped: ${e.message}`); return 1; }
            err(`spec tickets --link: ${e.message}`); return e.exit || 1;
          }
        }
        const n = writeTicketFiles(ts, dir);
        if (!flags.push) { out(`Wrote ${n} ticket file(s) (1 epic + ${ts.tickets.length}) to report/tickets/. Nothing was created in a tracker: add --push to do that.`); return 0; }
        let client;
        const runCmd = async (cmd, args) => { const { execFile } = await import('node:child_process'); return new Promise((ok, bad) => execFile(cmd, args, { cwd, env, maxBuffer: 1 << 20 }, (e, so, se) => (e ? bad(new Error(`${cmd} failed: ${String(se || e.message).trim()}`)) : ok(String(so))))); };
        const cstore = new ConnectionStore({ root, env });
        const co = opts.connect || {};
        try { client = opts.trackerClient || trackerClient(config().tracker, { env, run: runCmd, store: cstore, useApiKey: !!flags['use-api-key'], folder: basename(dir), fetch: co.fetch, endpoints: co.endpoints, sessionOpts: sessionOptsOf(co) }); } catch (e) { err(`spec tickets --push: ${e.message}`); return e.exit || 2; }
        if (!client) { err('spec tickets --push: no tracker set (spec.config.json tracker: {"kind":"github","repo":"owner/name"} or {"kind":"linear","team":"<id>"})'); return 2; }
        // VAL-1464 (FR-1100/FR-1101): the epic target. Resolved BEFORE anything is
        // created, so a bad target creates nothing rather than half-attaching.
        let epicTarget = null;
        let epicInfo = null;
        try { epicTarget = epicTargetFrom(flags); } catch (e) { err(`spec tickets --push: ${e.message}`); return 2; }
        if (client.prepare) {
          // Spec 009 FR-934, FR-935, FR-942: through a Linear connection the workspace, team, project and epic are checked first.
          const wantsProject = !!(flags['epic-project'] ?? flags.project);
          try {
            ({ epicTarget, epicInfo } = await client.prepare({ epicOverride: flags['epic-parent'] ?? flags.epic ?? null, projectOverride: flags['epic-project'] ?? flags.project ?? null, kindOverride: wantsProject ? 'project' : null }));
          } catch (e) { err(`spec tickets --push: ${e.message}`); return e.exit || 2; }
          const have = createdIds(dir).EPIC;
          if (have && epicTarget && have !== epicTarget.id) { err(`spec tickets --push: report/tickets.json already records epic ${have} for this spec, but the target is now ${epicTarget.id}. Nothing was created. Delete report/tickets.json to start over, or push to the recorded epic.`); return 2; }
        }
        let made;
        try { made = await pushTickets(ts, dir, client, { epicTarget, epicInfo }); } catch (e) {
          if (!(e.needsReconnect || e.transient)) throw e;
          // FR-938, FR-939: stop at once, keep every id already recorded, and say exactly how far it got.
          const have = createdIds(dir);
          const done = ts.tickets.filter((t) => have[t.id]).length;
          const rest = ts.tickets.length - done;
          const inEpic = (epicInfo && (epicInfo.key || epicInfo.project)) || have.EPIC || 'the epic';
          const where = `${done} of ${ts.tickets.length} ticket(s) were created${have.EPIC ? ` in ${epicTarget && epicTarget.kind === 'project' ? 'project' : 'epic'} ${inEpic}` : ''}; their ids are kept in report/tickets.json.`;
          if (e.needsReconnect) { err(`spec tickets --push stopped: ${e.message}\n${where}\nConnect again with \`spec connect linear\`, then run \`spec tickets --push\` again: it creates only the remaining ${rest}, none twice.`); return 2; }
          err(`spec tickets --push stopped: ${e.message}\n${where}\nThe connection is unchanged. Run \`spec tickets --push\` again when Linear answers: it creates only the remaining ${rest}, none twice.`);
          return 1;
        }
        const where = client.connection && client.workspace ? ` Workspace: ${client.workspace}.` : '';
        out(epicTarget
          ? `Attached ${ts.tickets.length} ticket(s) to ${epicTarget.kind} ${epicInfo && (epicInfo.key || epicInfo.project) || made.EPIC}. No epic was created. Ids are in report/tickets.json; a rerun attaches to the same target.${where}`
          : `Created in the tracker: epic ${made.EPIC} with ${ts.tickets.length} ticket(s). Ids are in report/tickets.json; a rerun creates nothing twice.${where}`);
        return 0;
      }

      case 'versions': {
        out(versionsText(dirOf()));
        return 0;
      }

      case 'undo': {
        const dir = dirOf();
        // An agent may not roll back a person's work unless the spec runs in agent mode (FR-652, FR-717).
        const st = loadState(dir);
        const no = agentRefusal(st, 'undo', actor);
        if (no) return refuse(dir, st, 'undo', no);
        try {
          const v = undoTo(dir, { to: flags.to ?? null, by: actor, save: (x) => saveState(dir, x) });
          out(`Back to version ${v.trigger.replace('undo to ', '')}, saved as version ${v.n}.`);
          return 0;
        } catch (e) { err(`spec undo: ${e.message}`); return 1; }
      }

      case 'graph': {
        out(graphText(dirOf()));
        return 0;
      }

      case 'dashboard': {
        // The dashboard answers as a human, so only a person at the CLI may open it, never an agent caller (FR-663).
        if (forcedBy || flags.by === 'agent') { err('spec dashboard: an agent may not open the dashboard; it answers as a human'); return 1; }
        const dir = dirOf();
        const { startDashboard } = await import('../dashboard/server.mjs');
        const { model: m } = model();
        const d = await startDashboard({ root, specDir: dir, as: flags.as || null, config: config(), env, model: m, notifyTransports, notifier, notifyWaitMs, rotateToken: argv.includes('--rotate-token'), notice: out, auth: opts.dashAuth || {}, onIdle: () => { out('Dashboard idle; exiting.'); exit(0); } });
        if (onServer) onServer(d);
        if (argv.includes('--rotate-token')) out('Dashboard token rotated: every old link and bookmark stops working.');
        out(`Live dashboard for ${dir.split(/[\\/]/).pop()} at ${d.url}`);
        out(`All specs: ${d.url.replace('/?t=', '/library?t=')}`);
        if (d.publicPort !== d.port) out(`Public address (people sign in; it never takes the token): ${config().dashboard.public_origin}, served on 127.0.0.1:${d.publicPort} for your proxy to point at. The link above is a separate port that only this machine can reach.`);
        out(`Bound to 127.0.0.1 only; the token in the URL is required. Answering as ${flags.as || config().human_name || '(nobody: pass --as <name> or set human_name to answer)'}. Ctrl+C stops it.`);
        if (!pos.includes('--no-open') && !argv.includes('--no-open')) {
          const opener = process.platform === 'darwin' ? 'open' : process.platform === 'win32' ? 'cmd' : 'xdg-open';
          try { spawn(opener, process.platform === 'win32' ? ['/c', 'start', '', d.url] : [d.url], { detached: true, stdio: 'ignore' }).on('error', () => {}).unref(); } catch { /* no browser: the URL is printed */ }
        }
        return 0;
      }

      default:
        err(USAGE);
        return 2;
    }
  } catch (e) {
    err(`error: ${e.message}`);
    return e.exit || 1;
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(realpathSync(process.argv[1])).href) {
  main(process.argv.slice(2)).then((code) => { process.exitCode = code; });
}
