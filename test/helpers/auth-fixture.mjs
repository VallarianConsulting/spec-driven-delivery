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

export const PUB = 'https://box.tailnet.ts.net:8448';
export const PUB_HOST = 'box.tailnet.ts.net:8448';

/** Everything one sign-in test needs. `close()` stops what was started and removes the folders. */
export async function startAuth({ config = {}, env = {}, as = 'Operator', github = true, now, notice, model = null } = {}) {
  const repo = makeRepo();
  const state = mkdtempSync(join(tmpdir(), 'auth-state-'));
  const G = github ? await startGitHub() : null;
  const fullEnv = { XDG_STATE_HOME: state, ...env };
  const clock = { t: Date.parse('2026-12-17T12:00:00Z') };
  const notices = [];
  const d = await startDashboard({
    root: repo.root, specDir: repo.dir, as, env: fullEnv, model,
    config: { human_name: undefined, ...config, dashboard: { public_origin: PUB, ...(config.dashboard || {}) } },
    auth: { fetch: globalThis.fetch, endpoints: G ? G.endpoints : undefined, now: now || (() => clock.t) },
    notice: notice || ((s) => notices.push(s)),
  });
  const dir = stateDir(repo.root, fullEnv);
  const cookieOf = (res) => { const raw = res.headers['set-cookie']; const c = Array.isArray(raw) ? raw : raw ? [raw] : []; return c.find((x) => x.startsWith('__Host-spec_session=')) || null; };
  const api = {
    d, G, repo, state, dir, clock, notices, env: fullEnv,
    /** A request as the public address, optionally with a session cookie value. */
    pub: (path, { method = 'GET', session, headers = {}, body = null, origin = PUB } = {}) => req(d.port, {
      method, path, body,
      headers: { host: PUB_HOST, ...(method !== 'GET' ? { origin, 'content-type': 'application/json' } : {}), ...(session ? { cookie: `__Host-spec_session=${session}` } : {}), ...headers },
    }),
    /** A request as the local address, with the token. */
    local: (path, { method = 'GET', headers = {}, body = null, token = true } = {}) => req(d.port, {
      method, path, body,
      headers: { ...(token ? { 'x-spec-token': d.token } : {}), ...(method !== 'GET' ? { origin: `http://127.0.0.1:${d.port}`, 'content-type': 'application/json' } : {}), ...headers },
    }),
    cookieOf,
    sessionValue: (res) => { const c = cookieOf(res); return c ? c.split(';')[0].slice('__Host-spec_session='.length) : null; },
    file: (name) => new JsonStateFile(join(dir, name), { empty: () => ({}) }),
    files: () => (existsSync(dir) ? readdirSync(dir).sort() : []),
    text: (name) => readFileSync(join(dir, name), 'utf8'),
    close: async () => { await d.close(); if (G) await G.close(); rmSync(repo.root, { recursive: true, force: true }); rmSync(state, { recursive: true, force: true }); },
  };
  return api;
}
