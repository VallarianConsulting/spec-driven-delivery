// Spec 013 FR-1250, FR-1264, FR-1272: the door of the PUBLIC address. A request that arrives with the Host of dashboard.public_origin needs a
// session; the dashboard token is never read on it. The door answers every public request itself or lets it through with `person` set.
// A local request never reaches this file (src/dashboard/server.mjs forks on the host before calling it), so the local code is untouched.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { stateDir, JsonStateFile, StateFileError, dirProblem } from './statefile.mjs';
import { Sessions, cookieValue } from './sessions.mjs';
import { AccessList } from './access.mjs';
import { AuthLog } from './log.mjs';
import { createGithubSignin, bindCookie, clearedBind, bindValue } from './signin-github.mjs';
import { sessionCookie, clearedCookie } from './sessions.mjs';
import { createWebSignin, oauthCookie, clearedOauth, CALLBACK_PATH } from './signin-web.mjs';
import { Links } from './link.mjs';

const LOOPBACK = ['127.0.0.1', '::1', '::ffff:127.0.0.1'];
/**
 * Who a request is, for the limits and the log. The socket's peer, unless the peer is a proxy we trust (the loopback, or an address the operator listed in
 * SPEC_DASHBOARD_TRUSTED_PROXIES): then the LAST X-Forwarded-For entry, the one that proxy itself added. The first entry is what the client wrote, so
 * it is never used (audit L1).
 */
