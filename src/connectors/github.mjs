// Spec 009 FR-952, FR-953: the read-only GitHub client and the evidence citation `owner/name@<ref>:path[:line]`.
// The client can send a GET and nothing else: there is no method parameter anywhere, and an assertion stops any other method
// before it reaches the network. It touches no repo that is not listed in `evidence_repos` or `tracker.repo`.
import { GITHUB_ENDPOINTS, GITHUB_CLIENT_ID, GITHUB_ACCESS_HOURS, GITHUB_REFRESH_MONTHS } from './constants.mjs';
import { ConnectError } from './linear-oauth.mjs';
import { NeedsReconnectError, TransientError } from './linear.mjs';
import { githubForm } from './github-device.mjs';

export class RepoRefused extends Error {
  constructor(repo, why) { super(`${repo} cannot be read: ${why}`); this.name = 'RepoRefused'; this.repo = repo; }
}

export const MAX_FILE_BYTES = 1024 * 1024; // FR-953: a regular file of at most 1 MB

export function assertGet(method) {
  if (String(method).toUpperCase() !== 'GET') throw new Error(`the GitHub client sends GET only (refused ${String(method).toUpperCase()}): the spec tool never writes to GitHub`);
}

const REPO_RE = /^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/;
const OWNER_ADDS = 'the GitHub App is not installed on it, or you cannot see it. An organization owner has to add it to the App\'s installation (organization Settings, GitHub Apps, Installed GitHub Apps, Configure, Repository access)';

/** The repos the config lets the tool touch: evidence_repos (with an optional pinned ref) and tracker.repo. */
export function allowedRepos(config = {}) {
  const map = new Map(); // owner/name (lower case) -> { name, ref|null }
  for (const e of Array.isArray(config.evidence_repos) ? config.evidence_repos : []) {
    const m = /^([^@]+)(?:@(.+))?$/.exec(String(e));
    if (m && REPO_RE.test(m[1])) map.set(m[1].toLowerCase(), { name: m[1], ref: m[2] || null });
  }
  if (config.tracker && config.tracker.repo && REPO_RE.test(String(config.tracker.repo))) map.set(String(config.tracker.repo).toLowerCase(), { name: String(config.tracker.repo), ref: null });
  return map;
}

export class GitHubClient {
  /** @param {{ session: { get: (path: string) => Promise<any> }, allowed: Map }} o  `session.get` performs the GET (token, refresh, retries). */
  constructor({ session, allowed }) {
    this.session = session;
    this.allowed = allowed;
  }

  // The single door out. Method is not a parameter of anything public.
  async get(path) {
    assertGet('GET');
    const m = /^\/repos\/([^/]+\/[^/]+)(?:\/|$)/.exec(path);
    if (m && !this.allowed.has(m[1].toLowerCase())) throw new RepoRefused(m[1], 'it is not listed in evidence_repos or tracker.repo in spec.config.json, so the tool will not touch it');
    return this.session.get(path);
  }

  async repo(full) {
    try { return await this.get(`/repos/${full}`); } catch (e) {
      if (e.status === 404 || e.status === 403) throw new RepoRefused(full, OWNER_ADDS);
      throw e;
    }
  }
}

