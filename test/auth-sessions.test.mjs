import { describe, it, expect, afterEach } from 'vitest';
import { writeFileSync, readFileSync, chmodSync, statSync, existsSync, mkdirSync, symlinkSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { join } from 'node:path';
import { Sessions, sessionCookie, clearedCookie, cookieValue, COOKIE } from '../src/auth/sessions.mjs';
import { AccessList } from '../src/auth/access.mjs';
import { startAuth } from './helpers/auth-fixture.mjs';

const open = [];
const go = async (o) => { const a = await startAuth(o); open.push(a); return a; };
afterEach(async () => { while (open.length) await open.pop().close(); });
const H = 3600 * 1000; const D = 24 * H;
// a person with a session is on the list (a session of someone who is not is refused: FR-1263)
const sessions = (a, o = {}) => {
  const s = new Sessions(a.dir, { now: () => a.clock.t, ...o }); const create = s.create.bind(s);
  s.create = async (x) => { if (x.kind !== 'link') await new AccessList(a.dir, { now: () => a.clock.t }).allow(x.login); return create(x); };
  return s;
};
const mode = (p) => statSync(p).mode & 0o777;

describe('a session is 32 random bytes, kept only as a hash (spec 013 FR-1259)', () => {
  // R: FR-1259
  it('the cookie is __Host-spec_session with Secure, HttpOnly, SameSite=Strict and Path=/, and no Domain', () => {
    const c = sessionCookie('v'.repeat(43));
    expect(c.split('; ')).toEqual([`${COOKIE}=${'v'.repeat(43)}`, 'Path=/', 'Secure', 'HttpOnly', 'SameSite=Strict']);
    expect(COOKIE).toBe('__Host-spec_session');
    expect(c).not.toMatch(/Domain=/i);
    expect(clearedCookie()).toMatch(/Max-Age=0/);
    expect(clearedCookie()).toMatch(/Secure; HttpOnly; SameSite=Strict/);
  });
  // R: FR-1259
  it('the value is 32 random bytes (43 base64url characters, different every time) and the server stores only its SHA-256', async () => {
    const a = await go();
    const s = sessions(a);
    const one = await s.create({ login: 'ada', id: 1 });
    const two = await s.create({ login: 'ada', id: 1 });
    expect(one.value).toMatch(/^[A-Za-z0-9_-]{43}$/);
    expect(Buffer.from(one.value, 'base64url')).toHaveLength(32);
    expect(one.value).not.toBe(two.value);
    const text = a.text('sessions.json');
    expect(text).not.toContain(one.value);
    expect(text).toContain(createHash('sha256').update(one.value).digest('hex'));
    expect(mode(join(a.dir, 'sessions.json'))).toBe(0o600);
    expect(JSON.stringify(one.session)).not.toContain(one.value);
  });
  // R: FR-1259
  it('only the __Host- name is read: a cookie called spec_session, or one with a wrong length, is not a session', async () => {
    const a = await go();
    const { value } = await sessions(a).create({ login: 'ada', id: 1 });
    expect(cookieValue(`spec_session=${value}`)).toBeNull();
    expect(cookieValue(`${COOKIE}=${value}`)).toBe(value);
    expect(cookieValue(`${COOKIE}=short`)).toBeNull();
    const r = await a.pub('/api/view', { headers: { cookie: `spec_session=${value}` } });
    expect(r.status).toBe(401);
    expect((await a.pub('/api/view', { session: value })).status).toBe(200);
  });
  // R: FR-1259
  it('a session value never appears in an address: no response redirects or carries it in a Location header', async () => {
    const a = await go();
    const { value } = await sessions(a).create({ login: 'ada', id: 1 });
    for (const path of ['/', '/library', '/connections', '/api/view', '/api/specs']) {
      const r = await a.pub(path, { session: value });
      expect(r.headers.location).toBeUndefined();
      expect(JSON.stringify(r.headers)).not.toContain(value);
    }
  });
});

describe('a session ends by idle time and by age, and a restart does not end it (spec 013 FR-1260, FR-1261)', () => {
  // R: FR-1260
  it('ends after 8 hours without a request, and the ended session is removed from the file and its cookie refused', async () => {
    const a = await go();
    const { value } = await sessions(a).create({ login: 'ada', id: 1 });
    a.clock.t += 8 * H - 1000;
    expect((await a.pub('/api/view', { session: value })).status).toBe(200);
    a.clock.t += 8 * H + 1000; // 8h and a second since the last request
    const r = await a.pub('/api/view', { session: value });
    expect(r.status).toBe(401);
    expect(JSON.parse(a.text('sessions.json')).sessions).toEqual([]);
    a.clock.t += 1000;
    expect((await a.pub('/api/view', { session: value })).status).toBe(401); // refused for good
  });
  // R: FR-1260
  it('the idle time is measured from the last request: a person who keeps using it stays in, up to 7 days and not a second more', async () => {
    const a = await go();
    const { value } = await sessions(a).create({ login: 'ada', id: 1 });
    for (let i = 0; i < 27; i++) { a.clock.t += 6 * H; expect((await a.pub('/api/view', { session: value })).status, `after ${(i + 1) * 6} hours`).toBe(200); }
    // 27 x 6h = 162h = 6d18h: still in; the 7 days from the sign-in run out at 168h, and the next visit comes at 168h exactly plus a second
    a.clock.t += 6 * H + 1000;
    expect((await a.pub('/api/view', { session: value })).status).toBe(401);
  });
  // R: FR-1260
  it('a session ended by age is removed too, whatever its activity', async () => {
    const a = await go();
    const { value } = await sessions(a).create({ login: 'ada', id: 1 });
    a.clock.t += 7 * D + 1000;
    expect((await a.pub('/api/view', { session: value })).status).toBe(401);
    expect(JSON.parse(a.text('sessions.json')).sessions).toEqual([]);
  });
  // R: FR-1261
  it('a dashboard restart does not sign anyone out, and nothing about a session is kept only in memory', async () => {
    const a = await go();
    const { value } = await sessions(a).create({ login: 'ada', id: 1 });
    expect((await a.pub('/api/view', { session: value })).status).toBe(200);
    await a.restart();
    expect((await a.pub('/api/view', { session: value })).status).toBe(200);
  });
  // R: FR-1261
  it('lastSeen is written at most once a minute, so a busy page is not a write per request', async () => {
    const a = await go();
    const { value } = await sessions(a).create({ login: 'ada', id: 1 });
    const before = a.text('sessions.json');
    a.clock.t += 30 * 1000;
    await a.pub('/api/view', { session: value });
    expect(a.text('sessions.json')).toBe(before);
    a.clock.t += 31 * 1000;
    await a.pub('/api/view', { session: value });
    expect(a.text('sessions.json')).not.toBe(before);
  });
});

describe('every public response is private, and every change needs the session and the public origin (spec 013 FR-1264)', () => {
  // R: FR-1264
  it('sends Cache-Control: no-store and Referrer-Policy: no-referrer on every public response, signed in or not, success or refusal, font included', async () => {
    const a = await go();
    const { value } = await sessions(a).create({ login: 'ada', id: 1 });
    const rs = [
      await a.pub('/'), await a.pub('/api/view'), await a.pub('/signin.js'), await a.pub('/fonts/inter-latin-400-normal.woff2'),
      await a.pub('/', { session: value }), await a.pub('/api/view', { session: value }), await a.pub('/app.js', { session: value }), await a.pub('/api/report/spec.md', { session: value }),
      await a.pub('/api/answer', { method: 'POST', origin: 'https://evil.example', body: {} }), await a.pub('/api/nope', { session: value }),
    ];
    for (const r of rs) { expect(r.headers['cache-control']).toBe('no-store'); expect(r.headers['referrer-policy']).toBe('no-referrer'); }
  });
  // R: FR-1264
  it('a state change needs the session cookie AND an Origin equal to the public origin', async () => {
    const a = await go();
    const { value } = await sessions(a).create({ login: 'ada', id: 1 });
    const body = { qid: 'nope', input: 'A' };
    const ok = await a.pub('/api/answer', { method: 'POST', session: value, body });
    expect([400, 409]).toContain(ok.status); // it got through the door and was judged on its content
    expect((await a.pub('/api/answer', { method: 'POST', session: value, body, origin: 'https://evil.example' })).status).toBe(403);
    expect((await a.pub('/api/answer', { method: 'POST', session: value, body, origin: `http://127.0.0.1:${a.d.port}` })).status).toBe(403);
    expect((await a.pub('/api/answer', { method: 'POST', session: value, body, origin: null })).status).toBe(403);
    expect((await a.pub('/api/answer', { method: 'POST', body })).status).toBe(401); // right origin, no session
  });
});

describe('a damaged state file closes the public side and leaves the local side working (spec 013 FR-1272)', () => {
  for (const name of ['sessions.json', 'access.json', 'links.json']) {
    // R: FR-1272
    it(`${name} with the wrong mode: every public request gets a refusal naming the file and spec auth reset, the token is no way round it, the local side works, and the file is not repaired`, async () => {
      const a = await go();
      const f = join(a.dir, name);
      mkdirSync(a.dir, { recursive: true, mode: 0o700 });
      writeFileSync(f, name === 'sessions.json' ? '{"sessions":[]}' : name === 'access.json' ? '{"people":[]}' : '{"links":[]}', { mode: 0o644 }); chmodSync(f, 0o644);
      for (const path of ['/', '/api/view', '/signin.js', '/fonts/inter-latin-400-normal.woff2', '/api/signin/status']) {
        const r = await a.pub(path, { headers: { 'x-spec-token': a.d.token } });
        expect(r.status, path).toBe(503);
        expect(r.text, path).toContain(name);
        expect(r.text, path).toContain('spec auth reset');
        expect(r.headers['cache-control']).toBe('no-store');
      }
      expect((await a.local('/api/view')).status).toBe(200);
      expect((await a.local('/')).status).toBe(200);
      expect(mode(f)).toBe(0o644);
    });
  }
  // R: FR-1272
  it('a symlinked state file is refused the same way, and its target is untouched', async () => {
    const a = await go();
    const real = join(a.state, 'real.json'); writeFileSync(real, '{"sessions":[]}', { mode: 0o600 });
    mkdirSync(a.dir, { recursive: true, mode: 0o700 });
    symlinkSync(real, join(a.dir, 'sessions.json'));
    const r = await a.pub('/api/view');
    expect(r.status).toBe(503);
    expect(readFileSync(real, 'utf8')).toBe('{"sessions":[]}');
    expect(existsSync(join(a.dir, 'sessions.json'))).toBe(true);
  });
});