export function clientKeyOf(req, trusted = []) {
  const peer = (req.socket && req.socket.remoteAddress) || 'unknown';
  if (!LOOPBACK.includes(peer) && !trusted.includes(peer)) return peer;
  const parts = String(req.headers['x-forwarded-for'] || '').split(',').map((x) => x.trim()).filter(Boolean);
  return (parts.length ? parts[parts.length - 1] : peer).slice(0, 64);
}
const escapeHtml = (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

export function createDoor({ publicDir, pub, realRoot, env = process.env, config = {}, notice = () => {}, now = () => Date.now(), fetch, endpoints, tokenOnPublic = false }) {
  const dir = stateDir(realRoot, env);
  const cfg = (config.dashboard && config.dashboard.auth) || {};
  const sessions = new Sessions(dir, { now, idleHours: cfg.idle_hours, maxDays: cfg.max_days });
  const access = new AccessList(dir, { now });
  const links = new Links(dir, { now });
  const log = new AuthLog(dir, { now });
  const trusted = String(env.SPEC_DASHBOARD_TRUSTED_PROXIES || '').split(',').map((x) => x.trim()).filter(Boolean);
  const operator = (config && config.human_name) || null;
  const signin = createGithubSignin({ access, sessions, log, config, now, fetch, endpoints, operator });
  // Spec 013 FR-1279..FR-1285: the web redirect. The secret is read from the environment at the time of use and goes nowhere but the token request.
  const web = createWebSignin({ access, sessions, log, config, env, pub, now, fetch, endpoints, operator });
  const html = () => readFileSync(join(publicDir, 'signin.html'));
  // The sign-in page with one plain sentence in it (in the markup, so it shows with script off; the page's script also reads the meta tag).
  const pageWith = (message) => html().toString('utf8')
    .replace('</head>', `<meta name="signin-message" content="${escapeHtml(message)}">\n</head>`)
    .replace('</h1>', `</h1><p class="say bad" role="alert" data-testid="signin-web-message">${escapeHtml(message)}</p>`);
  const js = () => readFileSync(join(publicDir, 'signin.js'));

  // FR-1272: every sign-in file is checked on every public request; one that fails the rules closes the whole public side.
  const stateProblem = () => { try { const dp = dirProblem(dir); if (dp) return dp; access.file.read(); sessions.file.read(); links.all(); return null; } catch (e) { if (e instanceof StateFileError) return e; throw e; } };

  /**
   * @returns {Promise<{handled: true} | {handled: false, person: object}>}
   */
  async function gate({ req, res, url, method, send, fail, serveFont, readBody }) {
    const p = url.pathname;
    const isApi = p.startsWith('/api/');
    // Every request that changes anything must come from the public address itself, and no other (FR-1264).
    if (method !== 'GET' && method !== 'HEAD' && req.headers.origin !== pub.origin) { fail(res, 403, 'bad Origin'); return { handled: true }; }
    const problem = stateProblem();
    if (problem) {
      if (isApi) fail(res, 503, problem.message);
      else send(res, 503, `<!doctype html><meta charset="utf-8"><title>Sign-in is closed</title><body style="font:15px system-ui;max-width:40em;margin:2em auto;padding:0 1em"><p>${escapeHtml(problem.message)}</p>`, 'text/html; charset=utf-8');
      return { handled: true };
    }
    if (method === 'GET' && p === '/signin.html') { send(res, 200, html(), 'text/html; charset=utf-8'); return { handled: true }; }
    if (method === 'GET' && p === '/signin.js') { send(res, 200, js(), 'text/javascript; charset=utf-8'); return { handled: true }; }
    if (method === 'GET' && serveFont(res, p)) return { handled: true };

    // FR-1279/FR-1280: the web sign-in. Both are GETs a browser makes by following a link and by being sent back from GitHub.
    if (method === 'GET' && p === '/auth/github') {
      const r = web.begin(clientKeyOf(req, trusted));
      if (r.http === 302) send(res, 302, '', 'text/plain; charset=utf-8', { location: r.location, 'set-cookie': r.cookie });
      else send(res, r.http, pageWith(r.message), 'text/html; charset=utf-8');
      return { handled: true };
    }
    if (method === 'GET' && p === CALLBACK_PATH) {
      const r = await web.callback(url.searchParams, req.headers.cookie, clientKeyOf(req, trusted));
      if (r.http === 302) send(res, 302, '', 'text/plain; charset=utf-8', { location: '/home', 'set-cookie': [sessionCookie(r.session), clearedOauth()] });
      else send(res, r.http, pageWith(r.message), 'text/html; charset=utf-8', { 'set-cookie': clearedOauth() });
      return { handled: true };
    }

    // FR-1268: opening a link shows who it signs in as and uses NOTHING up; only the POST below makes the session.
    const lk = /^\/signin\/link\/([^/]+)$/.exec(p);
    if ((method === 'GET' || method === 'HEAD') && lk) {
      let code = ''; try { code = decodeURIComponent(lk[1]); } catch { /* not a code */ }
      const who = links.peek(code);
      const page = who ? html().toString('utf8').replace('</head>', `<meta name="link-name" content="${escapeHtml(who.name)}">\n</head>`) : html();
      send(res, 200, page, 'text/html; charset=utf-8');
      return { handled: true };
    }
    // The routes a person with no session may call: the sign-in itself.
    const jsonOnly = () => (/^application\/json/i.test(req.headers['content-type'] || '') ? true : (fail(res, 415, 'content-type must be application/json'), false));
    if (method === 'GET' && p === '/api/signin/status') { send(res, 200, { nobodySetUp: access.isEmpty(), operator, webSignin: web.configured() }); return { handled: true }; }
    if (method === 'POST' && p === '/api/signin/start') {
      if (!jsonOnly()) return { handled: true };
      await readBody(req);
      const client = clientKeyOf(req, trusted);
      // Only a valid SESSION is a returning person (audit M4): a binding cookie is free to anyone who starts once, so it earns no budget.
      const returning = !!sessions.check(cookieValue(req.headers.cookie));
      const r = await signin.start(client, { returning, bind: bindValue(req.headers.cookie) });
      send(res, r.http, r.body, 'application/json; charset=utf-8', { ...(r.retryAfter ? { 'retry-after': String(r.retryAfter) } : {}), ...(r.bind ? { 'set-cookie': bindCookie(r.bind) } : {}) });
      return { handled: true };
    }
    if (method === 'POST' && p === '/api/signin/link') {
      if (!jsonOnly()) return { handled: true };
      const body = await readBody(req);
      const got = await links.consume(body.code);
      if (!got) { log.append('link refused', 'not valid, used or expired'); send(res, 410, { status: 'invalid', message: 'This link has expired or was already used. Ask the person who runs this dashboard for a new one.' }); return { handled: true }; }
      const client = clientKeyOf(req, trusted);
      const made = await sessions.create({ login: got.name, kind: 'link', client });
      log.append('link used', `${got.name} from ${client}`);
      send(res, 200, { status: 'ok' }, 'application/json; charset=utf-8', { 'set-cookie': sessionCookie(made.value) });
      return { handled: true };
    }
    if (method === 'POST' && p === '/api/signin/poll') {
      if (!jsonOnly()) return { handled: true };
      const body = await readBody(req);
      const r = await signin.poll(body.signinId, bindValue(req.headers.cookie), clientKeyOf(req, trusted));
      send(res, r.http, r.body, 'application/json; charset=utf-8', r.session ? { 'set-cookie': [sessionCookie(r.session), clearedBind()] } : {});
      return { handled: true };
    }

    const cookie = cookieValue(req.headers.cookie);
    const auth = await sessions.authenticate(cookie);
    // A person taken off the list is out at once, even if the operator only edited the list and did not end their sessions (FR-1263).
    if (auth && auth.person && auth.person.kind === 'github' && !access.find(auth.person.login)) { await sessions.end(cookie); log.append('session ended', `${auth.person.login} (no longer on the list)`); auth.person = null; }
    if (auth && auth.person) {
      if (method === 'POST' && p === '/api/signout') {
        await readBody(req);
        await sessions.end(cookie);
        log.append('sign-out', auth.person.login);
        if (hooks.onEnd) hooks.onEnd(cookie);
        send(res, 200, { status: 'signed out' }, 'application/json; charset=utf-8', { 'set-cookie': clearedCookie() });
        return { handled: true };
      }
      // What a signed-in person's pages need: who they are, and the small script that shows it and offers Sign out (public pages only).
      if (method === 'GET' && p === '/api/whoami') { send(res, 200, { signedIn: { name: auth.person.name, display: auth.person.display, kind: auth.person.kind } }); return { handled: true }; }
      if (method === 'GET' && p === '/signout.js') { send(res, 200, readFileSync(join(publicDir, 'signout.js')), 'text/javascript; charset=utf-8'); return { handled: true }; }
      return { handled: false, person: auth.person };
    }
    if (auth && auth.expired) log.append('session expired', `${auth.login} (${auth.expired})`);

    // The one weaker mode (FR-1271): the operator, in the environment, has said the token is the control on this network. The state files were
    // checked above, so a damaged one still closes this side; everything else is the token's own checks, in server.mjs.
    if (tokenOnPublic) return { handled: false, person: null };
    // No session: the sign-in page for a page, 401 for the API, the same whether or not the path exists.
    if (isApi || (method !== 'GET' && method !== 'HEAD')) { fail(res, 401, 'sign in required'); return { handled: true }; }
    send(res, 200, html(), 'text/html; charset=utf-8');
    return { handled: true };
  }
  // Audit L3: is this session cookie still good, for the event streams that stay open? Read only.
  const stillValid = (cookie) => {
    try {
      if (stateProblem()) return false;
      const person = sessions.check(cookie);
      return !!person && (person.kind !== 'github' || !!access.find(person.login));
    } catch { return false; }
  };
  const hooks = { onEnd: null };
  return { gate, signin, web, stillValid, hooks, dir, sessions, access, links, log, now, stateProblem };
}
