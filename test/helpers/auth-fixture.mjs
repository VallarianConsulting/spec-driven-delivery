// Shared by the sign-in tests (spec 013): a dashboard with a public origin and its own state folder, a request helper that
// speaks as the public address or as the local one, and a stand-in GitHub the sign-in talks to.
import { mkdtempSync, mkdirSync, rmSync, readFileSync, existsSync, readdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { startDashboard } from '../../src/dashboard/server.mjs';
import { startGitHub } from './github-standin.mjs';
import { makeRepo, req } from './dash-fixture.mjs';
import { stateDir } from '../../src/auth/statefile.mjs';
import { JsonStateFile } from '../../src/auth/statefile.mjs';
import { startTlsProxy } from './https-proxy.mjs';

export const PUB = 'https://box.tailnet.ts.net:8448';
export const PUB_HOST = 'box.tailnet.ts.net:8448';

/** Everything one sign-in test needs. `close()` stops what was started and removes the folders. */
export async function startAuth({ config = {}, env = {}, as = 'Operator', github = true, now, notice, model = null, authExtra = null, tls = false, realClock = false, githubInterval } = {}) {
  const repo = makeRepo();
  const state = mkdtempSync(join(tmpdir(), 'auth-state-'));
  const G = github ? await startGitHub(githubInterval ? { interval: githubInterval } : {}) : null;
  // `tls`: a real https front on a loopback port, and the public origin is its address (a browser can then really visit it)
  const proxy = tls ? await startTlsProxy() : null;
  const origin = proxy ? proxy.origin : PUB;
  const originHost = proxy ? proxy.hostHeader : PUB_HOST;
  const fullEnv = { XDG_STATE_HOME: state, ...env };
  const clock = { t: Date.parse('2026-12-17T12:00:00Z') };
  const notices = [];
  const boot = () => startDashboard({
    root: repo.root, specDir: repo.dir, as, env: fullEnv, model,
    config: { human_name: undefined, ...config, dashboard: { public_origin: origin, ...(config.dashboard || {}) } },
    auth: { fetch: globalThis.fetch, endpoints: G ? G.endpoints : undefined, now: now || (realClock ? () => Date.now() : () => clock.t), ...(authExtra || {}) },
    notice: notice || ((s) => notices.push(s)),
  });
  const d0 = await boot();
  if (proxy) proxy.target(d0.publicPort);
  const dir = stateDir(repo.root, fullEnv);
  if (G) { G.users.ada = { id: 10, login: 'ada', name: 'Ada Lovelace' }; G.users.bob = { id: 11, login: 'bob', name: null }; G.users.mallory = { id: 12, login: 'mallory', name: 'Mal' }; }
  const binds = { n: 0, map: new Map(), client: new Map() };
  const responses = []; // every response the test has seen, for the no-secrets search
  const note = (via, path, method) => (r) => { responses.push({ via, path, method, status: r.status, headers: r.headers, text: r.text }); return r; };
  const cookieOf = (res) => { const raw = res.headers['set-cookie']; const c = Array.isArray(raw) ? raw : raw ? [raw] : []; return c.find((x) => x.startsWith('__Host-spec_session=')) || null; };
  const api = {
    d: d0, G, proxy, responses, PUB: origin, PUB_HOST: originHost, repo, state, dir, clock, notices, env: fullEnv,
    /** A request as the public address, optionally with a session cookie value. */
    pub: (path, { method = 'GET', session, headers = {}, body = null, origin: org = origin } = {}) => req(api.d.publicPort, {
      method, path, body,
      headers: { host: originHost, ...(method !== 'GET' ? { ...(org === null ? {} : { origin: org }), 'content-type': 'application/json' } : {}), ...(session ? { cookie: `__Host-spec_session=${session}` } : {}), ...headers },
    }),
    /** A request as the local address, with the token. */
    local: (path, { method = 'GET', headers = {}, body = null, token = true } = {}) => req(api.d.port, {
      method, path, body,
      headers: { ...(token ? { 'x-spec-token': api.d.token } : {}), ...(method !== 'GET' ? { origin: `http://127.0.0.1:${api.d.port}`, 'content-type': 'application/json' } : {}), ...headers },
    }),
    cookieOf,
    /** Start a GitHub sign-in as the browser would; returns the body. */
    // Each call comes from a client of its own (a forwarded address), as separate people would; `client` names one. The binding cookie the server
    // sets is kept, per sign-in id, and sent with the polls of that id, as the browser that started it would.
    start: async ({ client } = {}) => {
      binds.n += 1;
      const xff = client || `10.1.${binds.n >> 8}.${binds.n & 255}`;
      const r = await api.pub('/api/signin/start', { method: 'POST', body: {}, headers: { 'x-forwarded-for': xff } });
      const c = [].concat(r.headers['set-cookie'] || []).find((x) => x.startsWith('__Host-spec_signin='));
      if (r.status === 200 && c) { binds.map.set(r.json().signinId, c.split(';')[0].slice('__Host-spec_signin='.length)); binds.client.set(r.json().signinId, xff); }
      return r;
    },
    /** The person at github.com types the code of the newest device flow: this approves it for `user`. */
    approve: (user) => { const codes = [...G.devices.keys()]; const dc = codes[codes.length - 1]; G.devices.get(dc).user = user; G.devices.get(dc).approved = true; return dc; },
    /** A poll, a person-sized moment after the last one (GitHub's interval is five seconds); `advance: 0` polls at once. */
    poll: (signinId, { advance = 5100, bind } = {}) => { api.clock.t += advance; const b = bind === undefined ? binds.map.get(signinId) : bind; return api.pub('/api/signin/poll', { method: 'POST', body: { signinId }, headers: { 'x-forwarded-for': binds.client.get(signinId) || '10.1.0.0', ...(b ? { cookie: `__Host-spec_signin=${b}` } : {}) } }); },
    /** The whole sign-in for a person who is allowed: start, approve at GitHub, poll. Returns the poll response and the session value. */
    signIn: async (user) => { const s = (await api.start()).json(); api.approve(user); const r = await api.poll(s.signinId); return { start: s, res: r, session: api.sessionValue(r) }; },
    sessionValue: (res) => { const c = cookieOf(res); return c ? c.split(';')[0].slice('__Host-spec_session='.length) : null; },
    file: (name) => new JsonStateFile(join(dir, name), { empty: () => ({}) }),
    files: () => (existsSync(dir) ? readdirSync(dir).sort() : []),
    text: (name) => readFileSync(join(dir, name), 'utf8'),
    /** Stop the dashboard and start it again on the same repo and state folder: what a restart is. */
    restart: async () => { await api.d.close(); api.d = await boot(); if (proxy) proxy.target(api.d.publicPort); return api.d; },
    close: async () => { await api.d.close(); if (proxy) await proxy.close(); if (G) await G.close(); rmSync(repo.root, { recursive: true, force: true }); rmSync(state, { recursive: true, force: true }); },
  };
  // record what comes back
  const rawPub = api.pub; const rawLocal = api.local;
  api.pub = (path, o = {}) => rawPub(path, o).then(note('pub', path, o.method || 'GET'));
  api.local = (path, o = {}) => rawLocal(path, o).then(note('local', path, o.method || 'GET'));
  return api;
}
