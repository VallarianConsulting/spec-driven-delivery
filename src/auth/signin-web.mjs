// Spec 013 FR-1279..FR-1285 (amended 2026-12-19, Kira-prime): "Sign in with GitHub" by the standard WEB redirect, for the hosted (public-origin) dashboard.
// One tap goes to GitHub (the GitHub app or the web page), and GitHub sends the browser back to `<public_origin>/auth/github/callback`. The device flow
// (src/auth/signin-github.mjs) stays for the local CLI. This needs the App's client SECRET, which lives in the environment (SPEC_GITHUB_CLIENT_SECRET) and
// nowhere else: never in spec.config.json (FR-904), never in a response, log, error, page, cookie or tool result.
//
// GitHub docs: https://docs.github.com/en/apps/creating-github-apps/authenticating-with-a-github-app/generating-a-user-access-token-for-a-github-app
//   authorize: GET https://github.com/login/oauth/authorize?client_id&redirect_uri&state&code_challenge&code_challenge_method=S256 (PKCE, S256 only)
//   token:     POST https://github.com/login/oauth/access_token  client_id, client_secret, code, redirect_uri, code_verifier
import { randomBytes, createHash, timingSafeEqual } from "node:crypto";
import { GITHUB_CLIENT_ID, GITHUB_ENDPOINTS } from "../connectors/constants.mjs";
import { githubForm, githubUser } from "../connectors/github-device.mjs";
import { admit } from "./signin-github.mjs";

export const OAUTH_COOKIE = "__Host-spec_oauth";
export const OAUTH_SECONDS = 600; // the state and the cookie both last ten minutes
export const CALLBACK_PATH = "/auth/github/callback";
export const SECRET_ENV = "SPEC_GITHUB_CLIENT_SECRET";
// SameSite=Lax: the browser returns from GitHub by a cross-site top-level GET, and a Strict cookie would not be sent with it.
export const oauthCookie = (v) => `${OAUTH_COOKIE}=${v}; Path=/; Secure; HttpOnly; SameSite=Lax; Max-Age=${OAUTH_SECONDS}`;
export const clearedOauth = () => `${OAUTH_COOKIE}=; Path=/; Secure; HttpOnly; SameSite=Lax; Max-Age=0; Expires=Thu, 01 Jan 1970 00:00:00 GMT`;
const B43 = /^[A-Za-z0-9_-]{43}$/;
/** The cookie holds `<state>.<verifier>`. Returns { state, verifier } or null. */
export const oauthValue = (header) => {
  const part = String(header || "").split(/;\s*/).find((c) => c.startsWith(`${OAUTH_COOKIE}=`));
  const [state, verifier, extra] = (part ? part.slice(OAUTH_COOKIE.length + 1) : "").split(".");
  return B43.test(state || "") && B43.test(verifier || "") && extra === undefined ? { state, verifier } : null;
};
const sha = (x) => createHash("sha256").update(String(x)).digest("hex");
const same = (a, b) => { const x = Buffer.from(String(a)); const y = Buffer.from(String(b)); return x.length === y.length && timingSafeEqual(x, y); };

export const NOT_SET_UP = "Sign-in is not set up on this dashboard. Tell the person who runs it.";
const UNREACHABLE = "GitHub could not be reached just now, so you were not signed in. Try again in a moment.";
const INVALID = "That sign-in could not be checked: it was already used, it took too long, or it did not start on this device. Start again.";
const DENIED = "The sign-in was refused on github.com.";
const FAILED = "GitHub did not complete the sign-in. Start again.";
const NOBODY = "Nobody has been set up to sign in yet. The person who runs this dashboard has to add people first.";

