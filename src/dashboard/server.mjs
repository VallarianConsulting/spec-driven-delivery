// Spec 006 stage 3 — the live dashboard server (FR-660..FR-676).
// A local web server that can answer as a human is an attack surface, so:
// loopback only, a random port, a random token on every API call, an Origin
// and Host check on every request, paths pinned inside the repo, and the human
// identity comes from the server (--as or config), never from the request.
import http from 'node:http';
import { AsyncLocalStorage } from 'node:async_hooks';
import { createHash, randomBytes, timingSafeEqual } from 'node:crypto';
import { readFileSync, realpathSync, existsSync, watch, openSync, closeSync, fstatSync, mkdirSync, unlinkSync, constants as fsc } from 'node:fs';
import { join, resolve, sep, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';
import { stateDir, readChecked, createPrivate } from '../auth/statefile.mjs';
import { createDoor } from '../auth/door.mjs';
import { resolveModel } from '../discover/model.mjs';
import { saveModelKey, removeModelKey, modelKeyStatus, readModelKey, ModelKeyError } from '../connectors/model-key.mjs';
import { StoreError } from '../connectors/store.mjs';
import { cookieValue } from '../auth/sessions.mjs';
import { loadState, saveState as saveStateFile, beginSpec } from '../discover/store.mjs';
import { listLibrary, resolveSpecId } from '../discover/library.mjs';
import { closeSpec, reopenSpec, archiveSpec, unarchiveSpec } from '../discover/lifecycle.mjs';
import { LockedError } from '../discover/lock.mjs';
import { closeOutView } from './closeout.mjs';
import { createStatusCache, createdIds, localTickets, summarize } from '../discover/ticket-status.mjs';
import { trackerClient } from '../discover/tickets.mjs';
import { loadConfigOrThrow, ConfigError } from '../config/load.mjs';
import { ConnectionStore } from '../connectors/store.mjs';
import { connectionStatuses } from '../connectors/status.mjs';
import { githubClientFor, makeRemoteVerifier } from '../connectors/github.mjs';
import { validateConfig, formatProblems } from '../config/validate.mjs';
import { planIsFinal } from '../discover/stack.mjs';
import { writePlanFiles } from '../discover/plan-store.mjs';
import { applyAnswer, autoAnswer, ensureOptions, checkEvidenceRoots, skipQuestion, nextItem, approvalBlockers, approve, RefusalError, budgetOf } from '../discover/v2.mjs';
import { draftArch, archView, stackRows } from './arch.mjs';
import { layoutDiagram } from './layout.mjs';
import { makeNotifier, emit } from '../discover/events.mjs';
import { basename } from 'node:path';
import { buildView } from './view.mjs';
import { Layouts, TileCache, specFrom, repoOf, testsRead, activityOf, validateLayout } from './tiles.mjs';
import { setKind } from '../discover/shapes.mjs';
import { classifyKinds } from '../discover/kinds.mjs';
import { recordVersion, undo as undoTo } from '../discover/versions.mjs';
import { chatTurn } from '../discover/chat.mjs';
import { aiNextQuestion, applyCoverage } from '../discover/ai-question.mjs';
import { suggestReviews, runReview, reviewKind, rerunReviews } from '../discover/reviews.mjs';
import { STAKES } from '../discover/stakes.mjs';
import { decideCut } from '../discover/plain.mjs';
import { prepareForApproval } from '../discover/prepare.mjs';
import { draftPlan } from '../discover/plan.mjs';

const HERE = dirname(fileURLToPath(import.meta.url));
const PUBLIC = join(HERE, 'public');
const require = createRequire(import.meta.url);
const FONT_PKGS = { inter: '@fontsource/inter', 'jetbrains-mono': '@fontsource/jetbrains-mono' };
// Same save as the CLI: settle the plan status and rewrite its files, so plan.md never reads FINAL when it is not.
function saveState(dir, state) {
  const next = state.plan ? { ...state, plan: { ...state.plan, status: planIsFinal(state) ? 'final' : 'draft' } } : state;
  saveStateFile(dir, next);
  writePlanFiles(dir, next);
  return next;
}
const MAX_BODY = 64 * 1024;

const same = (a, b) => { const x = Buffer.from(String(a)); const y = Buffer.from(String(b)); return x.length === y.length && timingSafeEqual(x, y); };
const inside = (root, p) => p === root || p.startsWith(root + sep);

// A download is read with O_NOFOLLOW and must be a regular file: a symlink planted in a spec folder can never
// turn a report download into a read of some other file on the box.
function readRegular(file) {
  const fd = openSync(file, fsc.O_RDONLY | fsc.O_NOFOLLOW);
  try {
    if (!fstatSync(fd).isFile()) throw Object.assign(new Error('not a regular file'), { status: 404 });
    return readFileSync(fd);
  } finally { closeSync(fd); }
}

export async function startDashboard({ root, specDir, as = null, config: configIn, env = process.env, model = null, port: portIn, notifyTransports = {}, notifier = null, notifyWaitMs = 3000, onIdle = null, trackerStates = null, trackerOptions = {}, rotateToken = false, auth: authOpts = {}, notice = () => {} } = {}) {
  // Spec 009 FR-902: the dashboard checks its settings the same way the CLI does: the file is read by the one loader
  // when none is passed, and a passed object is validated, so a wrong key stops it before it binds anything.
  let config;
  if (configIn === undefined) config = loadConfigOrThrow(root, { env });
  else { const problems = validateConfig(configIn); if (problems.length) throw new ConfigError(formatProblems(problems), problems); config = configIn; }
  const port = portIn !== undefined ? portIn : (config.dashboard && Number(config.dashboard.port)) || 0;
  const realRoot = realpathSync(root);
  const dir0 = realpathSync(specDir);
  if (!inside(realRoot, dir0)) throw new Error(`the spec folder must be inside the repo (${realRoot})`);
  // Like the connector: the recorded answer_mode must match the configured one, or the dashboard will not run on this spec.
  const configured = config.answer_mode || 'human';
  const recorded = loadState(dir0).answerMode;
  if (recorded !== configured) throw new Error(`refused: this spec was recorded with answer_mode=${recorded} but config is answer_mode=${configured}`);
  const evidenceRoots = checkEvidenceRoots(realRoot, config.evidence_roots); // FR-692
  // Who answers. On a local request it is --as or human_name, as ever; on a public request it is the signed-in person, and ONLY the session says
  // who that is (spec 013 FR-1262): the request body is never read for a name. The person travels with the request, not in a variable shared by all.
  const humanBase = as || config.human_name || null;
  const actors = new AsyncLocalStorage();
  const humanNow = () => { const st = actors.getStore(); return st && st.person ? st.person.name : humanBase; };
  const displayNow = () => { const st = actors.getStore(); return st && st.person && st.person.display ? st.person.display : null; };
  const token = dashboardToken(realRoot, config.dashboard && config.dashboard.persist_token, env, rotateToken);
  const clients = new Set();
  const notifyAbout = (event, payload) => emit(makeNotifier({ root: realRoot, transports: notifyTransports, notifier }), event, payload, notifyWaitMs);
  let archNote = null;
  let version = 0;
  let chain = Promise.resolve();
  const serial = (fn) => { const p = chain.then(fn, fn); chain = p.catch(() => {}); return p; };
  const layoutCache = new Map();
  // Spec 019: the tile home's per-person layouts, in the sign-in state folder.
  const layouts = new Layouts(stateDir(realRoot, env));
  // The read-only GitHub client of the stored connection, or why there is none. The reasons are fixed sentences: nothing from the network or the token store is repeated.
  // T-1820: the tile routes' cache lives here, in memory only. `conn` names the stored connection (a one-way hash, so no token is kept) and is part of every cache key.
  const tileCache = new TileCache({ now: authOpts.tilesNow || undefined });
  const githubForTiles = () => {
    try {
      const store = new ConnectionStore({ root: realRoot, env });
      const gh = githubClientFor(store, config, { fetch: authOpts.githubFetch, sessionOpts: { retries: 1, ...(authOpts.githubSessionOpts || {}) } });
      let conn = null;
      try { const rec = store.read('github'); if (rec && rec.accessToken) conn = createHash('sha256').update(`github\u0000${realRoot}\u0000${rec.accessToken}`).digest('hex').slice(0, 16); } catch { conn = null; }
      return { gh, conn, reason: null };
    } catch (e) {
      const msg = String((e && e.message) || '');
      const reason = e && e.code === 'not_connected' ? 'GitHub is not connected: connect it with `spec connect github`'
        : /needs to be made again|revoked/.test(msg) ? 'the GitHub connection needs to be made again: run `spec connect github`'
          : 'the GitHub connection could not be read';
      return { gh: null, conn: null, reason };
    }
  };

  // FR-732: an optional https origin a private proxy (e.g. tailscale serve) fronts the loopback server with,
  // so a person can watch from a phone. The token is still required; only that exact origin is added.
  const pub = (() => { const o = config.dashboard && config.dashboard.public_origin; if (!o) return null; const u = new URL(o); if (u.protocol !== 'https:') throw new Error('dashboard.public_origin must be https'); return u; })();
  // Spec 013 FR-1271: the one weaker mode, for a private network where the token is already the control. Set by the operator in the
  // environment, never by a file a pull request can edit.
  const weakerToken = !!pub && env.SPEC_DASHBOARD_PUBLIC_TOKEN === '1';
  // Spec 013 FR-1250/FR-1252: with a public origin (and not the weaker mode) a public request needs a session; with none, there is no door at all.
  const door = pub ? createDoor({ publicDir: PUBLIC, pub, realRoot, env, config, notice, tokenOnPublic: weakerToken, ...authOpts }) : null;
  // Spec 013 FR-1273, FR-1272: at start, say how to add the first person, or which sign-in file is damaged and the fix.
  if (door) {
    if (weakerToken) {
      notice('WARNING: SPEC_DASHBOARD_PUBLIC_TOKEN=1 is set: the dashboard token opens the public address without a session, so anyone who has the token is the operator. Use it only on a private network where the token is already the control.');
      door.log.append('weaker mode on', 'the token opens the public address without a session (SPEC_DASHBOARD_PUBLIC_TOKEN=1)');
    }
    const problem = door.stateProblem();
    if (problem) notice(`Sign-in is closed to public requests: ${problem.message}`);
    else if (door.access.isEmpty()) notice('Nobody can sign in yet: the access list is empty. Add the first person with: spec auth allow <github-login>');
  }
  // Audit M3: with a public origin there are TWO listeners. The public-facing one (the configured port, or the socket systemd hands over) is where a
  // proxy points; it NEVER takes the token, whatever the Host, the peer or the headers (the operator's weaker mode aside). The token-bearing local
  // path is served on a listener of its own, a random port on 127.0.0.1 only. With no public origin there is one listener, as there always was.
  // Spec 014 FR-1306: a key saved or removed from the page takes effect in the running dashboard at once, by the one rule resolveModel has.
  const rebuildModel = () => { try { model = resolveModel({ env, config, stored: readModelKey(new ConnectionStore({ root: realRoot, env })), fetch: authOpts.modelFetch }).model; } catch { /* the model stays as it was; doctor and the page say what is wrong */ } };
  const hostsOk = (p, kind) => [`127.0.0.1:${p}`, `localhost:${p}`, ...(pub && kind === 'public' ? [pub.host] : [])];
  let boundPort = 0; // the public-facing listener when there is a public origin; the only one otherwise
  let localPort = 0; // the loopback-only token listener when there is a public origin
  const originsOk = (p, kind) => [`http://127.0.0.1:${p}`, `http://localhost:${p}`, ...(pub && kind === 'public' ? [pub.origin] : [])];

  const watchers = new Map(); // folder -> { w, timer }
  function ensureWatch(folder) {
    if (watchers.has(folder)) return;
    const rec = { w: null, timer: null };
    rec.w = watch(folder, () => {
      clearTimeout(rec.timer);
      rec.timer = setTimeout(() => {
        version += 1;
        for (const c of clients) if (c.dir === folder) c.res.write(`event: update\ndata: ${version}\n\n`);
      }, 60);
    });
    watchers.set(folder, rec);
  }

  async function view(dir) {
    const state = loadState(dir);
    const a0 = archView(dir, { hasModel: !!model, note: archNote });
    // FR-738/740: each box carries its contract card and the machine bound to its role, for tap-to-open.
    const a = { ...a0, components: a0.components.map((c) => ({ ...c, card: state.cards?.byId?.[c.id] || null, where: state.bindings?.[c.id] || null })) };
    const key = JSON.stringify([a.components.map((c) => [c.id, c.label]), a.edges]);
    if (!layoutCache.has(key)) { layoutCache.clear(); layoutCache.set(key, await layoutDiagram(a)); }
    a.layout = layoutCache.get(key);
    const rows = stackRows(dir, a);
    // the tech stack chosen for each box (the stack table row named like the box), shown when its sheet opens
    a.components = a.components.map((c) => ({ ...c, tech: (rows.find((r) => r.component === c.label) || {}).chosen || null }));
    return buildView({ root: realRoot, dir, state, config, human: humanNow(), arch: a, rows, ephemeral: { version, hasModel: !!model, closed: state.closed ? closeOut(dir, state) : null, archived: !!state.archived } });
  }

  // ---- Spec 008: the library and the close-out ----
  const library = () => listLibrary({ root: realRoot, config });
  const specIdFor = (dir) => (library().specs.find((s) => s.dir === dir) || {}).id || null;
  const statusCache = createStatusCache({ timeoutMs: Number(config.dashboard && config.dashboard.status_timeout_ms) || 4000 });
  // FR-786: ticket states come from the tracker the project configures (Linear), read through the tracker connector.
  // null when there is no tracker, or none of this spec's tickets were created in it.
  function statusLoader(dir, local) {
    const t = config.tracker;
    if (!t || t.kind !== 'linear') return null;
    const created = createdIds(dir);
    const pairs = local.filter((x) => created[x.id]).map((x) => [x.id, created[x.id]]);
    if (!pairs.length) return null;
    return async () => {
      const ids = pairs.map((x) => x[1]);
      let m;
      if (trackerStates) m = await trackerStates(t, ids);
      else { const c = trackerClient(t, { env, store: new ConnectionStore({ root: realRoot, env }), ...trackerOptions }); if (!c.states) throw new Error('this tracker cannot report states'); m = await c.states(ids); }
      return new Map(pairs.filter(([, tid]) => m.has(tid)).map(([id, tid]) => [id, m.get(tid)]));
    };
  }
  function closeOut(dir, state) {
    const local = localTickets(state, dir);
    const loader = statusLoader(dir, local);
    const r = loader ? statusCache.get(dir, loader) : { value: null, pending: false };
    return closeOutView({ state, dir, local, byId: r.value, pending: r.pending });
  }
  function libraryView() {
    const l = library();
    let pending = false;
    const specs = l.specs.map(({ dir, root: _r, ...s }) => {
      if (!s.tickets || !config.tracker) return s;
      const st = loadState(dir);
      const local = localTickets(st, dir);
      const loader = statusLoader(dir, local);
      if (!loader) return s;
      const r = statusCache.get(dir, loader);
      if (r.pending) pending = true;
      return r.value ? { ...s, tickets: { ...s.tickets, done: summarize(local, r.value).done } } : s;
    });
    return { specs, counts: l.counts, human: humanNow() || null, pending, repo: repoOf(config) || null };
  }
  async function postLifecycle(dir, verb) {
    return serial(async () => {
      const st = loadState(dir);
      const who = { by: 'human', name: humanNow(), at: new Date().toISOString() };
      try {
        if (verb === 'reopen') {
          const r = reopenSpec(dir, who);
          const id = specIdFor(r.dir);
          return { id, name: r.name, url: id ? `/s/${id}` : '/' };
        }
        const next = { close: closeSpec, archive: archiveSpec, unarchive: unarchiveSpec }[verb];
        saveState(dir, verb === 'close' ? next(st, dir, who) : next(st, who));
        recordVersion(dir, { by: humanNow(), trigger: verb === 'close' ? 'closed' : verb });
      } catch (e) { throw Object.assign(e, { status: e.status || 400 }); }
      return view(dir);
    });
  }
  // FR-789: "+ New spec" goes through the same start path as `spec start`, as the person the dashboard answers as.
  async function postNewSpec({ idea }) {
    return serial(async () => {
      const b = beginSpec(realRoot, { idea: idea.trim(), answerMode: config.answer_mode || 'human', by: 'human', name: humanNow() });
      if (model) {
        try {
          const d = await draftArch({ state: loadState(b.dir), dir: b.dir, model, budget: budgetOf(config), qid: 'start' });
          saveState(b.dir, d.state);
        } catch { /* the graph is drawn on the next turn */ }
        await askNext(b.dir);
      }
      recordVersion(b.dir, { by: humanNow(), trigger: 'start' });
      const id = specIdFor(b.dir);
      return { id, name: b.name, url: id ? `/s/${id}` : '/' };
    });
  }

  // After a human answer (or at start): let the evidence mode answer what it can prove.
  async function advance(state, dir) {
    if (state.answerMode !== 'human' && model) {
      const r = await autoAnswer(state, model, budgetOf(config), { root: realRoot, evidenceRoots, save: (st) => saveState(dir, st), remoteVerifier: makeRemoteVerifier({ clientFor: async () => githubClientFor(new ConnectionStore({ root: realRoot, env }), config, trackerOptions.github || {}) }) });
      state = r.state;
    }
    if (model) {
      // FR-682: the next question gets idea-specific options, once, cached in state.
      const item = nextItem(state);
      if (item.kind === 'question') state = (await ensureOptions(state, model, budgetOf(config), item.q.id)).state;
    }
    return state;
  }

  async function postAnswer(dir, { qid, input }) {
    return serial(async () => {
      let state = loadState(dir);
      let after;
      try {
        after = applyAnswer(state, qid, input, { by: 'human' });
      } catch (e) {
        if (e instanceof RefusalError) { saveState(dir, e.state); await notifyAbout('approval-refused', { spec: basename(dir), blockers: [e.message] }); }
        throw Object.assign(e, { status: e.status || 400 });
      }
      after = { ...after, log: [...after.log, { ev: 'dashboard-answer', qid, by: 'human', name: humanNow(), ...(displayNow() ? { display: displayNow() } : {}) }] };
      after = { ...after, skipped: (after.skipped || []).filter((x) => x !== qid) };
      after = applyCoverage(after, qid, { by: 'human' }); // FR-724
      after = await advance(after, dir);
      if (model && (after.reviews?.rerun || []).length) after = (await rerunReviews(after, { model, budget: budgetOf(config), dir, by: humanNow() })).state; // spec 007 B3
      const drafted = await draftArch({ state: after, dir, model, budget: budgetOf(config), qid });
      archNote = drafted.note;
      saveState(dir, drafted.state);
      await askNext(dir); // FR-723
      recordVersion(dir, { by: humanNow(), trigger: `answer ${qid}` }); // FR-716
      const item = nextItem(drafted.state);
      if (item.kind === 'question') await notifyAbout('question', { id: item.q.id, text: item.q.ask || item.q.id, spec: basename(dir) });
      return view(dir);
    });
  }

  // FR-723: the spec model writes the next question from the graph and the written spec.
  async function askNext(dir) {
    if (!model) return;
    try {
      const r = await aiNextQuestion(loadState(dir), { model, budget: budgetOf(config), dir });
      saveState(dir, r.state);
      const g = await suggestReviews(loadState(dir), { model, budget: budgetOf(config), dir }); // FR-726
      saveState(dir, g.state);
      // The AI-question note is not a diagram note: keep it off the graph, it is in the log.
    } catch { /* a model problem must not stop the turn; the checklist question stays */ }
  }

  // FR-727: one review, one pass.
  async function postReview(dir, { kind }) {
    return serial(async () => {
      if (!reviewKind(kind)) throw Object.assign(new Error('unknown review kind'), { status: 400 });
      const r = await runReview(loadState(dir), kind, { model, budget: budgetOf(config), dir, by: humanNow() });
      saveState(dir, r.state);
      if (r.note) archNote = r.note;
      else { await askNext(dir); recordVersion(dir, { by: humanNow(), trigger: `review ${reviewKind(kind)}` }); }
      return view(dir);
    });
  }

  // Spec 007 B3: change the stakes level (header). Same path as answering the first question, so the review rounds re-run.
  async function postStakes(dir, { level }) {
    return serial(async () => {
      if (!STAKES.includes(level)) throw Object.assign(new Error(`stakes must be one of ${STAKES.join(', ')}`), { status: 400 });
      let st = loadState(dir);
      st = applyAnswer(st.askStakes || 'f-stakes' in st.answers ? st : { ...st, askStakes: true }, 'f-stakes', { internal: 'A', customer: 'B', sensitive: 'C' }[level], { by: 'human' });
      st = { ...st, log: [...st.log, { ev: 'dashboard-stakes', by: 'human', name: humanNow(), ...(displayNow() ? { display: displayNow() } : {}), level }] };
      if (model && (st.reviews?.rerun || []).length) st = (await rerunReviews(st, { model, budget: budgetOf(config), dir, by: humanNow() })).state;
      saveState(dir, st);
      recordVersion(dir, { by: humanNow(), trigger: `stakes ${level}` });
      return view(dir);
    });
  }

  // Spec 007 B4: accept or reject one cut the proportionality pass offered.
  async function postCut(dir, { id, decision }) {
    return serial(async () => {
      let st;
      try { st = decideCut(loadState(dir), id, decision, humanNow()); } catch (e) { throw Object.assign(e, { status: e.status || 400 }); }
      saveState(dir, st);
      return view(dir);
    });
  }

  // FR-729: the Done button, pressed by the named person: final suggestions, approve, draft the plan.
  async function postDone(dir) {
    return serial(async () => {
      if (model) { try { saveState(dir, (await suggestReviews(loadState(dir), { model, budget: budgetOf(config), dir, force: true })).state); } catch { /* suggestions never block */ } }
      if (model) { try { const pr = await prepareForApproval(loadState(dir), { model, budget: budgetOf(config), dir }); saveState(dir, pr.state); } catch { /* the pass never blocks */ } }
      const st = loadState(dir);
      const r = approve(st, humanNow());
      if (!r.approved) {
        saveState(dir, { ...st, log: [...st.log, { ev: 'done-refused', by: humanNow(), ...(displayNow() ? { display: displayNow() } : {}), blockers: r.blockers.length }] });
        return { ...(await view(dir)), doneRefused: r.blockers };
      }
      saveState(dir, r.state);
      recordVersion(dir, { by: humanNow(), trigger: 'done' });
      try {
        const p = await draftPlan(r.state, model, { budget: budgetOf(config) });
        saveState(dir, p.state);
        recordVersion(dir, { by: humanNow(), trigger: 'plan' });
      } catch (e) { archNote = `approved, but the plan was not drafted: ${e.message}`; }
      return view(dir);
    });
  }

  async function postChat(dir, { text }) {
    return serial(async () => {
      let r;
      try { r = await chatTurn(loadState(dir), { text, from: 'human', who: humanNow(), model, budget: budgetOf(config), dir }); } catch (e) { throw Object.assign(e, { status: e.status || 400 }); }
      saveState(dir, r.state);
      archNote = r.note;
      if (r.redraw) {
        const drafted = await draftArch({ state: loadState(dir), dir, model, budget: budgetOf(config), qid: 'chat' });
        archNote = drafted.note;
        saveState(dir, drafted.state);
      }
      await askNext(dir); // FR-723
      recordVersion(dir, { by: humanNow(), trigger: 'chat' }); // FR-716
      if (r.questionId) await notifyAbout('question', { id: r.questionId, text: r.questionId, spec: basename(dir) });
      return view(dir);
    });
  }

  async function postUndo(dir, { to = null }) {
    return serial(async () => {
      try { undoTo(dir, { to, by: humanNow(), save: (st) => saveState(dir, st) }); } catch (e) { throw Object.assign(e, { status: e.status || 400 }); }
      return view(dir);
    });
  }

  async function postSkip(dir, { qid }) {
    return serial(async () => {
      try { saveState(dir, skipQuestion(loadState(dir), qid, 'human', humanNow())); } catch (e) { throw Object.assign(e, { status: e.status || 400 }); }
      return view(dir);
    });
  }

  // Spec 007 B1: a person changes a box's kind; its checklist is asked afresh.
  async function postKind(dir, { id, kind }) {
    return serial(async () => {
      try { saveState(dir, setKind(loadState(dir), id, kind, 'human')); } catch (e) { throw Object.assign(e, { status: e.status || 400 }); }
      recordVersion(dir, { by: humanNow(), trigger: `kind ${id}` });
      return view(dir);
    });
  }

  // T-769: "Add shapes" gives every box that lacks a kind its kind, once, as the person. Refused on a closed spec.
  async function postKinds(dir) {
    return serial(async () => {
      let r;
      try { r = await classifyKinds({ state: loadState(dir), dir, model, budget: budgetOf(config), by: 'human', name: humanNow() }); } catch (e) { throw Object.assign(e, { status: e.status || 400 }); }
      saveState(dir, r.state);
      archNote = r.set.length ? null : r.note;
      if (r.set.length) recordVersion(dir, { by: humanNow(), trigger: 'kinds' });
      return view(dir);
    });
  }

  const baseHeaders = (type, extra = {}) => ({
    'content-type': type, 'cache-control': 'no-store', 'x-content-type-options': 'nosniff', 'referrer-policy': 'no-referrer',
    'content-security-policy': "default-src 'none'; script-src 'self'; style-src 'self' 'unsafe-inline'; font-src 'self'; connect-src 'self'; img-src 'self' data:; base-uri 'none'; form-action 'none'; frame-ancestors 'none'",
    ...extra,
  });
  // Spec 013 FR-1263: a page served on the public address carries the small Sign out bar; a local page is served as it always was.
  const forPublic = (res, body, type) => {
    // Spec 014: the local Connections page gets the model-key field (a separate script that the public listener never serves)
    if (!res.isPublic && /^text\/html/.test(type)) { const t = Buffer.isBuffer(body) ? body.toString('utf8') : String(body); return t.includes('src="/connections.js"') ? t.replace('</body>', '<script src="/modelkey.js" defer></script>\n</body>') : body; }
    if (!res.isPublic || !/^text\/html/.test(type)) return body;
    const t = Buffer.isBuffer(body) ? body.toString('utf8') : String(body);
    return t.includes('/signin.js') ? body : t.replace('</body>', '<script src="/signout.js" defer></script>\n</body>');
  };
  function send(res, status, body, type = 'application/json; charset=utf-8', extra = {}) {
    body = forPublic(res, body, type);
    // FR-1264: nothing on the public address is cached, so a page that follows a session is never kept by a shared cache.
    res.writeHead(status, baseHeaders(type, res.isPublic ? { ...extra, 'cache-control': 'no-store' } : extra));
    res.end(typeof body === 'string' || Buffer.isBuffer(body) ? body : JSON.stringify(body));
  }
  const fail = (res, status, message) => send(res, status, { error: message });

  async function readBody(req) {
    let n = 0; const chunks = [];
    for await (const c of req) { n += c.length; if (n > MAX_BODY) throw Object.assign(new Error('request too large'), { status: 413 }); chunks.push(c); }
    try { return JSON.parse(Buffer.concat(chunks).toString('utf8') || '{}'); } catch { throw Object.assign(new Error('body is not JSON'), { status: 400 }); }
  }

  // The self-hosted fonts: the same answer on the local address (below, unchanged) and on the public one.
  function serveFont(res, p) {
    const f = /^\/fonts\/((?:inter|jetbrains-mono)-latin-(?:400|500|600|700)-normal\.woff2)$/.exec(p);
    if (!f) return false;
    const pkg = Object.entries(FONT_PKGS).find(([k]) => f[1].startsWith(k + '-'))[1];
    const file = join(dirname(require.resolve(`${pkg}/package.json`)), 'files', f[1]);
    if (!existsSync(file)) { fail(res, 404, 'no such font'); return true; }
    send(res, 200, readFileSync(file), 'font/woff2', { 'cache-control': 'public, max-age=86400' });
    return true;
  }

  const handle = (kind) => (req, res) => actors.run({ person: null }, async () => {
    const portHere = kind === 'local' && pub ? localPort : boundPort;
    try {
      const url = new URL(req.url, 'http://x');
      const method = req.method;
      // Spec 014 FR-1300: the model-key field exists on the local dashboard only. The public listener answers 404 to every request for it, in every mode,
      // before the door, the token or a session is looked at.
      if (kind === 'public' && (url.pathname === '/modelkey.js' || /^\/api\/model-key(\/|$)/.test(url.pathname))) return fail(res, 404, 'not found');
      // 1. Host: blocks DNS rebinding.
      if (!hostsOk(portHere, kind).includes(String(req.headers.host || '').toLowerCase())) return fail(res, 403, 'bad Host');
      // 2. Origin: if present it must be this server; a state change must carry it.
      const origin = req.headers.origin;
      if (origin !== undefined && !originsOk(portHere, kind).includes(origin)) return fail(res, 403, 'bad Origin');
      if (method !== 'GET' && method !== 'HEAD' && origin === undefined) return fail(res, 403, 'missing Origin');
      const p = url.pathname;

      // Spec 013 FR-1250: the fork. A request with the public origin's Host goes to the door and never reads the token; a local request
      // goes on, below, exactly as it always did.
      let person = null;
      if (door && kind === 'public') {
        res.isPublic = true;
        const g = await door.gate({ req, res, url, method, send, fail, readBody, serveFont });
        if (g.handled) return undefined;
        person = g.person;
        actors.getStore().person = person;
      }

      // Public, token-free: only the page script and the self-hosted fonts.
      if (method === 'GET' && p === '/modelkey.js') return send(res, 200, readFileSync(join(PUBLIC, 'modelkey.js')), 'text/javascript; charset=utf-8');
      for (const f of ['app.js', 'mobile.js', 'library.js', 'closed.js', 'connections.js', 'home.js']) if (method === 'GET' && p === `/${f}`) return send(res, 200, readFileSync(join(PUBLIC, f)), 'text/javascript; charset=utf-8');
      const f = /^\/fonts\/((?:inter|jetbrains-mono)-latin-(?:400|500|600|700)-normal\.woff2)$/.exec(p);
      if (method === 'GET' && f) {
        const pkg = Object.entries(FONT_PKGS).find(([k]) => f[1].startsWith(k + '-'))[1];
        const file = join(dirname(require.resolve(`${pkg}/package.json`)), 'files', f[1]);
        if (!existsSync(file)) return fail(res, 404, 'no such font');
        return send(res, 200, readFileSync(file), 'font/woff2', { 'cache-control': 'public, max-age=86400' });
      }

      // 3. Token on everything else: the header, or the same-origin cookie the page load sets. A token in the
      //    query is accepted only to open the page once, which then swaps it for the cookie.
      //    Cookies are not scoped by port, so another localhost service (or a second dashboard) sees this one and can
      //    set it: the name carries the port and only that name is read, and a value that does not match is simply
      //    not a credential (it never shadows a valid query token). The __Host- prefix would be the stricter fix, but
      //    it requires Secure, which plain-http loopback cannot use.
      const cookieName = `spec_token_${portHere}`;
      const cookie = (req.headers.cookie || '').split(/;\s*/).find((c) => c.startsWith(`${cookieName}=`))?.slice(cookieName.length + 1);
      const viaQuery = method === 'GET' && (p === '/' || p === '/home' || p === '/library' || p === '/connections' || p.startsWith('/s/')) ? url.searchParams.get('t') : null;
      const okHeader = req.headers['x-spec-token'] !== undefined && same(req.headers['x-spec-token'], token);
      const okCookie = cookie !== undefined && same(cookie, token);
      const okQuery = viaQuery !== null && same(viaQuery, token);
      if (!person && !okHeader && !okCookie && !okQuery) return fail(res, 401, 'missing or wrong token');

      const setCookie = okQuery && !okCookie ? { 'set-cookie': `${cookieName}=${token}; Path=/; HttpOnly; SameSite=Strict` } : {};
      // The spec page carries the spec's id, so the page can name it on every call and move its own address to /s/<id>.
      const specPage = (id) => send(res, 200, readFileSync(join(PUBLIC, 'index.html'), 'utf8').replace('</head>', `${id ? `<meta name="spec-id" content="${id}">\n` : ''}</head>`), 'text/html; charset=utf-8', setCookie);
      // FR-790: `/?t=` is still the single-spec address; `/` on its own is the All specs page.
      if (method === 'GET' && p === '/') {
        if (okQuery) return specPage(specIdFor(dir0));
        // Spec 019 FR-1800: a signed-in person on the public address lands on the tile home; the local address keeps the All specs page here (FR-790) and has the home at /home.
        return send(res, 200, readFileSync(join(PUBLIC, person ? 'home.html' : 'library.html'), 'utf8'), 'text/html; charset=utf-8', setCookie);
      }
      if (method === 'GET' && p === '/home') return send(res, 200, readFileSync(join(PUBLIC, 'home.html'), 'utf8'), 'text/html; charset=utf-8', setCookie);
      // `/library?t=<token>` opens the All specs page from a fresh browser (the token is swapped for the cookie, like `/?t=`).
      if (method === 'GET' && p === '/library') return send(res, 200, readFileSync(join(PUBLIC, 'library.html'), 'utf8'), 'text/html; charset=utf-8', setCookie);
      // Spec 009 FR-925: the Connections view. READ ONLY by design (FR-924): it shows each connection's state and nothing secret,
      // and it points at the terminal command for connecting, revoking and resetting. The page and its status are the only two
      // routes; no route here returns, exports, connects, revokes or resets a credential.
      if (method === 'GET' && p === '/connections') return send(res, 200, readFileSync(join(PUBLIC, 'connections.html'), 'utf8'), 'text/html; charset=utf-8', setCookie);
      if (method === 'GET' && p === '/api/connections') return send(res, 200, { connections: connectionStatuses(new ConnectionStore({ root: realRoot, env })) });
      // Spec 014 FR-1301, FR-1303: the model key, on the local dashboard only. Status (never the key), set, remove: POST with JSON, the token and the local Origin
      // (the checks above and the token check already ran). Nothing here returns the key, and nothing logs it.
      if (p === '/api/model-key' || p === '/api/model-key/remove') {
        const store = new ConnectionStore({ root: realRoot, env });
        if (method === 'GET' && p === '/api/model-key') return send(res, 200, modelKeyStatus(store));
        if (method === 'POST') {
          if (!/^application\/json/i.test(req.headers['content-type'] || '')) return fail(res, 415, 'content-type must be application/json');
          const body = await readBody(req);
          try {
            if (p === '/api/model-key') { saveModelKey(store, body); } else removeModelKey(store);
          } catch (e) {
            if (e instanceof ModelKeyError) return fail(res, 400, e.message);
            if (e instanceof StoreError) return fail(res, 409, e.message);
            throw e;
          }
          rebuildModel();
          return send(res, 200, modelKeyStatus(store));
        }
        return fail(res, 405, 'method not allowed');
      }
      const sp = /^\/s\/([^/]+)$/.exec(p);
      if (method === 'GET' && sp) {
        let sid = null; try { sid = decodeURIComponent(sp[1]); } catch { /* malformed: no such spec */ }
        const e = resolveSpecId(library(), sid);
        return e ? specPage(e.id) : fail(res, 404, 'no such spec');
      }
      // FR-791: a request names a spec only by an id this server looks up in its own list; roots come from the config alone.
      const specFor = () => {
        const sid = url.searchParams.get('s');
        if (sid === null) return dir0;
        const e = resolveSpecId(library(), sid);
        if (!e) throw Object.assign(new Error('no such spec'), { status: 404 });
        return e.dir;
      };
      if (method === 'GET' && p === '/api/specs') return send(res, 200, libraryView());
      if (method === 'GET' && p === '/api/view') return send(res, 200, await view(specFor()));
      // FR-741: the report files, written fresh from the record on each download (fixed names only, no paths).
      const rp = /^\/api\/report\/(architecture\.svg|stack\.md|build-prompt\.md|spec\.md)$/.exec(p);
      if (method === 'GET' && rp) {
        const rdir = specFor();
        const type = rp[1].endsWith('.svg') ? 'image/svg+xml' : 'text/markdown; charset=utf-8';
        let body;
        if (rp[1] === 'spec.md') body = readRegular(join(rdir, 'spec.md')); // the written spec, as the engine keeps it
        else {
          const { writeReport, reportDir } = await import('../discover/report.mjs');
          // a closed spec is a record: its report is served as it is, and only written when there is none yet
          if (!loadState(rdir).closed || !existsSync(join(rdir, 'report', rp[1]))) await serial(async () => { await writeReport(loadState(rdir), rdir); });
          body = readRegular(join(reportDir(rdir), rp[1]));
        }
        return send(res, 200, body, type, { 'content-disposition': `attachment; filename="${rp[1]}"`, 'content-security-policy': "default-src 'none'; style-src 'unsafe-inline'", 'x-content-type-options': 'nosniff' });
      }
      if (method === 'GET' && p === '/api/events') {
        specFor(); // an unknown id is a 404 before the stream opens
        res.writeHead(200, baseHeaders('text/event-stream; charset=utf-8', { connection: 'keep-alive' }));
        res.write(`retry: 2000\n\nevent: hello\ndata: ${version}\n\n`);
        const rec = { res, dir: specFor(), cookie: person ? cookieValue(req.headers.cookie) : null };
        ensureWatch(rec.dir);
        clients.add(rec);
        req.on('close', () => clients.delete(rec));
        return undefined;
      }
      // Spec 019 FR-1808/FR-1809/FR-1802: the routes the tile home adds. They sit behind the same door and token as /api/view (both checks ran above), and
      // `spec` names a spec only by an id this server lists or by the plain name of a folder under specs/ (never a path).
      if (method === 'GET' && (p === '/api/tests' || p === '/api/activity')) {
        const spec = specFrom({ param: url.searchParams.get('spec'), root: realRoot, dir0, listed: (id) => resolveSpecId(library(), id) });
        if (!spec) return fail(res, 404, 'no such spec');
        const repo = repoOf(config);
        const g = githubForTiles();
        // Cached per route, spec, repo and connection (see TileCache): a fresh answer costs no GitHub call, a stale one is served while one read refreshes it,
        // and identical requests that arrive together share one read. Without a connection key nothing is cached.
        const key = g.conn ? [p, spec.name, spec.dir, repo, g.conn].join('\u0000') : null;
        const cached = (fetch) => (key ? tileCache.route(key, fetch) : fetch().then((r) => r.value));
        const scoped = { cache: tileCache, scope: g.conn };
        if (p === '/api/tests') {
          if (!g.gh || !repo) return send(res, 200, { runs: [], reason: g.gh ? 'no repository is configured: list one in evidence_repos or tracker.repo' : g.reason });
          let out;
          try { out = await cached(async () => { const r = await testsRead({ gh: g.gh, repo, spec, ...scoped }); return { value: { runs: r.runs, reason: r.reason }, store: !r.reason }; }); } catch { return fail(res, 502, 'GitHub could not be read'); }
          return send(res, 200, out);
        }
        let out;
        try { out = await cached(async () => { const r = await activityOf({ gh: g.gh, repo, spec, reason: g.gh ? null : g.reason, ...scoped }); return { value: { entries: r.entries, reason: r.reason }, store: !!g.gh && !r.reason }; }); } catch { out = await activityOf({ gh: null, repo, spec, reason: 'the pull request events could not be read from GitHub' }); }
        return send(res, 200, { entries: out.entries, reason: out.reason });
      }
      if (p === '/api/layout') {
        // keyed by the signed-in identity only (spec 013 FR-1262): the request never says who it is
        const key = person ? `${person.kind}:${person.login}` : `local:${humanBase || ''}`;
        if (method === 'GET') return send(res, 200, layouts.get(key));
        if (method === 'PUT') {
          if (!/^application\/json/i.test(req.headers['content-type'] || '')) return fail(res, 415, 'content-type must be application/json');
          const v = validateLayout(await readBody(req));
          if (!v.ok) return fail(res, 400, v.why);
          if (!(await layouts.put(key, v.tiles))) return fail(res, 409, 'too many people have saved a layout on this dashboard');
          return send(res, 200, { tiles: v.tiles, saved: true });
        }
        return fail(res, 405, 'method not allowed');
      }
      const dir = specFor();
      const JSON_ONLY = () => (/^application\/json/i.test(req.headers['content-type'] || '') ? null : fail(res, 415, 'content-type must be application/json'));
      const NO_HUMAN = 'no human name: start with --as <name> or set human_name in spec.config.json';
      if (method === 'POST' && p === '/api/specs/new') {
        if (JSON_ONLY()) return undefined;
        if (!humanNow()) return fail(res, 400, NO_HUMAN);
        const body = await readBody(req);
        if (typeof body.idea !== 'string' || !body.idea.trim()) return fail(res, 400, 'idea is required: say what you want built');
        if (body.idea.length > 4000) return fail(res, 400, 'the idea is too long (4000 characters at most)');
        return send(res, 200, await postNewSpec(body));
      }
      if (method === 'POST') {
        // A spec of another root answers only when it was recorded under the mode this dashboard is configured for.
        if (dir !== dir0 && loadState(dir).answerMode !== (config.answer_mode || 'human')) return fail(res, 409, `refused: this spec was recorded with answer_mode=${loadState(dir).answerMode} but config is answer_mode=${config.answer_mode || 'human'}`);
        // FR-781: a closed spec takes no change; the message says who closed it and how to reopen it.
        if (['/api/answer', '/api/skip', '/api/chat', '/api/stakes', '/api/cut', '/api/kind', '/api/kinds', '/api/undo', '/api/done', '/api/review'].includes(p)) {
          const st = loadState(dir);
          if (st.closed) return fail(res, 409, new LockedError(st, 'be changed').message);
        }
        const verb = { '/api/close': 'close', '/api/reopen': 'reopen', '/api/archive': 'archive', '/api/unarchive': 'unarchive' }[p];
        if (verb) {
          if (JSON_ONLY()) return undefined;
          if (!humanNow()) return fail(res, 400, NO_HUMAN);
          await readBody(req);
          return send(res, 200, await postLifecycle(dir, verb));
        }
      }
      if (method === 'POST' && (p === '/api/review' || p === '/api/done')) {
        if (!/^application\/json/i.test(req.headers['content-type'] || '')) return fail(res, 415, 'content-type must be application/json');
        if (!humanNow()) return fail(res, 400, 'no human name: start with --as <name> or set human_name in spec.config.json');
        const body = await readBody(req);
        if (p === '/api/done') return send(res, 200, await postDone(dir));
        if (typeof body.kind !== 'string') return fail(res, 400, 'kind is required');
        return send(res, 200, await postReview(dir, body));
      }
      if (method === 'POST' && (p === '/api/stakes' || p === '/api/cut')) {
        if (!/^application\/json/i.test(req.headers['content-type'] || '')) return fail(res, 415, 'content-type must be application/json');
        if (!humanNow()) return fail(res, 400, 'no human name: start with --as <name> or set human_name in spec.config.json');
        const body = await readBody(req);
        if (p === '/api/stakes') return send(res, 200, await postStakes(dir, body));
        if (typeof body.id !== 'string') return fail(res, 400, 'id is required');
        return send(res, 200, await postCut(dir, body));
      }
      if (method === 'POST' && p === '/api/chat') {
        if (!/^application\/json/i.test(req.headers['content-type'] || '')) return fail(res, 415, 'content-type must be application/json');
        if (!humanNow()) return fail(res, 400, 'no human name: start with --as <name> or set human_name in spec.config.json');
        const body = await readBody(req);
        if (typeof body.text !== 'string' || !body.text.trim()) return fail(res, 400, 'text is required');
        return send(res, 200, await postChat(dir, body));
      }
      if (method === 'POST' && p === '/api/kind') {
        if (!/^application\/json/i.test(req.headers['content-type'] || '')) return fail(res, 415, 'content-type must be application/json');
        if (!humanNow()) return fail(res, 400, 'no human name: start with --as <name> or set human_name in spec.config.json');
        const body = await readBody(req);
        if (typeof body.id !== 'string' || typeof body.kind !== 'string') return fail(res, 400, 'id and kind are required');
        return send(res, 200, await postKind(dir, body));
      }
      if (method === 'POST' && p === '/api/kinds') {
        if (!/^application\/json/i.test(req.headers['content-type'] || '')) return fail(res, 415, 'content-type must be application/json');
        if (!humanNow()) return fail(res, 400, 'no human name: start with --as <name> or set human_name in spec.config.json');
        await readBody(req);
        return send(res, 200, await postKinds(dir));
      }
      if (method === 'POST' && p === '/api/undo') {
        if (!/^application\/json/i.test(req.headers['content-type'] || '')) return fail(res, 415, 'content-type must be application/json');
        if (!humanNow()) return fail(res, 400, 'no human name: start with --as <name> or set human_name in spec.config.json');
        const body = await readBody(req);
        if (body.to !== undefined && body.to !== null && !Number.isInteger(body.to)) return fail(res, 400, 'to must be a version number');
        return send(res, 200, await postUndo(dir, body));
      }
      if (method === 'POST' && (p === '/api/answer' || p === '/api/skip')) {
        if (!/^application\/json/i.test(req.headers['content-type'] || '')) return fail(res, 415, 'content-type must be application/json');
        const body = await readBody(req);
        if (typeof body.qid !== 'string') return fail(res, 400, 'qid is required');
        if (!humanNow()) return fail(res, 400, 'no human name: start with --as <name> or set human_name in spec.config.json');
        if (p === '/api/skip') return send(res, 200, await postSkip(dir, body));
        if (typeof body.input !== 'string') return fail(res, 400, 'input is required');
        return send(res, 200, await postAnswer(dir, body));
      }
      return fail(res, 404, 'not found');
    } catch (e) {
      return fail(res, e.status || 500, e.status ? e.message : 'server error');
    }
  });
  const server = http.createServer(handle(pub ? 'public' : 'local'));
  const localServer = pub ? http.createServer(handle('local')) : null;

  // FR-735: under systemd socket activation the listening socket arrives as fd 3 (LISTEN_FDS); serve on it.
  const inherited = Number(env.LISTEN_FDS) > 0 && (env.LISTEN_PID === undefined || env.LISTEN_PID === '' || Number(env.LISTEN_PID) === process.pid);
  await new Promise((ok, bad) => { server.once('error', bad); if (inherited) server.listen({ fd: 3 }, ok); else server.listen(port, '127.0.0.1', ok); });
  boundPort = server.address().port;
  if (localServer) { await new Promise((ok, bad) => { localServer.once('error', bad); localServer.listen(0, '127.0.0.1', ok); }); localPort = localServer.address().port; }
  const tokenPort = localServer ? localPort : boundPort;

  // Live: watch the spec folder, push to every page. One timer, no polling.
  // One watcher per spec folder that has a page open (started lazily), each with its own timer.
  ensureWatch(dir0);

  if (model) {
    try { await serial(async () => { const s = loadState(dir0); const a = await advance(s, dir0); if (a !== s) saveState(dir0, a); }); } catch { /* a model problem must not stop the dashboard */ }
  }

  const url = `http://127.0.0.1:${tokenPort}/?t=${token}`;
  // FR-736: idle_minutes > 0 closes the dashboard once no page is connected and no request has arrived for that long.
  const idleMs = Math.max(0, Number(config.dashboard && config.dashboard.idle_minutes) || 0) * 60000;
  let lastSeen = Date.now();
  let idleTimer = null;
  let closed = false;
  if (idleMs > 0) {
    server.on('request', () => { lastSeen = Date.now(); });
    if (localServer) localServer.on('request', () => { lastSeen = Date.now(); });
    idleTimer = setInterval(() => {
      if (clients.size > 0) { lastSeen = Date.now(); return; }
      if (Date.now() - lastSeen >= idleMs) { api.close().then(() => { if (onIdle) onIdle(); }); }
    }, Math.max(10, Math.min(5000, idleMs / 4)));
  }
  // Audit L3: an event stream that a session opened is closed when that session ends: a sign-out, the operator's revoke or remove or reset, expiry.
  let sseTimer = null;
  if (door) {
    const sweep = () => { for (const c of [...clients]) if (c.cookie && !door.stillValid(c.cookie)) { c.res.end(); clients.delete(c); } };
    door.hooks.onEnd = (cookie) => { for (const c of [...clients]) if (c.cookie === cookie) { c.res.end(); clients.delete(c); } };
    sseTimer = setInterval(sweep, Number(authOpts.sseCheckMs) || 2000);
    sseTimer.unref?.();
  }
  const api = {
    pendingSignins: () => (door ? door.signin.pendingCount() : 0),
    server, localServer, port: tokenPort, publicPort: boundPort, token, url, dir: dir0, statusCache,
    async close() {
      if (closed) return;
      closed = true;
      clearInterval(idleTimer);
      clearInterval(sseTimer);
      for (const w of watchers.values()) { clearTimeout(w.timer); w.w.close(); }
      for (const c of clients) c.res.end();
      server.closeAllConnections?.();
      await new Promise((r) => server.close(r));
      if (localServer) { localServer.closeAllConnections?.(); await new Promise((r) => localServer.close(r)); }
    },
  };
  return api;
}

// FR-737: with dashboard.persist_token the token survives restarts, so a bookmarked link keeps working. It lives
// OUTSIDE the working tree, in $XDG_STATE_HOME/spec-dashboard/<sha256(repo) first 16 hex>/token (~/.local/state
// fallback). It is opened O_NOFOLLOW and must be a regular file owned by us, mode exactly 0600, holding at least 32
// base64url characters; anything else is refused, never silently repaired. rotate deletes and recreates it.
const TOKEN_RE = /^[A-Za-z0-9_-]{32,}$/;
export const tokenPath = (realRoot, env = process.env) => join(stateDir(realRoot, env), 'token');
function dashboardToken(realRoot, persist, env, rotate) {
  if (!persist) return randomBytes(24).toString('base64url');
  const file = tokenPath(realRoot, env);
  mkdirSync(dirname(file), { recursive: true, mode: 0o700 });
  if (rotate) { try { unlinkSync(file); } catch (e) { if (e.code !== 'ENOENT') throw e; } }
  // Spec 013 FR-1261: the open-and-check rules live in src/auth/statefile.mjs, shared with the sign-in state files.
  const text = readChecked(file, 'dashboard token file');
  if (text !== null) {
    const t = text.trim();
    if (!TOKEN_RE.test(t)) throw new Error(`dashboard token file ${file} must hold at least 32 base64url characters; fix or delete it`);
    return t;
  }
  const t = randomBytes(24).toString('base64url');
  createPrivate(file, t + '\n');
  return t;
}
