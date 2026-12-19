// Spec 013 FR-1253..FR-1258: "Sign in with GitHub" by the DEVICE flow. The page shows a short code and github.com/login/device; the person
// types the code there; this server polls GitHub and, once they have approved, reads who they are, makes a session and DISCARDS the GitHub
// token. There is no client secret, no callback address and no redirect. It uses the three functions spec 009's connect already has
// (startDevice, the form call, githubUser), so there is one device-flow implementation.
import { randomBytes, createHash } from 'node:crypto';
import { GITHUB_CLIENT_ID, GITHUB_ENDPOINTS } from '../connectors/constants.mjs';
import { startDevice, githubForm, githubUser, DEVICE_GRANT } from '../connectors/github-device.mjs';
import { notListedMessage, idChangedMessage } from './access.mjs';

// Audit M2: a device-flow sign-in is bound to the browser that started it. At start the server sets a short-lived HttpOnly `__Host-` cookie and
// keeps only its hash; the poll needs that cookie as well as the sign-in id, so a user code that was phished to someone else (who then polls with
// the id they were given, or one they guessed) hands them nothing.
export const BIND_COOKIE = '__Host-spec_signin';
export const BIND_SECONDS = 900;
export const bindCookie = (v) => `${BIND_COOKIE}=${v}; Path=/; Secure; HttpOnly; SameSite=Strict; Max-Age=${BIND_SECONDS}`;
export const clearedBind = () => `${BIND_COOKIE}=; Path=/; Secure; HttpOnly; SameSite=Strict; Max-Age=0; Expires=Thu, 01 Jan 1970 00:00:00 GMT`;
export const bindValue = (header) => { const part = String(header || '').split(/;\s*/).find((c) => c.startsWith(`${BIND_COOKIE}=`)); const v = part ? part.slice(BIND_COOKIE.length + 1) : ''; return /^[A-Za-z0-9_-]{43}$/.test(v) ? v : null; };
const sha = (x) => createHash('sha256').update(String(x)).digest('hex');

const UNREACHABLE = 'GitHub could not be reached just now, so you were not signed in. Try again in a moment.';

/**
 * Spec 013 FR-1256/FR-1257 (and FR-1280): who GitHub says the person is -> the access list -> the id pin -> a session. ONE function, used by the device
 * poll and by the web callback, so the two ways in can never disagree about who is let in. Returns { session } or { status, message }.
 */
export async function admit({ access, sessions, log, operator }, who, client) {
  const login = who.login.toLowerCase();
  const entry = access.find(login);
  if (!entry) { log.append('sign-in refused', `${login} (not on the list)`); return { status: 'not_listed', message: notListedMessage(operator) }; }
  const bound = await access.bind(login, who.id);
  if (!bound.ok) { log.append('sign-in refused', `${login} (the GitHub id changed)`); return { status: 'id_changed', message: idChangedMessage(login) }; }
  const made = await sessions.create({ login, id: who.id, display: who.name, kind: 'github', client });
  log.append('sign-in', `${login} (github) from ${client || 'unknown'}`);
  return { session: made.value };
}

