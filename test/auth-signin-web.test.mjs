import { describe, it, expect, afterEach } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { AccessList } from '../src/auth/access.mjs';
import { findSecrets, textHasSecret } from './helpers/secrets.mjs';
import { startAuth } from './helpers/auth-fixture.mjs';

// Spec 013 FR-1279..FR-1285 (amended 2026-12-19): the web-redirect sign-in of the hosted dashboard, against a stand-in GitHub.
// The secret below is a PLANTED test value, never a real one.
const SECRET = ['planted', 'client', 'secret', 'for', 'tests', '0f9e8d7c'].join('-');
const CLIENT = 'Iv23liTESTCLIENTID00000';
const open = [];
const go = async (o = {}) => {
  const a = await startAuth({ env: { SPEC_GITHUB_CLIENT_SECRET: SECRET }, config: { connectors: { github: { client_id: CLIENT } } }, ...o });
  a.G.web.secret = SECRET; open.push(a); return a;
};
afterEach(async () => { while (open.length) await open.pop().close(); });
const allow = (a, ...l) => Promise.all(l.map((x) => new AccessList(a.dir, { now: () => a.clock.t }).allow(x)));
const cookies = (r) => [].concat(r.headers['set-cookie'] || []);
const jar = (r, name) => { const c = cookies(r).find((x) => x.startsWith(`${name}=`)); return c ? c.split(';')[0] : null; };
const sessionsOf = (a) => { try { return JSON.parse(a.text('sessions.json')).sessions; } catch { return []; } };

/** Press the button: GET /auth/github. */
const begin = (a, headers = {}) => a.pub('/auth/github', { headers: { 'x-forwarded-for': '10.9.0.1', ...headers } });
/** What github.com does: the person is shown the page, taps Authorize, and is sent back. Returns the callback path+query and the Location. */
const atGithub = async (a, location) => {
  const r = await fetch(location, { redirect: 'manual' });
  const back = new URL(r.headers.get('location'));
  return { path: back.pathname + back.search, back };
};
const callback = (a, path, bindCookie, headers = {}) => a.pub(path, { headers: { 'x-forwarded-for': '10.9.0.1', ...(bindCookie ? { cookie: bindCookie } : {}), ...headers } });
/** The whole trip for a person; returns every step. */
async function trip(a, user = 'ada') {
  a.G.web.user = user;
  const b = await begin(a);
  const bind = jar(b, '__Host-spec_oauth');
  const g = await atGithub(a, b.headers.location);
  const cb = await callback(a, g.path, bind);
  return { b, bind, g, cb, session: a.sessionValue(cb) };
}

describe('GET /auth/github starts the web sign-in (FR-1279)', () => {
  // R: FR-1279
  it('redirects once to GitHub with the exact registered callback, a state, a PKCE S256 challenge, no scope and no secret, and binds this browser with a Lax cookie', async () => {
    const a = await go(); await allow(a, 'ada');
    const b = await begin(a);
    expect(b.status).toBe(302);
    const u = new URL(b.headers.location);
    expect(`${u.origin}${u.pathname}`).toBe(`${a.G.url}/login/oauth/authorize`);
    const q = Object.fromEntries(u.searchParams);
    expect(Object.keys(q).sort()).toEqual(['client_id', 'code_challenge', 'code_challenge_method', 'redirect_uri', 'state']);
    expect(q.client_id).toBe(CLIENT);
    expect(q.redirect_uri).toBe(`${a.PUB}/auth/github/callback`);
    expect(q.state).toMatch(/^[A-Za-z0-9_-]{43}$/);
    expect(q.code_challenge).toMatch(/^[A-Za-z0-9_-]{43}$/);
    expect(q.code_challenge_method).toBe('S256');
    expect(b.headers.location).not.toContain(SECRET);
    const c = cookies(b);
    expect(c).toHaveLength(1);
    expect(c[0]).toMatch(/^__Host-spec_oauth=[A-Za-z0-9_-]{43}\.[A-Za-z0-9_-]{43}; Path=\/; Secure; HttpOnly; SameSite=Lax; Max-Age=600$/);
    expect(b.headers['cache-control']).toBe('no-store');
  });
  // R: FR-1279
  it('keeps only hashes of the state and the verifier on the server: neither value is in any file in the state folder', async () => {
    const a = await go(); await allow(a, 'ada');
    const b = await begin(a);
    const [state, verifier] = jar(b, '__Host-spec_oauth').split('=')[1].split('.');
    expect(state).toBe(new URL(b.headers.location).searchParams.get('state'));
    expect(findSecrets([a.dir], [state, verifier])).toEqual([]);
  });
});