export function createWebSignin({ access, sessions, log, config = {}, env = process.env, pub, now = () => Date.now(), fetch: fetchFn = globalThis.fetch, endpoints = GITHUB_ENDPOINTS, operator = null }) {
  const clientId = (config.connectors && config.connectors.github && config.connectors.github.client_id) || GITHUB_CLIENT_ID;
  const redirectUri = `${pub.origin}${CALLBACK_PATH}`;
  const pending = new Map(); // sha(state) -> { verifierHash, expiresAt }: only hashes are kept
  const perClient = new Map(); const MAX_PER_CLIENT = 10; const MAX_PENDING = 500; const WINDOW_MS = 60 * 1000;
  // Read at the time of use, so a restart with the variable set is all it takes. A placeholder client id is a half-config too.
  const secret = () => { const s = env && env[SECRET_ENV]; return typeof s === "string" && s.trim() ? s.trim() : null; };
  const configured = () => !!secret() && !!clientId && !/^PLACEHOLDER/.test(clientId);
  const prune = () => { const t = now(); for (const [k, v] of pending) if (t > v.expiresAt) pending.delete(k); while (pending.size > MAX_PENDING) pending.delete(pending.keys().next().value); };
  const unreachable = (e) => !!(e && (e.transient || e.code === "unreachable" || e instanceof TypeError || /^http_5/.test(String(e.code))));

  /** GET /auth/github -> { http: 302, location, cookie } or { http, message }. */
  function begin(client = "unknown") {
    if (!configured()) return { http: 503, message: NOT_SET_UP };
    if (access.isEmpty()) return { http: 409, message: NOBODY };
    prune();
    const t = now();
    const mine = (perClient.get(client) || []).filter((x) => t - x < WINDOW_MS);
    if (mine.length >= MAX_PER_CLIENT) return { http: 429, message: "You have tried to sign in several times already. Wait a minute and try again." };
    perClient.set(client, [...mine, t]); if (perClient.size > 1000) perClient.delete(perClient.keys().next().value);
    const state = randomBytes(32).toString("base64url");
    const verifier = randomBytes(32).toString("base64url"); // 43 characters, as PKCE wants (43..128)
    const challenge = createHash("sha256").update(verifier).digest("base64url");
    pending.set(sha(state), { verifierHash: sha(verifier), expiresAt: t + OAUTH_SECONDS * 1000 });
    const u = new URL(endpoints.authorize);
    for (const [k, v] of Object.entries({ client_id: clientId, redirect_uri: redirectUri, state, code_challenge: challenge, code_challenge_method: "S256" })) u.searchParams.set(k, v);
    return { http: 302, location: u.toString(), cookie: oauthCookie(`${state}.${verifier}`) };
  }

  /** GET /auth/github/callback -> { http, message } (the sign-in page says it) or { http: 302, session }. The bind cookie is always cleared by the caller. */
  async function callback(query, cookieHeader, client = null) {
    const bound = oauthValue(cookieHeader);
    const qs = (k) => { const v = query.getAll(k); return v.length === 1 ? v[0] : null; };
    const state = qs("state");
    // The state must be the one in this browser's cookie AND one we issued and have not used; it is spent by the first try, good or bad.
    const entry = state && B43.test(state) && bound && same(state, bound.state) ? pending.get(sha(state)) : null;
    if (entry) pending.delete(sha(state));
    if (!entry || now() > entry.expiresAt || entry.verifierHash !== sha(bound.verifier)) return { http: 400, message: INVALID };
    const err = qs("error");
    if (err !== null) return err === "access_denied" ? { http: 200, message: DENIED } : { http: 502, message: FAILED };
    const code = qs("code");
    if (!code || !/^[A-Za-z0-9_.-]{1,256}$/.test(code)) return { http: 400, message: INVALID };
    if (!configured()) return { http: 503, message: NOT_SET_UP };
    let tok;
    try { tok = await githubForm(fetchFn, endpoints.token, { client_id: clientId, client_secret: secret(), code, redirect_uri: redirectUri, code_verifier: bound.verifier }, "finishing the GitHub sign-in"); } catch (e) {
      return unreachable(e) ? { http: 502, message: UNREACHABLE } : { http: 502, message: FAILED };
    }
    if (tok.error || typeof tok.access_token !== "string") return { http: 502, message: tok.error === "bad_verification_code" ? INVALID : FAILED };
    let who;
    try { who = await githubUser(fetchFn, endpoints, tok.access_token); } catch (e) {
      tok = null;
      return unreachable(e) ? { http: 502, message: UNREACHABLE } : { http: 502, message: "GitHub did not say who you are. Start again." };
    }
    tok = null; // the GitHub token is let go of at once
    const out = await admit({ access, sessions, log, operator }, who, client);
    if (out.session) return { http: 302, session: out.session };
    return { http: 403, message: out.message };
  }

  return { begin, callback, configured, redirectUri, pendingCount: () => pending.size };
}
