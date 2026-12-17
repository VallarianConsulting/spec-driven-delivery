// Spec 009 FR-930..FR-932: connect to Linear through the shared OAuth app. PKCE (S256), no client secret anywhere, a single-use
// `state`, the user as the actor, exactly the scopes `read` and `issues:create`, and a check that Linear granted both.
import { randomBytes, createHash } from 'node:crypto';
import { LINEAR_CLIENT_ID, LINEAR_ENDPOINTS, LINEAR_LOOPBACK_PORT, LINEAR_CALLBACK_PATH, LINEAR_SCOPES, LINEAR_REFRESH_TOKEN_DAYS, STATE_TTL_MS } from './constants.mjs';
import { listenForCallback } from './oauth-loopback.mjs';

export { LINEAR_SCOPES };
const b64url = (buf) => Buffer.from(buf).toString('base64url');

export class ConnectError extends Error {
  constructor(message, code) { super(message); this.name = 'ConnectError'; this.code = code; this.exit = 2; }
}

/** PKCE: a random verifier and its S256 challenge. */
export function pkcePair() {
  const verifier = b64url(randomBytes(48)); // 64 characters, inside the 43..128 the standard allows
  return { verifier, challenge: b64url(createHash('sha256').update(verifier).digest()) };
}
export const newState = () => b64url(randomBytes(32));

/** The address the person is sent to. The scope list is the fixed one, joined with commas as Linear asks. */
export function buildAuthorizeUrl({ clientId, redirectUri, state, challenge, endpoints = LINEAR_ENDPOINTS }) {
  const u = new URL(endpoints.authorize);
  u.searchParams.set('client_id', clientId);
  u.searchParams.set('redirect_uri', redirectUri);
  u.searchParams.set('response_type', 'code');
  u.searchParams.set('scope', LINEAR_SCOPES.join(','));
  u.searchParams.set('state', state);
  u.searchParams.set('actor', 'user'); // created as the connected person, never a separate bot identity (FR-943)
  u.searchParams.set('code_challenge', challenge);
  u.searchParams.set('code_challenge_method', 'S256');
  return u.toString();
}

// Linear returns `scope` as a space separated string (new apps) or an array (apps from before Dec 2023); accept both, and commas.
export const parseScopes = (s) => (Array.isArray(s) ? s : String(s || '').split(/[\s,]+/)).map(String).filter(Boolean);
export const missingScopes = (granted) => LINEAR_SCOPES.filter((s) => !parseScopes(granted).includes(s));

// Only a fixed OAuth error code and the status ever leave here: never the body (it may echo a code or a token).
export function oauthFailure(status, json, what) {
  const code = json && typeof json.error === 'string' && /^[a-z_]{1,40}$/.test(json.error) ? json.error : null;
  return new ConnectError(`${what} failed (HTTP ${status}${code ? `, ${code}` : ''})`, code || `http_${status}`);
}