describe('the happy path: one redirect, the callback, a session, /home (FR-1280, FR-1281)', () => {
  // R: FR-1280
  it('exchanges the code on the server with the secret and the verifier, makes the session, and sends the browser to /home', async () => {
    const a = await go(); await allow(a, 'ada');
    const t = await trip(a);
    expect(t.cb.status).toBe(302);
    expect(t.cb.headers.location).toBe('/home');
    expect(t.session).toMatch(/^[A-Za-z0-9_-]{43}$/);
    expect(a.G.web.exchanges).toHaveLength(1);
    const x = a.G.web.exchanges[0];
    expect(x).toMatchObject({ client_id: CLIENT, client_secret: SECRET, redirect_uri: `${a.PUB}/auth/github/callback` });
    expect(x.code_verifier).toMatch(/^[A-Za-z0-9_-]{43}$/);
    expect(cookies(t.cb).find((c) => c.startsWith('__Host-spec_oauth=')) ).toMatch(/Max-Age=0/); // the bind is cleared
    expect(sessionsOf(a).map((s) => s.login)).toEqual(['ada']);
    const home = await a.pub('/home', { session: t.session });
    expect(home.status).toBe(200);
    expect(home.text).not.toMatch(/Sign in with GitHub/);
    expect((await a.pub('/api/view', { session: t.session })).json().header.human).toBe('ada');
  });
  // R: FR-1280
  it('discards the GitHub token at once: it is not in any file, log or response', async () => {
    const a = await go(); await allow(a, 'ada');
    const t = await trip(a);
    const tokens = [...a.G.tokens.keys()];
    expect(tokens).toHaveLength(1);
    expect(findSecrets([a.dir, a.repo.root], tokens)).toEqual([]);
    expect(a.responses.filter((r) => textHasSecret(r.text + JSON.stringify(r.headers), tokens))).toEqual([]);
    expect(t.session).toBeTruthy();
  });
  // R: FR-1281
  it('a reload after sign-in stays signed in: the session works again on the next request, and after a dashboard restart', async () => {
    const a = await go(); await allow(a, 'ada');
    const t = await trip(a);
    expect((await a.pub('/api/whoami', { session: t.session })).json().signedIn.name).toBe('ada');
    expect((await a.pub('/home', { session: t.session })).status).toBe(200);
    await a.restart();
    expect((await a.pub('/api/whoami', { session: t.session })).json().signedIn.name).toBe('ada');
  });
  // R: FR-1281
  it('the session cookie is __Host-, Secure, HttpOnly, Path=/ and SameSite=Lax (Lax is what lets it survive the return from GitHub)', async () => {
    const a = await go(); await allow(a, 'ada');
    const t = await trip(a);
    expect(cookies(t.cb).find((c) => c.startsWith('__Host-spec_session='))).toMatch(/^__Host-spec_session=[A-Za-z0-9_-]{43}; Path=\/; Secure; HttpOnly; SameSite=Lax$/);
  });
});