export function createGithubSignin({ access, sessions, log, config = {}, now = () => Date.now(), fetch: fetchFn = globalThis.fetch, endpoints = GITHUB_ENDPOINTS, operator = null }) {
  // The public client id of the one GitHub App spec 009 ships, or the team's own. No secret exists to hold.
  const clientId = (config.connectors && config.connectors.github && config.connectors.github.client_id) || GITHUB_CLIENT_ID;
  const pending = new Map(); // signinId -> { device, expiresAt, interval, nextPollAt }  (the device code stays here, on the server: the browser never sees it)
  // FR-1274: at most five new codes a minute for the WHOLE dashboard, counted over a sliding minute.
  const starts = [];
  const perClient = new Map(); // audit L1: a limit for each client as well, so one browser or address cannot use up the whole dashboard's five
  const MAX_PER_CLIENT = 3;
  const MAX_STARTS = 5; const WINDOW_MS = 60 * 1000; const MAX_PENDING = 200;
  const prune = () => { const t = now(); for (const [id, p] of pending) if (t > p.expiresAt) pending.delete(id); while (pending.size > MAX_PENDING) pending.delete(pending.keys().next().value); };
  const wait = (ms) => Math.max(1, Math.ceil(ms / 1000));

  const unreachable = (e) => !!(e && (e.transient || e.code === 'unreachable' || e instanceof TypeError || /^http_5/.test(String(e.code))));

  /** Ask GitHub for a code. The browser gets the code to show, the address, and an id of its own to poll with; never the device code. */
  async function start(client = 'unknown', { returning = false, bind: prevBind = null } = {}) {
    prune();
    const t = now();
    while (starts.length && t - starts[0] >= WINDOW_MS) starts.shift();
    for (const [k, v] of perClient) { while (v.length && t - v[0] >= WINDOW_MS) v.shift(); if (!v.length) perClient.delete(k); }
    const mine = perClient.get(client) || [];
    if (mine.length >= MAX_PER_CLIENT) { const retryAfter = wait(WINDOW_MS - (t - mine[0])); return { http: 429, retryAfter, body: { status: 'wait', retryAfter, message: `You have asked for several codes already. Wait ${retryAfter} second${retryAfter === 1 ? '' : 's'} and try again.` } }; }
    // A returning person (a valid session) has a budget of their own: an anonymous flood of five
    // must not lock them out. They are still counted per client.
    if (!returning && starts.length >= MAX_STARTS) { const retryAfter = wait(WINDOW_MS - (t - starts[0])); return { http: 429, retryAfter, body: { status: 'wait', retryAfter, message: `Several people are signing in at once. Wait ${retryAfter} second${retryAfter === 1 ? '' : 's'} and try again.` } }; }
    if (access.isEmpty()) return { http: 409, body: { status: 'nobody', message: 'Nobody has been set up to sign in yet. The person who runs this dashboard has to add people first.' } };
    if (!returning) starts.push(t);
    perClient.set(client, [...mine, t]);
    let device;
    try { device = await startDevice({ clientId, fetch: fetchFn, endpoints }); } catch (e) {
      if (unreachable(e)) return { http: 502, body: { status: 'unreachable', message: UNREACHABLE } };
      return { http: 502, body: { status: 'error', message: 'Sign-in with GitHub is not set up correctly on this dashboard. Tell the person who runs it.' } };
    }
    const signinId = randomBytes(24).toString('base64url');
    // Audit M4: one open sign-in for each binding. A new start from the same browser replaces its old one, so a replayed cookie cannot fill the store.
    const prior = prevBind ? [...pending].find(([, p]) => p.bindHash === sha(prevBind)) : null;
    if (prior) pending.delete(prior[0]);
    const bind = prior ? prevBind : randomBytes(32).toString('base64url');
    pending.set(signinId, { bindHash: sha(bind), device, expiresAt: t + device.expiresIn * 1000, interval: device.interval, nextPollAt: t + device.interval * 1000 });
    return { http: 200, body: { status: 'code', signinId, userCode: device.userCode, verificationUri: device.verificationUri, expiresIn: device.expiresIn, interval: device.interval }, bind };
  }

  /** One look at GitHub for this sign-in. On approval: who they are, the list, the id binding, the session; the GitHub token never leaves this function. */
  /** Does this binding cookie belong to a sign-in that is still open? */
  const hasBinding = (bind) => !!bind && [...pending.values()].some((p) => p.bindHash === sha(bind) && now() <= p.expiresAt);

  async function poll(signinId, bind = null, client = null) {
    const p0 = typeof signinId === 'string' ? pending.get(signinId) : null;
    // The id alone is not enough: the browser that started this sign-in must also present its binding cookie. The answer is the same as for an id that was never issued.
    const p = p0 && bind && sha(bind) === p0.bindHash ? p0 : null;
    if (!p) return { http: 404, body: { status: 'unknown', message: 'This sign-in is not open any more. Start again.' } };
    const t = now();
    // A code is usable for the time GitHub gives and no longer; a poll sooner than GitHub's interval is told to wait and never reaches GitHub.
    if (t > p.expiresAt) { pending.delete(signinId); return { http: 200, body: { status: 'expired', message: 'The code ran out before it was entered. Start again.' } }; }
    if (t < p.nextPollAt) return { http: 200, body: { status: 'wait', retryAfter: wait(p.nextPollAt - t) } };
    p.nextPollAt = t + p.interval * 1000;
    let j;
    try { j = await githubForm(fetchFn, endpoints.token, { client_id: clientId, device_code: p.device.deviceCode, grant_type: DEVICE_GRANT }, 'waiting for the GitHub sign-in'); } catch (e) {
      return { http: 502, body: { status: 'unreachable', message: UNREACHABLE } }; // the sign-in stays open for a second try
    }
    if (j.error) {
      const e = typeof j.error === 'string' && /^[a-z_]{1,40}$/.test(j.error) ? j.error : 'error';
      if (e === 'authorization_pending') return { http: 200, body: { status: 'pending' } };
      if (e === 'slow_down') { p.interval = Number(j.interval) > p.interval ? Number(j.interval) : p.interval + 5; p.nextPollAt = t + p.interval * 1000; return { http: 200, body: { status: 'pending' } }; }
      pending.delete(signinId);
      if (e === 'access_denied') return { http: 200, body: { status: 'denied', message: 'The sign-in was refused on github.com.' } };
      if (e === 'expired_token') return { http: 200, body: { status: 'expired', message: 'The code ran out before it was entered. Start again.' } };
      return { http: 502, body: { status: 'error', message: 'GitHub did not complete the sign-in. Start again.' } };
    }
    // Approved. Read who they are with the token, and let go of the token at once.
    let who;
    try { who = await githubUser(fetchFn, endpoints, j.access_token); } catch (e) {
      j = null;
      return unreachable(e) ? { http: 502, body: { status: 'unreachable', message: UNREACHABLE } } : { http: 502, body: { status: 'error', message: 'GitHub did not say who you are. Start again.' } };
    }
    j = null;
    pending.delete(signinId);
    const out = await admit({ access, sessions, log, operator }, who, client);
    if (out.session) return { http: 200, body: { status: 'ok' }, session: out.session, clearBind: true };
    return { http: 200, body: { status: out.status, message: out.message } };
  }

  return { start, poll, hasBinding, pendingCount: () => pending.size };
}
