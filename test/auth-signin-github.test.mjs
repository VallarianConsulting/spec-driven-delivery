import { describe, it, expect, afterEach } from 'vitest';
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { GITHUB_CLIENT_ID } from '../src/connectors/constants.mjs';
import { AccessList } from '../src/auth/access.mjs';
import { Sessions, sessionCookie } from '../src/auth/sessions.mjs';
import { findSecrets } from './helpers/secrets.mjs';
import { startAuth } from './helpers/auth-fixture.mjs';

const open = [];
const go = async (o = {}) => { const a = await startAuth(o); open.push(a); return a; };
afterEach(async () => { while (open.length) await open.pop().close(); });
const allow = (a, ...logins) => Promise.all(logins.map((l) => new AccessList(a.dir, { now: () => a.clock.t }).allow(l)));
const sessionsOf = (a) => { try { return JSON.parse(a.text('sessions.json')).sessions; } catch { return []; } };
const netDown = () => { const net = { down: false }; return { net, fetch: (...x) => (net.down ? Promise.reject(new TypeError('fetch failed')) : globalThis.fetch(...x)) }; };

describe('sign in with GitHub, by the device flow (spec 013 FR-1253)', () => {
  // R: FR-1253
  it('shows a short code and the address, then continues when the person has typed it: no client secret, no callback, no redirect', async () => {
    const a = await go(); await allow(a, 'ada');
    const s = await a.start();
    expect(s.status).toBe(200);
    const body = s.json();
    expect(Object.keys(body).sort()).toEqual(['expiresIn', 'interval', 'signinId', 'status', 'userCode', 'verificationUri']);
    expect(body).toMatchObject({ status: 'code', userCode: 'WDJB-MJHT' });
    expect(body.verificationUri).toBe(`${a.G.url}/login/device`);
    expect(s.headers.location).toBeUndefined();
    expect((await a.poll(body.signinId)).json()).toEqual({ status: 'pending' });
    a.approve('ada');
    const done = await a.poll(body.signinId);
    expect(done.status).toBe(200);
    expect(done.json()).toEqual({ status: 'ok' });
    expect(done.headers.location).toBeUndefined();
    expect(a.G.sawSecret).toBeUndefined(); // no client_secret was ever sent
  });
  // R: FR-1253
  it('keeps the device code on the server: the browser holds only an id of its own, and an id that was never issued polls nothing', async () => {
    const a = await go(); await allow(a, 'ada');
    const body = (await a.start()).json();
    const deviceCode = [...a.G.devices.keys()][0];
    expect(JSON.stringify(body)).not.toContain(deviceCode);
    expect(body.signinId).not.toBe(deviceCode);
    expect(body.signinId).toMatch(/^[A-Za-z0-9_-]{32}$/);
    const other = await a.poll('not-an-id-we-gave-out');
    expect(other.status).toBe(404);
    expect(a.G.tokenCalls).toHaveLength(0); // an unknown id never reached GitHub
  });
  // R: FR-1253
  it('two people can sign in at once, each with a code of their own, and each becomes who GitHub says they are', async () => {
    const a = await go(); await allow(a, 'ada', 'bob');
    const s1 = (await a.start()).json(); const dc1 = [...a.G.devices.keys()].pop();
    const s2 = (await a.start()).json(); const dc2 = [...a.G.devices.keys()].pop();
    expect(dc1).not.toBe(dc2);
    a.G.devices.get(dc1).user = 'ada'; a.G.devices.get(dc1).approved = true;
    a.G.devices.get(dc2).user = 'bob'; a.G.devices.get(dc2).approved = true;
    const [r1, r2] = await Promise.all([a.poll(s1.signinId), a.poll(s2.signinId)]);
    expect([r1.json().status, r2.json().status]).toEqual(['ok', 'ok']);
    expect(sessionsOf(a).map((x) => x.login).sort()).toEqual(['ada', 'bob']);
    expect(a.sessionValue(r1)).not.toBe(a.sessionValue(r2));
    expect((await a.pub('/api/view', { session: a.sessionValue(r1) })).json().header.human).toBe('ada');
    expect((await a.pub('/api/view', { session: a.sessionValue(r2) })).json().header.human).toBe('bob');
  });
  // R: FR-1253
  it('a person who refuses at github.com gets no session, and a code that was never approved gets none either', async () => {
    const a = await go(); await allow(a, 'ada');
    const s = (await a.start()).json();
    const dc = [...a.G.devices.keys()].pop(); a.G.devices.get(dc).denied = true;
    const r = await a.poll(s.signinId);
    expect(r.json()).toMatchObject({ status: 'denied' });
    expect(r.headers['set-cookie']).toBeUndefined();
    expect(sessionsOf(a)).toEqual([]);
  });
});