describe('the state is checked and spent (FR-1280)', () => {
  const refused = (r, a) => { expect(r.status).toBe(400); expect(a.sessionValue(r)).toBeNull(); expect(r.text).toMatch(/could not be checked/); expect(r.text).toContain('Sign in'); expect(sessionsOf(a)).toEqual([]); };
  // R: FR-1280
  it('refuses a state that is wrong, and a state that is missing', async () => {
    const a = await go(); await allow(a, 'ada');
    const b = await begin(a); const bind = jar(b, '__Host-spec_oauth');
    const g = await atGithub(a, b.headers.location);
    const wrong = `/auth/github/callback?code=${g.back.searchParams.get('code')}&state=${'A'.repeat(43)}`;
    refused(await callback(a, wrong, bind), a);
    const none = `/auth/github/callback?code=${g.back.searchParams.get('code')}`;
    refused(await callback(a, none, bind), a);
    expect(a.G.web.exchanges).toHaveLength(0); // never reached GitHub
  });
  // R: FR-1280
  it('refuses a state that was already used, even with the right cookie', async () => {
    const a = await go(); await allow(a, 'ada');
    a.G.web.user = 'ada';
    const b = await begin(a); const bind = jar(b, '__Host-spec_oauth');
    const g = await atGithub(a, b.headers.location);
    expect((await callback(a, g.path, bind)).status).toBe(302);
    const again = await callback(a, g.path, bind);
    expect(again.status).toBe(400); expect(again.text).toMatch(/could not be checked/); expect(a.sessionValue(again)).toBeNull();
    expect(sessionsOf(a)).toHaveLength(1); // only the first, good use made one
    expect(a.G.web.exchanges).toHaveLength(1);
  });
  // R: FR-1280
  it('refuses a state that has expired (ten minutes)', async () => {
    const a = await go(); await allow(a, 'ada');
    const b = await begin(a); const bind = jar(b, '__Host-spec_oauth');
    const g = await atGithub(a, b.headers.location);
    a.clock.t += 10 * 60 * 1000 + 1000;
    refused(await callback(a, g.path, bind), a);
  });
  // R: FR-1280
  it('refuses a callback from a browser that did not start the sign-in: no cookie, or a cookie from another start', async () => {
    const a = await go(); await allow(a, 'ada');
    const b1 = await begin(a); const g1 = await atGithub(a, b1.headers.location);
    const b2 = await begin(a, { 'x-forwarded-for': '10.9.0.2' }); const bind2 = jar(b2, '__Host-spec_oauth');
    refused(await callback(a, g1.path, null), a);
    refused(await callback(a, g1.path, bind2), a); // the attacker's own cookie against a victim's state
    // a tampered verifier in the cookie
    const [s, v] = jar(b1, '__Host-spec_oauth').split('=')[1].split('.');
    refused(await callback(a, g1.path, `__Host-spec_oauth=${s}.${'B'.repeat(43)}`), a);
    expect(a.G.web.exchanges).toHaveLength(0);
    void v;
  });
});

describe('errors and the list (FR-1280, FR-1282)', () => {
  // R: FR-1280
  it('shows a plain sentence when the person refuses at github.com, and makes no session', async () => {
    const a = await go(); await allow(a, 'ada');
    a.G.web.deny = true;
    const b = await begin(a); const bind = jar(b, '__Host-spec_oauth');
    const g = await atGithub(a, b.headers.location);
    expect(g.back.searchParams.get('error')).toBe('access_denied');
    const cb = await callback(a, g.path, bind);
    expect(cb.status).toBe(200);
    expect(cb.headers['content-type']).toMatch(/text\/html/);
    expect(cb.text).toContain('The sign-in was refused on github.com.');
    expect(cb.text).toContain('id="go"');
    expect(cb.text).not.toMatch(/access_denied/);
    expect(a.sessionValue(cb)).toBeNull();
    expect(sessionsOf(a)).toEqual([]);
  });
  // R: FR-1282
  it('a person who is not on the list gets no session and the neutral sentence', async () => {
    const a = await go(); await allow(a, 'ada');
    const t = await trip(a, 'mallory');
    expect(t.cb.status).toBe(403);
    expect(t.cb.text).toContain('You are not on the list of people who may sign in here.');
    expect(t.session).toBeNull();
    expect(sessionsOf(a)).toEqual([]);
  });
  // R: FR-1282
  it('pins the numeric id: the same login with a different id is refused', async () => {
    const a = await go(); await allow(a, 'ada', 'bob');
    expect((await trip(a, 'ada')).session).toBeTruthy();
    a.G.users.ada.id = 99;
    const t = await trip(a, 'ada');
    expect(t.cb.status).toBe(403);
    expect(t.cb.text).toContain('is not the account that signed in under this name before');
    expect(t.session).toBeNull();
  });
  // R: FR-1280
  it('says GitHub could not be reached when it cannot be, and makes no session', async () => {
    const a = await go(); await allow(a, 'ada');
    a.G.failures.push({ match: (p) => p === '/user', status: 500, times: 1 });
    const t = await trip(a, 'ada');
    expect(t.cb.status).toBe(502);
    expect(t.cb.text).toContain('GitHub could not be reached just now');
    expect(t.session).toBeNull();
  });
  // R: FR-1282
  it('with nobody on the list there is nothing to sign in to: a sentence, no redirect', async () => {
    const a = await go();
    const b = await begin(a);
    expect(b.status).toBe(409); expect(b.headers.location).toBeUndefined();
    expect(b.text).toContain('Nobody has been set up to sign in yet');
  });
});