export async function tokenRequest(fetchFn, endpoint, params, what) {
  let res;
  try {
    res = await fetchFn(endpoint, { method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded', accept: 'application/json' }, body: new URLSearchParams(params).toString() });
  } catch (e) { throw Object.assign(new ConnectError(`${what} could not reach Linear (${e.cause?.code || e.code || 'network error'})`, 'unreachable'), { transient: true }); }
  const json = await res.json().catch(() => null);
  if (!res.ok || !json || !json.access_token) throw Object.assign(oauthFailure(res.status, json, what), { status: res.status });
  return json;
}

export async function linearQuery(fetchFn, endpoint, token, operationName, query, variables, { bearer = true } = {}) {
  let res;
  try {
    res = await fetchFn(endpoint, { method: 'POST', headers: { 'content-type': 'application/json', authorization: bearer ? `Bearer ${token}` : token }, body: JSON.stringify({ operationName, query, variables }) });
  } catch (e) { throw Object.assign(new ConnectError(`Linear could not be reached (${e.cause?.code || e.code || 'network error'})`, 'unreachable'), { transient: true, ambiguous: true }); }
  const json = await res.json().catch(() => null);
  const gql = json && json.errors && json.errors[0];
  const gqlCode = gql && gql.extensions && typeof gql.extensions.code === 'string' ? gql.extensions.code : null;
  if (!res.ok || !json || json.errors) {
    const msg = gql && typeof gql.message === 'string' ? gql.message.slice(0, 120) : `HTTP ${res.status}`;
    const retryAfter = Number(res.headers && res.headers.get && res.headers.get('retry-after')) || null;
    // What kind of failure it is decides what the caller may do: a 401 is the authorization; a 429 or a RATELIMITED answer was
    // NOT processed (safe to retry); a 5xx or a lost connection MAY have been processed (a create must be looked up, not repeated).
    const authFail = res.status === 401 || gqlCode === 'AUTHENTICATION_ERROR';
    const limited = res.status === 429 || gqlCode === 'RATELIMITED';
    const server = res.status >= 500;
    throw Object.assign(new ConnectError(`Linear answered an error: ${msg}`, `http_${res.status}`), { status: res.status, authFail, transient: limited || server, ambiguous: server, retryAfter });
  }
  return json.data;
}

const IDENTITY = 'query Identity { viewer { id name displayName } organization { id name urlKey } }';

/** Who connected and to which workspace. */
export async function fetchIdentity(fetchFn, endpoints, token) {
  const d = await linearQuery(fetchFn, endpoints.graphql, token, 'Identity', IDENTITY, {});
  return { user: { id: d.viewer.id, name: d.viewer.displayName || d.viewer.name }, workspace: { id: d.organization.id, name: d.organization.name, urlKey: d.organization.urlKey || null } };
}

/**
 * `spec connect linear`. Returns what to show (no secret). `openUrl(url)` shows the address to the person (a browser); the
 * test calls it as the browser would. Nothing is stored unless Linear granted both scopes.
 */
export async function connectLinear({ store, config = {}, env = process.env, fetch: fetchFn = globalThis.fetch, endpoints = LINEAR_ENDPOINTS, openUrl = () => {}, say = () => {}, port = LINEAR_LOOPBACK_PORT, ttlMs = STATE_TTL_MS, now = () => Date.now() }) {
  const clientId = (config.connectors && config.connectors.linear && config.connectors.linear.client_id) || LINEAR_CLIENT_ID;
  const state = newState();
  const { verifier, challenge } = pkcePair();
  const lis = await listenForCallback({ port, path: LINEAR_CALLBACK_PATH, state, ttlMs }).catch((e) => { throw new ConnectError(e.message, e.code || 'listen'); });
  try {
    const url = buildAuthorizeUrl({ clientId, redirectUri: lis.redirectUri, state, challenge, endpoints });
    say(`Open this address to connect Linear (it asks for read access and permission to create issues, as you):\n${url}\nWaiting up to ten minutes for the answer on 127.0.0.1:${lis.port} ...`);
    await openUrl(url);
    let code;
    try { ({ code } = await lis.result); } catch (e) { throw new ConnectError(e.message, e.code || 'callback'); }
    const t = await tokenRequest(fetchFn, endpoints.token, { grant_type: 'authorization_code', code, redirect_uri: lis.redirectUri, client_id: clientId, code_verifier: verifier }, 'exchanging the Linear authorization code');
    const granted = parseScopes(t.scope);
    const missing = missingScopes(granted);
    if (missing.length) {
      // Store nothing; give the access back so it does not linger with less than the connect needs.
      await fetchFn(endpoints.revoke, { method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded' }, body: new URLSearchParams({ token: t.access_token, token_type_hint: 'access_token' }).toString() }).catch(() => {});
      throw new ConnectError(`Linear did not grant ${missing.map((m) => `"${m}"`).join(' and ')} (it granted ${granted.length ? granted.join(', ') : 'nothing'}). Nothing was stored. Connect again and approve every permission it asks for.`, 'scope');
    }
    const who = await fetchIdentity(fetchFn, endpoints, t.access_token);
    const at = now();
    const rec = {
      service: 'linear', clientId, accessToken: t.access_token, refreshToken: t.refresh_token || null,
      expiresAt: at + (Number(t.expires_in) > 0 ? Number(t.expires_in) * 1000 : 24 * 3600 * 1000),
      refreshExpiresAt: t.refresh_token ? at + LINEAR_REFRESH_TOKEN_DAYS * 86400000 : null,
      workspace: who.workspace, connectedBy: who.user, connectedAt: new Date(at).toISOString(), scopes: granted, needsReconnect: false,
    };
    store.write('linear', rec);
    return { workspace: who.workspace, user: who.user, scopes: granted };
  } finally { await lis.close(); }
}