/** `acme/app@main:src/a.mjs:12` -> { repo, ref, path, line }, or null when it is not that form. */
export function parseRemoteCitation(token) {
  const m = /^([A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+)@([^\s:@]+):([^\s:]+?)(?::(\d+))?$/.exec(String(token));
  return m ? { repo: m[1], ref: m[2], path: m[3], line: m[4] ? Number(m[4]) : null } : null;
}
export const isRemoteCitation = (token) => parseRemoteCitation(token) !== null;

/**
 * Does this citation count? Only when the file exists at the commit the ref resolves to, is a regular file of at most 1 MB and
 * (when a line is given) has that line. Returns { ok, commit, reason }; `commit` is the commit it resolved.
 */
export async function verifyCitation(client, cite) {
  const c = typeof cite === 'string' ? parseRemoteCitation(cite) : cite;
  if (!c) return { ok: false, reason: 'not a remote citation' };
  const entry = client.allowed.get(c.repo.toLowerCase());
  if (!entry) return { ok: false, reason: `${c.repo} is not listed in evidence_repos or tracker.repo` };
  if (entry.ref && entry.ref !== c.ref) return { ok: false, reason: `evidence_repos lists ${c.repo} at ${entry.ref}, not ${c.ref}` };
  try {
    await client.repo(c.repo);
    let commit;
    try { commit = (await client.get(`/repos/${c.repo}/commits/${encodeURIComponent(c.ref)}`)).sha; } catch (e) { if (e.status === 404 || e.status === 422) return { ok: false, reason: `the ref ${c.ref} does not resolve in ${c.repo}` }; throw e; }
    let file;
    try { file = await client.get(`/repos/${c.repo}/contents/${c.path.split('/').map(encodeURIComponent).join('/')}?ref=${commit}`); } catch (e) { if (e.status === 404) return { ok: false, commit, reason: `${c.path} does not exist at ${commit.slice(0, 7)}` }; throw e; }
    if (Array.isArray(file) || !file || file.type !== 'file') return { ok: false, commit, reason: `${c.path} is not a regular file at ${commit.slice(0, 7)}` };
    if (!(file.size <= MAX_FILE_BYTES) || file.encoding === 'none') return { ok: false, commit, reason: `${c.path} is larger than 1 MB` };
    if (c.line !== null) {
      const text = Buffer.from(String(file.content || ''), 'base64').toString('utf8');
      const lines = text === '' ? 0 : text.replace(/\n$/, '').split('\n').length;
      if (c.line < 1 || c.line > lines) return { ok: false, commit, reason: `${c.path} has ${lines} line(s), no line ${c.line}` };
    }
    return { ok: true, commit };
  } catch (e) {
    if (e instanceof RepoRefused) return { ok: false, repo: c.repo, reason: e.message, refused: true };
    throw e;
  }
}

/**
 * The verifier the answer paths use: given evidence strings, checks the remote citations among them and returns
 * { verified: Map(token -> commit), notes: [string] }. With no connection every remote citation is unverified and says why.
 */
export function makeRemoteVerifier({ clientFor }) {
  return async (evidence) => {
    const tokens = [...new Set((evidence || []).flatMap((e) => String(e).split(/\s+/)).map((t) => t.replace(/^[("'`]+|[)"'`,;.]+$/g, '')).filter(isRemoteCitation))];
    const verified = new Map(); const notes = [];
    if (!tokens.length) return { verified, notes };
    let client;
    try { client = await clientFor(); } catch (e) { return { verified, notes: [`${tokens.join(', ')}: ${e.message}`] }; }
    for (const t of tokens) {
      let r;
      try { r = await verifyCitation(client, t); } catch (e) { r = { ok: false, reason: e.message }; }
      if (r.ok) verified.set(t, r.commit); else notes.push(`${t}: ${r.reason}`);
    }
    return { verified, notes };
  };
}

// -- the session: refresh, revocation, retries (FR-954 = FR-937..FR-940 for GitHub) ---------------------------------------------
const defaultSleep = (ms) => new Promise((r) => setTimeout(r, ms));
const REFRESH_AHEAD_MS = 60 * 1000;

export class GitHubSession {
  constructor({ store, fetch: fetchFn = globalThis.fetch, endpoints = GITHUB_ENDPOINTS, now = () => Date.now(), sleep = defaultSleep, retries = 4, backoffMs = 500, lockWaitMs = 2000 }) {
    Object.assign(this, { store, fetch: fetchFn, endpoints, now, sleep, retries, backoffMs, lockWaitMs });
  }

  record() {
    const rec = this.store.read('github');
    if (!rec) throw new ConnectError('GitHub is not connected: run `spec connect github` first', 'not_connected');
    if (rec.needsReconnect) throw new NeedsReconnectError('the GitHub connection needs to be made again: run `spec connect github`');
    return rec;
  }

  async token() {
    let rec = this.record();
    if (rec.refreshToken && rec.expiresAt - this.now() < REFRESH_AHEAD_MS) rec = await this.refresh(rec.accessToken);
    return rec.accessToken;
  }

  markReconnect(reason) {
    const rec = this.store.read('github');
    if (rec && !rec.needsReconnect) this.store.write('github', { ...rec, needsReconnect: true, reconnectReason: reason });
    return new NeedsReconnectError(`GitHub's authorization was revoked or has expired (${reason}): connect again with \`spec connect github\``);
  }

  // One refresh at a time across processes. A device-flow token refreshes with the public client id only (no client secret).
  // GitHub does not honour a repeated refresh token the way Linear does: a refresh whose answer was lost can only be retried if
  // GitHub did not process it, and when it did the old token is dead, which is a connection to make again, said plainly.
  async refresh(stale) {
    return this.store.withLock('github', async () => {
      const rec = this.record();
      if (rec.accessToken !== stale && rec.expiresAt - this.now() >= REFRESH_AHEAD_MS) return rec;
      if (!rec.refreshToken) throw this.markReconnect('this connection has no refresh token');
      let t;
      for (let attempt = 0; ; attempt++) {
        try {
          t = await githubForm(this.fetch, this.endpoints.token, { client_id: rec.clientId || GITHUB_CLIENT_ID, grant_type: 'refresh_token', refresh_token: rec.refreshToken }, 'refreshing the GitHub connection');
        } catch (e) {
          if (e.transient && attempt === 0) { await this.sleep(this.backoffMs); continue; }
          if (e.transient) throw new TransientError(`GitHub could not be reached to refresh the connection (this is not a revocation; the connection is unchanged): ${e.message}`);
          throw e;
        }
        break;
      }
      if (t.error || !t.access_token) {
        const bad = typeof t.error === 'string' && /^[a-z_]{1,40}$/.test(t.error) ? t.error : 'refused';
        throw this.markReconnect(bad === 'bad_refresh_token' ? 'the refresh token was refused, expired or already used' : `the refresh was refused (${bad})`);
      }
      const at = this.now();
      const next = { ...rec, accessToken: t.access_token, refreshToken: t.refresh_token || rec.refreshToken, expiresAt: at + (Number(t.expires_in) > 0 ? Number(t.expires_in) * 1000 : GITHUB_ACCESS_HOURS * 3600 * 1000), refreshExpiresAt: at + (Number(t.refresh_token_expires_in) > 0 ? Number(t.refresh_token_expires_in) * 1000 : GITHUB_REFRESH_MONTHS * 30.5 * 86400000), needsReconnect: false };
      this.store.write('github', next);
      return next;
    }, { reread: () => this.record(), waitMs: this.lockWaitMs });
  }

  async get(path) {
    assertGet('GET');
    let refreshed = false; let lastErr = null;
    for (let attempt = 0; attempt <= this.retries; attempt++) {
      const token = await this.token();
      let res;
      try { res = await this.fetch(`${this.endpoints.api}${path}`, { method: 'GET', headers: { authorization: `Bearer ${token}`, accept: 'application/vnd.github+json', 'x-github-api-version': '2022-11-28' } }); } catch (e) {
        lastErr = Object.assign(new ConnectError(`GitHub could not be reached (${e.cause?.code || e.code || 'network error'})`, 'unreachable'), { transient: true });
        if (attempt === this.retries) break;
        await this.sleep(this.backoffMs * 2 ** attempt);
        continue;
      }
      if (res.ok) return res.json();
      if (res.status === 401) {
        if (refreshed) throw this.markReconnect('GitHub refused the new token');
        refreshed = true;
        await this.refresh(token); // throws NeedsReconnectError when the refresh is refused
        attempt -= 1;
        continue;
      }
      const retryAfter = Number(res.headers && res.headers.get && res.headers.get('retry-after')) || null;
      const limited = res.status === 429 || (res.status === 403 && (retryAfter || (res.headers && res.headers.get && res.headers.get('x-ratelimit-remaining') === '0')));
      if (limited || res.status >= 500) {
        lastErr = Object.assign(new ConnectError(`GitHub answered HTTP ${res.status}`, `http_${res.status}`), { transient: true });
        if (attempt === this.retries) break;
        await this.sleep(Math.min(30000, retryAfter ? retryAfter * 1000 : this.backoffMs * 2 ** attempt));
        continue;
      }
      throw Object.assign(new ConnectError(`GitHub answered HTTP ${res.status} for ${String(path).split('?')[0].replace(/\/contents\/.*/, '/contents/...')}`, `http_${res.status}`), { status: res.status });
    }
    throw new TransientError(`GitHub is not answering (${lastErr.message}). This is not a revocation: nothing was disconnected. Try again in a few minutes`);
  }
}

/** A read-only client for the stored GitHub connection, limited to the repos the config names. */
export function githubClientFor(store, config, { fetch: fetchFn, endpoints, sessionOpts = {} } = {}) {
  const session = new GitHubSession({ store, fetch: fetchFn, endpoints, ...sessionOpts });
  session.record(); // throws "not connected" / "needs to be made again" now, not on first use
  return new GitHubClient({ session, allowed: allowedRepos(config) });
}

export { ConnectError };

// -- revoking (FR-954, FR-940) -------------------------------------------------------------------------------------------------
/**
 * `spec connect revoke github`. GitHub lets only the App itself revoke a user token over its API (that call is authenticated with
 * a client secret, which this tool never holds), so there is nothing the tool can send: it deletes the stored copy, always, and
 * says where to remove the authorization by hand.
 */
export function revokeGitHub(store) {
  let had = false; let unreadable = false;
  try { had = !!store.read('github'); } catch { unreadable = true; had = true; }
  if (!had) return { told: false, none: true, message: 'GitHub is not connected: nothing to revoke.' };
  store.remove('github');
  return { told: false, message: `${unreadable ? 'The stored connection could not be read. ' : ''}The stored copy on this machine was deleted. GitHub only lets the App itself revoke a user token (with a client secret this tool never holds), so remove the authorization by hand: github.com, Settings, Applications, Authorized GitHub Apps, Revoke. An organization owner removes the installation under organization Settings, GitHub Apps.` };
}