describe('the secret (FR-1283)', () => {
  // R: FR-1283
  it('without SPEC_GITHUB_CLIENT_SECRET, /auth/github says sign-in is not set up and never redirects', async () => {
    const a = await go({ env: {} }); await allow(a, 'ada');
    const b = await begin(a);
    expect(b.status).toBe(503);
    expect(b.headers.location).toBeUndefined();
    expect(cookies(b)).toEqual([]);
    expect(b.text.toLowerCase()).toContain('sign-in is not set up on this dashboard');
    expect(a.G.web.authorizeCalls).toHaveLength(0);
  });
  // R: FR-1283
  it('a placeholder client id is a half-config too: no redirect', async () => {
    const a = await go({ config: { connectors: { github: { client_id: 'PLACEHOLDER-vallarian-github-app-client-id' } } } }); await allow(a, 'ada');
    const b = await begin(a);
    expect(b.status).toBe(503); expect(b.headers.location).toBeUndefined();
  });
  // R: FR-1283
  it('the planted secret is in no response, log, error, page, cookie, state file or repo file after good and bad trips', async () => {
    const a = await go(); await allow(a, 'ada');
    const good = await trip(a, 'ada');
    await a.pub('/api/whoami', { session: good.session }); await a.pub('/home', { session: good.session }); await a.pub('/api/view', { session: good.session });
    await trip(a, 'mallory');
    a.G.web.secret = 'not-the-secret'; await trip(a, 'ada'); a.G.web.secret = SECRET; // GitHub refuses the exchange
    await callback(a, '/auth/github/callback?error=server_error&error_description=' + SECRET, null);
    await callback(a, `/auth/github/callback?code=${SECRET}&state=${SECRET}`, null);
    a.G.failures.push({ match: (p) => p === '/user', status: 500, times: 1 }); await trip(a, 'ada');
    await a.pub('/api/signout', { method: 'POST', session: good.session, body: {} });
    expect(a.G.sawSecret).toBe(true); // the exchange really did use it
    expect(a.responses.length).toBeGreaterThan(8);
    expect(a.responses.filter((r) => textHasSecret(r.text + JSON.stringify(r.headers), [SECRET])).map((r) => r.path)).toEqual([]);
    expect(findSecrets([a.dir, a.repo.root], [SECRET])).toEqual([]);
    expect(textHasSecret(a.notices.join('\n'), [SECRET])).toBe(false);
    expect(readFileSync(join(a.dir, 'auth.log'), 'utf8')).not.toContain(SECRET);
    // the settings file the secret must never be in
    expect(JSON.stringify(a.d.config || {})).not.toContain(SECRET);
  });
});

describe('Lax adds no CSRF hole (FR-1281, FR-1264)', () => {
  // R: FR-1264
  it('a cross-site POST that carries the session cookie is refused: a foreign Origin, no Origin, and the null Origin', async () => {
    const a = await go(); await allow(a, 'ada');
    const t = await trip(a);
    const body = { qid: 'fullScope', input: 'A' };
    for (const origin of ['https://evil.example', 'null', 'http://box.tailnet.ts.net:8448', null]) {
      const r = await a.pub('/api/answer', { method: 'POST', session: t.session, origin, body });
      expect(r.status, String(origin)).toBe(403);
    }
    expect((await a.pub('/api/signout', { method: 'POST', session: t.session, origin: 'https://evil.example', body: {} })).status).toBe(403);
    expect((await a.pub('/api/view', { session: t.session })).status).toBe(200); // still signed in: nothing was done
    expect((await a.pub('/api/answer', { method: 'POST', session: t.session, body })).status).toBe(200); // the same call from the public origin works
  });
});

describe('the local listener is unchanged (FR-1251, FR-1284)', () => {
  // R: FR-1284
  it('has no /auth/github route: a local request for it is answered as any unknown path is, with no redirect and no cookie', async () => {
    const a = await go(); await allow(a, 'ada');
    for (const p of ['/auth/github', '/auth/github/callback?code=x&state=y']) {
      const r = await a.local(p);
      const unknown = await a.local('/no/such/path');
      expect(r.status).toBe(unknown.status);
      expect(r.headers.location).toBeUndefined();
      expect(cookies(r)).toEqual([]);
    }
    expect((await a.local('/api/view')).status).toBe(200);
  });
});

describe('the page (FR-1285)', () => {
  // R: FR-1285
  it('the sign-in button is a plain link to /auth/github in the HTML the server sends, so it works with script off', async () => {
    const a = await go(); await allow(a, 'ada');
    const r = await a.pub('/');
    expect(r.status).toBe(200);
    expect(r.text).toMatch(/<a [^>]*id="go"[^>]*href="\/auth\/github"[^>]*>Sign in with GitHub<\/a>|<a [^>]*href="\/auth\/github"[^>]*id="go"[^>]*>Sign in with GitHub<\/a>/);
    expect(r.text).toContain('id="go-code"'); // the device-flow button stays beside it
  });
});