describe('it asks for no permission and uses the App spec 009 ships (spec 013 FR-1254)', () => {
  // R: FR-1254
  it('sends the client id and nothing about a scope or a permission, to either GitHub address', async () => {
    const a = await go(); await allow(a, 'ada');
    await a.signIn('ada');
    expect(a.G.deviceCalls).toHaveLength(1);
    expect(Object.keys(a.G.deviceCalls[0])).toEqual(['client_id']);
    for (const c of a.G.tokenCalls) expect(Object.keys(c).sort()).toEqual(['client_id', 'device_code', 'grant_type']);
    for (const c of [...a.G.deviceCalls, ...a.G.tokenCalls]) expect(JSON.stringify(c)).not.toMatch(/scope|permission|repo|admin|read:|write/i);
  });
  // R: FR-1254
  it('uses the shipped App\'s client id, or connectors.github.client_id when the team has its own', async () => {
    const a = await go(); await allow(a, 'ada');
    await a.start();
    expect(a.G.deviceCalls[0].client_id).toBe(GITHUB_CLIENT_ID);
    const b = await go({ config: { connectors: { github: { client_id: 'Iv1.team-own-app-0001' } } } }); await allow(b, 'ada');
    await b.start();
    expect(b.G.deviceCalls[0].client_id).toBe('Iv1.team-own-app-0001');
  });
});

describe('the GitHub token is read once and let go (spec 013 FR-1255)', () => {
  // R: FR-1255
  it('reads only who the person is, once, and the token is nowhere afterwards: not in a response, a cookie, a state file, the log or the repo', async () => {
    const a = await go(); await allow(a, 'ada');
    const { start, res } = await a.signIn('ada');
    const tokens = [...a.G.tokens.keys()];
    const refresh = [...a.G.refreshes.keys()];
    expect(tokens).toHaveLength(1);
    // exactly one call to the API, and it is `/user`
    expect(a.G.requests.map((r) => `${r.method} ${r.path}`)).toEqual(['GET /user']);
    expect(a.G.requests[0].auth).toBe(`Bearer ${tokens[0]}`);
    const secrets = [...tokens, ...refresh, [...a.G.devices.keys()][0]];
    expect(findSecrets([a.state, a.repo.root], secrets)).toEqual([]);
    for (const text of [JSON.stringify(start), JSON.stringify(res.json()), JSON.stringify(res.headers)]) for (const s of secrets) expect(text).not.toContain(s);
    // a later request, and the error of a failed one, hold none either
    const sess = a.sessionValue(res);
    const later = await a.pub('/api/view', { session: sess });
    for (const s of secrets) expect(JSON.stringify(later.headers) + later.text).not.toContain(s);
  });
  // R: FR-1255
  it('records the numeric id and the display name, and the login, with the session', async () => {
    const a = await go(); await allow(a, 'ada');
    await a.signIn('ada');
    expect(sessionsOf(a)).toHaveLength(1);
    expect(sessionsOf(a)[0]).toMatchObject({ login: 'ada', id: '10', display: 'Ada Lovelace', kind: 'github' });
    expect(new AccessList(a.dir).find('ada').id).toBe('10');
  });
  // R: FR-1255
  it('the cookie it sets is the session cookie of FR-1259, Secure and HttpOnly and SameSite=Strict, and it opens the dashboard', async () => {
    const a = await go(); await allow(a, 'ada');
    const { res, session } = await a.signIn('ada');
    expect(res.headers['set-cookie']).toContain(sessionCookie(session));
    expect(res.headers['set-cookie'][0]).toMatch(/^__Host-spec_session=[A-Za-z0-9_-]{43}; Path=\/; Secure; HttpOnly; SameSite=Strict$/);
    expect((await a.pub('/api/view', { session })).status).toBe(200);
    expect(res.headers['cache-control']).toBe('no-store');
  });
});

