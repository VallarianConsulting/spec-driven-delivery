// Spec 006 stage 3 — the live dashboard server (FR-660..FR-676).
// A local web server that can answer as a human is an attack surface, so:
// loopback only, a random port, a random token on every API call, an Origin
// and Host check on every request, paths pinned inside the repo, and the human
// identity comes from the server (--as or config), never from the request.
import http from 'node:http';
import { randomBytes, timingSafeEqual, createHash } from 'node:crypto';
import { readFileSync, realpathSync, existsSync, watch, writeFileSync, openSync, closeSync, fstatSync, fchmodSync, mkdirSync, unlinkSync, constants as fsc } from 'node:fs';
import { homedir } from 'node:os';
import { join, resolve, sep, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';
import { loadState, saveState as saveStateFile } from '../discover/store.mjs';
import { planIsFinal } from '../discover/stack.mjs';
import { writePlanFiles } from '../discover/plan-store.mjs';
import { applyAnswer, autoAnswer, ensureOptions, checkEvidenceRoots, skipQuestion, nextItem, approvalBlockers, approve, RefusalError, DEFAULT_BUDGET } from '../discover/v2.mjs';
import { draftArch, archView, stackRows } from './arch.mjs';
import { layoutDiagram } from './layout.mjs';
import { makeNotifier, emit } from '../discover/events.mjs';
import { basename } from 'node:path';
import { buildView } from './view.mjs';
import { setKind } from '../discover/shapes.mjs';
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

function budgetOf(config) {
  return {
    maxCalls: config.max_model_calls ?? DEFAULT_BUDGET.maxCalls,
    maxCostUsd: config.max_cost_usd ?? DEFAULT_BUDGET.maxCostUsd,
    pricing: { in: config.price_in_per_mtok ?? DEFAULT_BUDGET.pricing.in, out: config.price_out_per_mtok ?? DEFAULT_BUDGET.pricing.out },
  };
}

export async function startDashboard({ root, specDir, as = null, config = {}, env = process.env, model = null, port = (config.dashboard && Number(config.dashboard.port)) || 0, notifyTransports = {}, notifier = null, notifyWaitMs = 3000, onIdle = null, rotateToken = false } = {}) {
  const realRoot = realpathSync(root);
  const dir = realpathSync(specDir);
  if (!inside(realRoot, dir)) throw new Error(`the spec folder must be inside the repo (${realRoot})`);
  // Like the connector: the recorded answer_mode must match the configured one, or the dashboard will not run on this spec.
  const configured = config.answer_mode || 'human';
  const recorded = loadState(dir).answerMode;
  if (recorded !== configured) throw new Error(`refused: this spec was recorded with answer_mode=${recorded} but config is answer_mode=${configured}`);
  const evidenceRoots = checkEvidenceRoots(realRoot, config.evidence_roots); // FR-692
  const human = as || config.human_name || null;
  const token = dashboardToken(realRoot, config.dashboard && config.dashboard.persist_token, env, rotateToken);
  const clients = new Set();
  const notifyAbout = (event, payload) => emit(makeNotifier({ root: realRoot, transports: notifyTransports, notifier }), event, payload, notifyWaitMs);
  let archNote = null;
  let version = 0;
  let chain = Promise.resolve();
  const serial = (fn) => { const p = chain.then(fn, fn); chain = p.catch(() => {}); return p; };
  const layoutCache = new Map();

  // FR-732: an optional https origin a private proxy (e.g. tailscale serve) fronts the loopback server with,
  // so a person can watch from a phone. The token is still required; only that exact origin is added.
  const pub = (() => { const o = config.dashboard && config.dashboard.public_origin; if (!o) return null; const u = new URL(o); if (u.protocol !== 'https:') throw new Error('dashboard.public_origin must be https'); return u; })();
  const hostsOk = (p) => [`127.0.0.1:${p}`, `localhost:${p}`, ...(pub ? [pub.host] : [])];
  let boundPort = 0;
  const originsOk = () => [`http://127.0.0.1:${boundPort}`, `http://localhost:${boundPort}`, ...(pub ? [pub.origin] : [])];

  async function view() {
    const state = loadState(dir);
    const a0 = archView(dir, { hasModel: !!model, note: archNote });
    // FR-738/740: each box carries its contract card and the machine bound to its role, for tap-to-open.
    const a = { ...a0, components: a0.components.map((c) => ({ ...c, card: state.cards?.byId?.[c.id] || null, where: state.bindings?.[c.id] || null })) };
    const key = JSON.stringify([a.components.map((c) => [c.id, c.label]), a.edges]);
    if (!layoutCache.has(key)) { layoutCache.clear(); layoutCache.set(key, await layoutDiagram(a)); }
    a.layout = layoutCache.get(key);
    return buildView({ root: realRoot, dir, state, config, human, arch: a, rows: stackRows(dir, a), ephemeral: { version, hasModel: !!model } });
  }

  // After a human answer (or at start): let the evidence mode answer what it can prove.
  async function advance(state, dirName) {
    if (state.answerMode !== 'human' && model) {
      const r = await autoAnswer(state, model, budgetOf(config), { root: realRoot, evidenceRoots, save: (st) => saveState(dir, st) });
      state = r.state;
    }
    if (model) {
      // FR-682: the next question gets idea-specific options, once, cached in state.
      const item = nextItem(state);
      if (item.kind === 'question') state = (await ensureOptions(state, model, budgetOf(config), item.q.id)).state;
    }
    return state;
  }

  async function postAnswer({ qid, input }) {
    return serial(async () => {
      let state = loadState(dir);
      let after;
      try {
        after = applyAnswer(state, qid, input, { by: 'human' });
      } catch (e) {
        if (e instanceof RefusalError) { saveState(dir, e.state); await notifyAbout('approval-refused', { spec: basename(dir), blockers: [e.message] }); }
        throw Object.assign(e, { status: 400 });
      }
      after = { ...after, log: [...after.log, { ev: 'dashboard-answer', qid, by: 'human', name: human }] };
      after = { ...after, skipped: (after.skipped || []).filter((x) => x !== qid) };
      after = applyCoverage(after, qid, { by: 'human' }); // FR-724
      after = await advance(after);
      if (model && (after.reviews?.rerun || []).length) after = (await rerunReviews(after, { model, budget: budgetOf(config), dir, by: human })).state; // spec 007 B3
      const drafted = await draftArch({ state: after, dir, model, budget: budgetOf(config), qid });
      archNote = drafted.note;
      saveState(dir, drafted.state);
      await askNext(); // FR-723
      recordVersion(dir, { by: human, trigger: `answer ${qid}` }); // FR-716
      const item = nextItem(drafted.state);
      if (item.kind === 'question') await notifyAbout('question', { id: item.q.id, text: item.q.ask || item.q.id, spec: basename(dir) });
      return view();
    });
  }

  // FR-723: the spec model writes the next question from the graph and the written spec.
  async function askNext() {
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
  async function postReview({ kind }) {
    return serial(async () => {
      if (!reviewKind(kind)) throw Object.assign(new Error('unknown review kind'), { status: 400 });
      const r = await runReview(loadState(dir), kind, { model, budget: budgetOf(config), dir, by: human });
      saveState(dir, r.state);
      if (r.note) archNote = r.note;
      else { await askNext(); recordVersion(dir, { by: human, trigger: `review ${reviewKind(kind)}` }); }
      return view();
    });
  }

  // Spec 007 B3: change the stakes level (header). Same path as answering the first question, so the review rounds re-run.
  async function postStakes({ level }) {
    return serial(async () => {
      if (!STAKES.includes(level)) throw Object.assign(new Error(`stakes must be one of ${STAKES.join(', ')}`), { status: 400 });
      let st = loadState(dir);
      st = applyAnswer(st.askStakes || 'f-stakes' in st.answers ? st : { ...st, askStakes: true }, 'f-stakes', { internal: 'A', customer: 'B', sensitive: 'C' }[level], { by: 'human' });
      st = { ...st, log: [...st.log, { ev: 'dashboard-stakes', by: 'human', name: human, level }] };
      if (model && (st.reviews?.rerun || []).length) st = (await rerunReviews(st, { model, budget: budgetOf(config), dir, by: human })).state;
      saveState(dir, st);
      recordVersion(dir, { by: human, trigger: `stakes ${level}` });
      return view();
    });
  }

  // Spec 007 B4: accept or reject one cut the proportionality pass offered.
  async function postCut({ id, decision }) {
    return serial(async () => {
      let st;
      try { st = decideCut(loadState(dir), id, decision, human); } catch (e) { throw Object.assign(e, { status: 400 }); }
      saveState(dir, st);
      return view();
    });
  }

  // FR-729: the Done button, pressed by the named person: final suggestions, approve, draft the plan.
  async function postDone() {
    return serial(async () => {
      if (model) { try { saveState(dir, (await suggestReviews(loadState(dir), { model, budget: budgetOf(config), dir, force: true })).state); } catch { /* suggestions never block */ } }
      if (model) { try { const pr = await prepareForApproval(loadState(dir), { model, budget: budgetOf(config), dir }); saveState(dir, pr.state); } catch { /* the pass never blocks */ } }
      const st = loadState(dir);
      const r = approve(st, human);
      if (!r.approved) {
        saveState(dir, { ...st, log: [...st.log, { ev: 'done-refused', by: human, blockers: r.blockers.length }] });
        return { ...(await view()), doneRefused: r.blockers };
      }
      saveState(dir, r.state);
      recordVersion(dir, { by: human, trigger: 'done' });
      try {
        const p = await draftPlan(r.state, model, { budget: budgetOf(config) });
        saveState(dir, p.state);
        recordVersion(dir, { by: human, trigger: 'plan' });
      } catch (e) { archNote = `approved, but the plan was not drafted: ${e.message}`; }
      return view();
    });
  }

  async function postChat({ text }) {
    return serial(async () => {
      let r;
      try { r = await chatTurn(loadState(dir), { text, from: 'human', who: human, model, budget: budgetOf(config), dir }); } catch (e) { throw Object.assign(e, { status: 400 }); }
      saveState(dir, r.state);
      archNote = r.note;
      if (r.redraw) {
        const drafted = await draftArch({ state: loadState(dir), dir, model, budget: budgetOf(config), qid: 'chat' });
        archNote = drafted.note;
        saveState(dir, drafted.state);
      }
      await askNext(); // FR-723
      recordVersion(dir, { by: human, trigger: 'chat' }); // FR-716
      if (r.questionId) await notifyAbout('question', { id: r.questionId, text: r.questionId, spec: basename(dir) });
      return view();
    });
  }

  async function postUndo({ to = null }) {
    return serial(async () => {
      try { undoTo(dir, { to, by: human, save: (st) => saveState(dir, st) }); } catch (e) { throw Object.assign(e, { status: 400 }); }
      return view();
    });
  }

  async function postSkip({ qid }) {
    return serial(async () => {
      try { saveState(dir, skipQuestion(loadState(dir), qid, 'human', human)); } catch (e) { throw Object.assign(e, { status: 400 }); }
      return view();
    });
  }

  // Spec 007 B1: a person changes a box's kind; its checklist is asked afresh.
  async function postKind({ id, kind }) {
    return serial(async () => {
      try { saveState(dir, setKind(loadState(dir), id, kind, 'human')); } catch (e) { throw Object.assign(e, { status: 400 }); }
      recordVersion(dir, { by: human, trigger: `kind ${id}` });
      return view();
    });
  }

  const baseHeaders = (type, extra = {}) => ({
    'content-type': type, 'cache-control': 'no-store', 'x-content-type-options': 'nosniff', 'referrer-policy': 'no-referrer',
    'content-security-policy': "default-src 'none'; script-src 'self'; style-src 'self' 'unsafe-inline'; font-src 'self'; connect-src 'self'; img-src 'self' data:; base-uri 'none'; form-action 'none'; frame-ancestors 'none'",
    ...extra,
  });
  function send(res, status, body, type = 'application/json; charset=utf-8', extra = {}) {
    res.writeHead(status, baseHeaders(type, extra));
    res.end(typeof body === 'string' || Buffer.isBuffer(body) ? body : JSON.stringify(body));
  }
  const fail = (res, status, message) => send(res, status, { error: message });

  async function readBody(req) {
    let n = 0; const chunks = [];
    for await (const c of req) { n += c.length; if (n > MAX_BODY) throw Object.assign(new Error('request too large'), { status: 413 }); chunks.push(c); }
    try { return JSON.parse(Buffer.concat(chunks).toString('utf8') || '{}'); } catch { throw Object.assign(new Error('body is not JSON'), { status: 400 }); }
  }

  const server = http.createServer(async (req, res) => {
    try {
      const url = new URL(req.url, 'http://x');
      const method = req.method;
      // 1. Host: blocks DNS rebinding.
      if (!hostsOk(boundPort).includes(String(req.headers.host || '').toLowerCase())) return fail(res, 403, 'bad Host');
      // 2. Origin: if present it must be this server; a state change must carry it.
      const origin = req.headers.origin;
      if (origin !== undefined && !originsOk().includes(origin)) return fail(res, 403, 'bad Origin');
      if (method !== 'GET' && method !== 'HEAD' && origin === undefined) return fail(res, 403, 'missing Origin');
      const p = url.pathname;

      // Public, token-free: only the page script and the self-hosted fonts.
      if (method === 'GET' && p === '/app.js') return send(res, 200, readFileSync(join(PUBLIC, 'app.js')), 'text/javascript; charset=utf-8');
      if (method === 'GET' && p === '/mobile.js') return send(res, 200, readFileSync(join(PUBLIC, 'mobile.js')), 'text/javascript; charset=utf-8');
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
      const cookieName = `spec_token_${boundPort}`;
      const cookie = (req.headers.cookie || '').split(/;\s*/).find((c) => c.startsWith(`${cookieName}=`))?.slice(cookieName.length + 1);
      const viaQuery = method === 'GET' && p === '/' ? url.searchParams.get('t') : null;
      const okHeader = req.headers['x-spec-token'] !== undefined && same(req.headers['x-spec-token'], token);
      const okCookie = cookie !== undefined && same(cookie, token);
      const okQuery = viaQuery !== null && same(viaQuery, token);
      if (!okHeader && !okCookie && !okQuery) return fail(res, 401, 'missing or wrong token');

      if (method === 'GET' && p === '/') {
        const html = readFileSync(join(PUBLIC, 'index.html'), 'utf8');
        return send(res, 200, html, 'text/html; charset=utf-8', okQuery && !okCookie ? { 'set-cookie': `${cookieName}=${token}; Path=/; HttpOnly; SameSite=Strict` } : {});
      }
      if (method === 'GET' && p === '/api/view') return send(res, 200, await view());
      // FR-741: the report files, written fresh from the record on each download (fixed names only, no paths).
      const rp = /^\/api\/report\/(architecture\.svg|stack\.md|build-prompt\.md)$/.exec(p);
      if (method === 'GET' && rp) {
        const { writeReport } = await import('../discover/report.mjs');
        await serial(async () => { await writeReport(loadState(dir), dir); });
        const type = rp[1].endsWith('.svg') ? 'image/svg+xml' : 'text/markdown; charset=utf-8';
        const { reportDir } = await import('../discover/report.mjs');
        return send(res, 200, readFileSync(join(reportDir(dir), rp[1])), type, { 'content-disposition': `attachment; filename="${rp[1]}"`, 'content-security-policy': "default-src 'none'; style-src 'unsafe-inline'", 'x-content-type-options': 'nosniff' });
      }
      if (method === 'GET' && p === '/api/events') {
        res.writeHead(200, baseHeaders('text/event-stream; charset=utf-8', { connection: 'keep-alive' }));
        res.write(`retry: 2000\n\nevent: hello\ndata: ${version}\n\n`);
        clients.add(res);
        req.on('close', () => clients.delete(res));
        return undefined;
      }
      if (method === 'POST' && (p === '/api/review' || p === '/api/done')) {
        if (!/^application\/json/i.test(req.headers['content-type'] || '')) return fail(res, 415, 'content-type must be application/json');
        if (!human) return fail(res, 400, 'no human name: start with --as <name> or set human_name in spec.config.json');
        const body = await readBody(req);
        if (p === '/api/done') return send(res, 200, await postDone());
        if (typeof body.kind !== 'string') return fail(res, 400, 'kind is required');
        return send(res, 200, await postReview(body));
      }
      if (method === 'POST' && (p === '/api/stakes' || p === '/api/cut')) {
        if (!/^application\/json/i.test(req.headers['content-type'] || '')) return fail(res, 415, 'content-type must be application/json');
        if (!human) return fail(res, 400, 'no human name: start with --as <name> or set human_name in spec.config.json');
        const body = await readBody(req);
        if (p === '/api/stakes') return send(res, 200, await postStakes(body));
        if (typeof body.id !== 'string') return fail(res, 400, 'id is required');
        return send(res, 200, await postCut(body));
      }
      if (method === 'POST' && p === '/api/chat') {
        if (!/^application\/json/i.test(req.headers['content-type'] || '')) return fail(res, 415, 'content-type must be application/json');
        if (!human) return fail(res, 400, 'no human name: start with --as <name> or set human_name in spec.config.json');
        const body = await readBody(req);
        if (typeof body.text !== 'string' || !body.text.trim()) return fail(res, 400, 'text is required');
        return send(res, 200, await postChat(body));
      }
      if (method === 'POST' && p === '/api/kind') {
        if (!/^application\/json/i.test(req.headers['content-type'] || '')) return fail(res, 415, 'content-type must be application/json');
        if (!human) return fail(res, 400, 'no human name: start with --as <name> or set human_name in spec.config.json');
        const body = await readBody(req);
        if (typeof body.id !== 'string' || typeof body.kind !== 'string') return fail(res, 400, 'id and kind are required');
        return send(res, 200, await postKind(body));
      }
      if (method === 'POST' && p === '/api/undo') {
        if (!/^application\/json/i.test(req.headers['content-type'] || '')) return fail(res, 415, 'content-type must be application/json');
        if (!human) return fail(res, 400, 'no human name: start with --as <name> or set human_name in spec.config.json');
        const body = await readBody(req);
        if (body.to !== undefined && body.to !== null && !Number.isInteger(body.to)) return fail(res, 400, 'to must be a version number');
        return send(res, 200, await postUndo(body));
      }
      if (method === 'POST' && (p === '/api/answer' || p === '/api/skip')) {
        if (!/^application\/json/i.test(req.headers['content-type'] || '')) return fail(res, 415, 'content-type must be application/json');
        const body = await readBody(req);
        if (typeof body.qid !== 'string') return fail(res, 400, 'qid is required');
        if (!human) return fail(res, 400, 'no human name: start with --as <name> or set human_name in spec.config.json');
        if (p === '/api/skip') return send(res, 200, await postSkip(body));
        if (typeof body.input !== 'string') return fail(res, 400, 'input is required');
        return send(res, 200, await postAnswer(body));
      }
      return fail(res, 404, 'not found');
    } catch (e) {
      return fail(res, e.status || 500, e.status ? e.message : 'server error');
    }
  });

  // FR-735: under systemd socket activation the listening socket arrives as fd 3 (LISTEN_FDS); serve on it.
  const inherited = Number(env.LISTEN_FDS) > 0 && (env.LISTEN_PID === undefined || env.LISTEN_PID === '' || Number(env.LISTEN_PID) === process.pid);
  await new Promise((ok, bad) => { server.once('error', bad); if (inherited) server.listen({ fd: 3 }, ok); else server.listen(port, '127.0.0.1', ok); });
  boundPort = server.address().port;

  // Live: watch the spec folder, push to every page. One timer, no polling.
  let timer = null;
  const watcher = watch(dir, () => {
    clearTimeout(timer);
    timer = setTimeout(() => {
      version += 1;
      for (const c of clients) c.write(`event: update\ndata: ${version}\n\n`);
    }, 60);
  });

  if (model) {
    try { await serial(async () => { const s = loadState(dir); const a = await advance(s); if (a !== s) saveState(dir, a); }); } catch { /* a model problem must not stop the dashboard */ }
  }

  const url = `http://127.0.0.1:${boundPort}/?t=${token}`;
  // FR-736: idle_minutes > 0 closes the dashboard once no page is connected and no request has arrived for that long.
  const idleMs = Math.max(0, Number(config.dashboard && config.dashboard.idle_minutes) || 0) * 60000;
  let lastSeen = Date.now();
  let idleTimer = null;
  let closed = false;
  if (idleMs > 0) {
    server.on('request', () => { lastSeen = Date.now(); });
    idleTimer = setInterval(() => {
      if (clients.size > 0) { lastSeen = Date.now(); return; }
      if (Date.now() - lastSeen >= idleMs) { api.close().then(() => { if (onIdle) onIdle(); }); }
    }, Math.max(10, Math.min(5000, idleMs / 4)));
  }
  const api = {
    server, port: boundPort, token, url, dir,
    async close() {
      if (closed) return;
      closed = true;
      clearInterval(idleTimer);
      clearTimeout(timer);
      watcher.close();
      for (const c of clients) c.end();
      server.closeAllConnections?.();
      await new Promise((r) => server.close(r));
    },
  };
  return api;
}

// FR-737: with dashboard.persist_token the token survives restarts, so a bookmarked link keeps working. It lives
// OUTSIDE the working tree, in $XDG_STATE_HOME/spec-dashboard/<sha256(repo) first 16 hex>/token (~/.local/state
// fallback). It is opened O_NOFOLLOW and must be a regular file owned by us, mode exactly 0600, holding at least 32
// base64url characters; anything else is refused, never silently repaired. rotate deletes and recreates it.
const TOKEN_RE = /^[A-Za-z0-9_-]{32,}$/;
export function tokenPath(realRoot, env = process.env) {
  const base = env.XDG_STATE_HOME || join(homedir(), '.local', 'state');
  return join(base, 'spec-dashboard', createHash('sha256').update(realRoot).digest('hex').slice(0, 16), 'token');
}
function dashboardToken(realRoot, persist, env, rotate) {
  if (!persist) return randomBytes(24).toString('base64url');
  const file = tokenPath(realRoot, env);
  mkdirSync(dirname(file), { recursive: true, mode: 0o700 });
  if (rotate) { try { unlinkSync(file); } catch (e) { if (e.code !== 'ENOENT') throw e; } }
  let fd;
  try { fd = openSync(file, fsc.O_RDONLY | fsc.O_NOFOLLOW); } catch (e) {
    if (e.code === 'ELOOP') throw new Error(`dashboard token file ${file} is a symlink; refusing to use it`);
    if (e.code !== 'ENOENT') throw e;
  }
  if (fd !== undefined) {
    try {
      const st = fstatSync(fd);
      if (!st.isFile()) throw new Error(`dashboard token file ${file} is not a regular file`);
      if (typeof process.getuid === 'function' && st.uid !== process.getuid()) throw new Error(`dashboard token file ${file} is owned by uid ${st.uid}, not this user; refusing to use it`);
      if ((st.mode & 0o777) !== 0o600) throw new Error(`dashboard token file ${file} has mode ${(st.mode & 0o777).toString(8)}, must be exactly 0600; fix or delete it`);
      const t = readFileSync(fd, 'utf8').trim();
      if (!TOKEN_RE.test(t)) throw new Error(`dashboard token file ${file} must hold at least 32 base64url characters; fix or delete it`);
      return t;
    } finally { closeSync(fd); }
  }
  const t = randomBytes(24).toString('base64url');
  const w = openSync(file, fsc.O_WRONLY | fsc.O_CREAT | fsc.O_EXCL | fsc.O_NOFOLLOW, 0o600);
  try { fchmodSync(w, 0o600); writeFileSync(w, t + '\n'); } finally { closeSync(w); }
  return t;
}
