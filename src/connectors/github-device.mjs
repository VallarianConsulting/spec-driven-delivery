// Spec 009 FR-950: connect to GitHub as the one GitHub App Vallarian publishes, with the DEVICE flow: the tool holds no client
// secret and no private key, and needs no callback address. The person types a short code at github.com/login/device.
import { GITHUB_CLIENT_ID, GITHUB_ENDPOINTS, GITHUB_ACCESS_HOURS, GITHUB_REFRESH_MONTHS } from './constants.mjs';
import { ConnectError } from './linear-oauth.mjs';

const form = (o) => new URLSearchParams(o).toString();
const sleepDefault = (ms) => new Promise((r) => setTimeout(r, ms));
export const DEVICE_GRANT = 'urn:ietf:params:oauth:grant-type:device_code';

// GitHub answers its sign-in endpoints with HTTP 200 and an `error` field. Only a fixed error code is ever shown, never a body.
export async function githubForm(fetchFn, url, params, what) {
  let res;
  try { res = await fetchFn(url, { method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded', accept: 'application/json' }, body: form(params) }); } catch (e) {
    throw Object.assign(new ConnectError(`${what} could not reach GitHub (${e.cause?.code || e.code || 'network error'})`, 'unreachable'), { transient: true, ambiguous: true });
  }
  const j = await res.json().catch(() => null);
  if (res.status >= 500) throw Object.assign(new ConnectError(`${what} failed (GitHub answered HTTP ${res.status})`, `http_${res.status}`), { transient: true, ambiguous: true, status: res.status });
  if (!j) throw Object.assign(new ConnectError(`${what} failed (HTTP ${res.status})`, `http_${res.status}`), { status: res.status });
  return j;
}
const code = (j) => (typeof j.error === 'string' && /^[a-z_]{1,40}$/.test(j.error) ? j.error : 'error');

export async function startDevice({ clientId, fetch: fetchFn, endpoints = GITHUB_ENDPOINTS }) {
  const j = await githubForm(fetchFn, endpoints.device, { client_id: clientId }, 'asking GitHub for a sign-in code');
  if (j.error) {
    if (code(j) === 'device_flow_disabled') throw new ConnectError('GitHub says the device flow is not enabled for this GitHub App: the App owner has to turn on "Enable Device Flow" in the App settings. Nothing was stored.', 'device_flow_disabled');
    if (code(j) === 'incorrect_client_credentials') throw new ConnectError('GitHub does not know this client id: check connectors.github.client_id in spec.config.json. Nothing was stored.', 'bad_client');
    throw new ConnectError(`asking GitHub for a sign-in code failed (${code(j)})`, code(j));
  }
  if (!j.device_code || !j.user_code) throw new ConnectError('GitHub did not give a sign-in code (it did not answer as the device flow does): nothing was stored', 'no_device_code');
  return { deviceCode: j.device_code, userCode: j.user_code, verificationUri: j.verification_uri, expiresIn: Number(j.expires_in) || 900, interval: Number(j.interval) || 5 };
}

/** Poll until the person has entered the code. Honours `interval` and `slow_down`; stops when the code expires or is refused. */
export async function pollDevice({ clientId, device, fetch: fetchFn, endpoints = GITHUB_ENDPOINTS, sleep = sleepDefault, now = () => Date.now() }) {
  let interval = device.interval;
  const until = now() + device.expiresIn * 1000;
  for (;;) {
    await sleep(interval * 1000);
    if (now() > until) throw new ConnectError('the sign-in code expired before it was entered: run `spec connect github` again', 'expired');
    const j = await githubForm(fetchFn, endpoints.token, { client_id: clientId, device_code: device.deviceCode, grant_type: DEVICE_GRANT }, 'waiting for the GitHub sign-in');
    if (!j.error) return j;
    const e = code(j);
    if (e === 'authorization_pending') continue;
    if (e === 'slow_down') { interval = Number(j.interval) > interval ? Number(j.interval) : interval + 5; continue; }
    if (e === 'access_denied') throw new ConnectError('the sign-in was refused on github.com. Nothing was stored.', 'denied');
    if (e === 'expired_token') throw new ConnectError('the sign-in code expired before it was entered: run `spec connect github` again', 'expired');
    throw new ConnectError(`the GitHub sign-in failed (${e})`, e);
  }
}

const iso = (ms) => new Date(ms).toISOString();

const apiGet = (fetchFn, endpoints, token) => async (path) => {
  const h = { authorization: `Bearer ${token}`, accept: 'application/vnd.github+json', 'x-github-api-version': '2022-11-28' };
  const r = await fetchFn(`${endpoints.api}${path}`, { method: 'GET', headers: h });
  if (!r.ok) throw new ConnectError(`GitHub answered HTTP ${r.status} for ${path.split('?')[0]}`, `http_${r.status}`);
  return r.json();
};

/** Spec 013 FR-1255: who the token belongs to, and nothing else: login, numeric id and display name, from `/user` alone. */
export async function githubUser(fetchFn, endpoints, token) {
  const u = await apiGet(fetchFn, endpoints, token)('/user');
  return { id: String(u.id), login: String(u.login), name: typeof u.name === 'string' && u.name.trim() ? u.name.trim() : null };
}

/** Reads who connected and which installations of the App they can reach, and what permissions those hold. */
export async function githubIdentity(fetchFn, endpoints, token) {
  const get = apiGet(fetchFn, endpoints, token);
  const user = await get('/user');
  const inst = await get('/user/installations');
  const installations = (inst.installations || []).map((i) => ({ id: i.id, account: i.account && i.account.login, kind: i.account && i.account.type, permissions: i.permissions || {} }));
  return { user: { id: String(user.id), name: user.login }, installations };
}

export const permissionList = (installations) => [...new Set(installations.flatMap((i) => Object.entries(i.permissions).map(([k, v]) => `${k}:${v}`)))].sort();

/**
 * `spec connect github`. `say` shows the code to the person; `openUrl` may open the page. Nothing is stored unless the sign-in
 * succeeded. A write permission on an installation is a refusal: the connect must stay read only.
 */
export async function connectGitHub({ store, config = {}, fetch: fetchFn = globalThis.fetch, endpoints = GITHUB_ENDPOINTS, say = () => {}, openUrl = () => {}, sleep, now = () => Date.now() }) {
  const clientId = (config.connectors && config.connectors.github && config.connectors.github.client_id) || GITHUB_CLIENT_ID;
  const device = await startDevice({ clientId, fetch: fetchFn, endpoints });
  say(`Open ${device.verificationUri} and enter the code ${device.userCode}\nWaiting for you to finish (the code works for ${Math.round(device.expiresIn / 60)} minutes) ...`);
  await openUrl(device.verificationUri);
  const t = await pollDevice({ clientId, device, fetch: fetchFn, endpoints, sleep, now });
  const who = await githubIdentity(fetchFn, endpoints, t.access_token);
  const perms = permissionList(who.installations);
  const writes = perms.filter((p) => !p.endsWith(':read'));
  if (writes.length) throw new ConnectError(`this GitHub App holds permissions beyond read (${writes.join(', ')}): the spec tool reads GitHub only, so nothing was stored. Ask the App owner to make every permission read only.`, 'write_permission');
  const at = now();
  const accounts = who.installations.map((i) => `${i.account}${i.kind ? ` (${String(i.kind).toLowerCase()})` : ''}`);
  const rec = {
    service: 'github', clientId, accessToken: t.access_token, refreshToken: t.refresh_token || null,
    expiresAt: at + (Number(t.expires_in) > 0 ? Number(t.expires_in) * 1000 : GITHUB_ACCESS_HOURS * 3600 * 1000),
    refreshExpiresAt: t.refresh_token ? at + (Number(t.refresh_token_expires_in) > 0 ? Number(t.refresh_token_expires_in) * 1000 : GITHUB_REFRESH_MONTHS * 30.5 * 86400000) : null,
    workspace: { id: who.installations.map((i) => i.id).join(',') || null, name: accounts.length ? accounts.join(', ') : `${who.user.name} (no installation yet)` },
    connectedBy: who.user, connectedAt: iso(at), scopes: perms, installations: who.installations.map((i) => ({ id: i.id, account: i.account })), needsReconnect: false,
  };
  store.write('github', rec);
  return { user: who.user, installations: who.installations, permissions: perms, workspace: rec.workspace };
}