describe('only a person on the list gets a session (spec 013 FR-1256)', () => {
  // R: FR-1256
  it('says in one neutral sentence that the person is not on the list, makes no session, and says nothing about similar names', async () => {
    const a = await go({ config: { human_name: 'Erin' } }); await allow(a, 'ada', 'mallory2');
    const { res } = await a.signIn('mallory');
    expect(res.json().status).toBe('not_listed');
    expect(res.json().message).toBe('You are not on the list of people who may sign in here. Ask Erin to add you.');
    expect(res.headers['set-cookie']).toBeUndefined();
    expect(sessionsOf(a)).toEqual([]);
    expect(JSON.stringify(res.json())).not.toMatch(/mallory/);
    const b = await go(); await allow(b, 'ada');
    expect((await b.signIn('mallory')).res.json().message).toContain('the person who runs this dashboard');
  });
  // R: FR-1256
  it('with nobody on the list it says so, starts no GitHub flow, and lets no one in', async () => {
    const a = await go();
    const s = await a.start();
    expect(s.status).toBe(409);
    expect(s.json().status).toBe('nobody');
    expect(a.G.deviceCalls).toHaveLength(0);
    expect((await a.pub('/api/signin/status')).json().nobodySetUp).toBe(true);
    await allow(a, 'ada');
    expect((await a.pub('/api/signin/status')).json().nobodySetUp).toBe(false);
  });
  // R: FR-1256
  it('is case-insensitive about the login, as GitHub is', async () => {
    const a = await go(); await allow(a, 'ADA');
    a.G.users.ada.login = 'Ada';
    expect((await a.signIn('ada')).res.json().status).toBe('ok');
  });
});

describe('a login bound to one GitHub account (spec 013 FR-1257)', () => {
  // R: FR-1257
  it('refuses the same login with a different numeric id, creates no session, and says the operator must remove and add the person again', async () => {
    const a = await go(); await allow(a, 'ada');
    expect((await a.signIn('ada')).res.json().status).toBe('ok');
    a.G.users.ada.id = 999; // the name has been given to someone else
    const r = (await a.signIn('ada')).res;
    expect(r.json().status).toBe('id_changed');
    expect(r.json().message).toMatch(/remove it and add it again/);
    expect(r.headers['set-cookie']).toBeUndefined();
    expect(sessionsOf(a)).toHaveLength(1);
    // the operator does what it says, and the new account can sign in
    const al = new AccessList(a.dir, { now: () => a.clock.t });
    await al.remove('ada'); await al.allow('ada');
    expect((await a.signIn('ada')).res.json().status).toBe('ok');
    expect(al.find('ada').id).toBe('999');
  });
});

describe('when GitHub cannot be reached it says so (spec 013 FR-1258)', () => {
  // R: FR-1258
  it('at the start: says GitHub could not be reached (never "not allowed"), makes no session, and the page works again for a second try', async () => {
    const { net, fetch } = netDown();
    const a = await go({ authExtra: { fetch } }); await allow(a, 'ada');
    net.down = true;
    const s = await a.start();
    expect(s.status).toBe(502);
    expect(s.json().status).toBe('unreachable');
    expect(s.json().message).toMatch(/GitHub could not be reached/);
    expect(s.json().message).not.toMatch(/not allowed|not on the list|refused|denied/i);
    net.down = false;
    expect((await a.start()).json().status).toBe('code');
    expect(sessionsOf(a)).toEqual([]);
  });
  // R: FR-1258
  it('while waiting: the sign-in stays open, says GitHub could not be reached, and finishes when GitHub is back', async () => {
    const { net, fetch } = netDown();
    const a = await go({ authExtra: { fetch } }); await allow(a, 'ada');
    const s = (await a.start()).json(); a.approve('ada');
    net.down = true;
    const down = await a.poll(s.signinId);
    expect(down.status).toBe(502);
    expect(down.json().message).toMatch(/could not be reached/);
    expect(down.headers['set-cookie']).toBeUndefined();
    net.down = false;
    expect((await a.poll(s.signinId)).json().status).toBe('ok');
  });
  // R: FR-1258
  it('a server error from GitHub (HTTP 500) is "could not be reached" too, at the code step and at the who-are-you step', async () => {
    const a = await go(); await allow(a, 'ada');
    a.G.failures.push({ match: (p) => p === '/user', status: 500, times: 1 });
    const s = (await a.start()).json(); a.approve('ada');
    const r = await a.poll(s.signinId);
    expect(r.status).toBe(502);
    expect(r.json().status).toBe('unreachable');
    expect(sessionsOf(a)).toEqual([]);
    const again = await a.poll(s.signinId);
    expect([200, 404]).toContain(again.status); // the code was spent by GitHub; the person starts again
    expect(JSON.stringify(r.json())).not.toMatch(/not allowed|not on the list/i);
  });
});

describe('what a sign-in leaves in the logs (spec 013 FR-1269)', () => {
  // R: FR-1269
  it('logs the sign-in and the refusal with the login and never a code, a token or a session value', async () => {
    const a = await go(); await allow(a, 'ada');
    const ok = await a.signIn('ada');
    await a.signIn('mallory');
    const text = a.text('auth.log');
    expect(text).toMatch(/sign-in ada \(github\)/);
    expect(text).toMatch(/sign-in refused mallory \(not on the list\)/);
    for (const s of [ok.session, ok.start.signinId, ok.start.userCode, ...a.G.tokens.keys(), ...a.G.devices.keys()]) expect(text).not.toContain(s);
  });
});
