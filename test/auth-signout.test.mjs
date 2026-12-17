import { describe, it, expect, afterEach } from 'vitest';
import { Sessions, clearedCookie } from '../src/auth/sessions.mjs';
import { AccessList } from '../src/auth/access.mjs';
import { startAuth } from './helpers/auth-fixture.mjs';

const open = [];
const go = async (o = {}) => { const a = await startAuth(o); open.push(a); return a; };
afterEach(async () => { while (open.length) await open.pop().close(); });
const made = async (a, login, extra = {}) => { if (extra.kind !== 'link') await new AccessList(a.dir, { now: () => a.clock.t }).allow(login); return (await new Sessions(a.dir, { now: () => a.clock.t }).create({ login, id: login.length, ...extra })).value; };
// the operator's `spec auth` is another process: it opens the same files by itself
const operator = (a) => new Sessions(a.dir, { now: () => a.clock.t });
const SIGNIN = /Sign in with GitHub/;
const left = (a) => JSON.parse(a.text('sessions.json')).sessions.map((s) => s.login).sort();

describe('sign out ends the session at once (spec 013 FR-1263)', () => {
  // R: FR-1263
  it('POST /api/signout ends that session, clears the cookie, and the next request with it gets the sign-in page', async () => {
    const a = await go();
    const ada = await made(a, 'ada');
    expect((await a.pub('/api/view', { session: ada })).status).toBe(200);
    const out = await a.pub('/api/signout', { method: 'POST', session: ada, body: {} });
    expect(out.status).toBe(200);
    expect(out.headers['set-cookie']).toEqual([clearedCookie()]);
    expect(out.headers['cache-control']).toBe('no-store');
    expect((await a.pub('/', { session: ada })).text).toMatch(SIGNIN);
    expect((await a.pub('/api/view', { session: ada })).status).toBe(401);
    expect(left(a)).toEqual([]);
  });
  // R: FR-1263
  it('ends only that session: another browser of the same person, and everyone else, stay in', async () => {
    const a = await go();
    const one = await made(a, 'ada'); const two = await made(a, 'ada'); const bob = await made(a, 'bob');
    await a.pub('/api/signout', { method: 'POST', session: one, body: {} });
    expect((await a.pub('/api/view', { session: one })).status).toBe(401);
    expect((await a.pub('/api/view', { session: two })).status).toBe(200);
    expect((await a.pub('/api/view', { session: bob })).status).toBe(200);
  });
  // R: FR-1263
  it('is a POST from the public origin with the session: a GET, a missing session or another origin signs nobody out', async () => {
    const a = await go();
    const ada = await made(a, 'ada');
    expect((await a.pub('/api/signout', { session: ada })).status).not.toBe(200);
    expect((await a.pub('/api/signout', { method: 'POST', body: {} })).status).toBe(401);
    expect((await a.pub('/api/signout', { method: 'POST', session: ada, origin: 'https://evil.example', body: {} })).status).toBe(403);
    expect((await a.pub('/api/view', { session: ada })).status).toBe(200);
  });
  // R: FR-1263
  it('is not on the local address: a local request has no session to end', async () => {
    const a = await go();
    expect((await a.local('/api/signout', { method: 'POST', body: {} })).status).toBe(404);
  });
});

describe('the operator ends sessions at once from another process (spec 013 FR-1263)', () => {
  // R: FR-1263
  it('removing or revoking a person ends every session of theirs and no one else\'s, on the next request', async () => {
    const a = await go();
    const ada1 = await made(a, 'ada'); const ada2 = await made(a, 'ada'); const bob = await made(a, 'bob');
    expect(await operator(a).endFor('ADA')).toBe(2);
    for (const s of [ada1, ada2]) { expect((await a.pub('/api/view', { session: s })).status).toBe(401); expect((await a.pub('/', { session: s })).text).toMatch(SIGNIN); }
    expect((await a.pub('/api/view', { session: bob })).status).toBe(200);
    expect(left(a)).toEqual(['bob']);
  });
  // R: FR-1263
  it('a reset ends every session, and the list with it, so a cookie from before is worth nothing', async () => {
    const a = await go();
    const ada = await made(a, 'ada'); const bob = await made(a, 'bob');
    await new AccessList(a.dir).allow('ada');
    expect(await operator(a).endAll()).toBe(2);
    for (const s of [ada, bob]) expect((await a.pub('/api/view', { session: s })).status).toBe(401);
  });
  // R: FR-1263
  it('ends a person whose access was taken away: after remove, the same cookie is refused even though the file still named them a minute ago', async () => {
    const a = await go();
    const ada = await made(a, 'ada');
    const al = new AccessList(a.dir); await al.allow('ada');
    expect((await a.pub('/api/view', { session: ada })).status).toBe(200);
    await al.remove('ada'); await operator(a).endFor('ada');
    expect((await a.pub('/api/view', { session: ada })).status).toBe(401);
  });
  // R: FR-1263
  it('a session of a person who is no longer on the list is refused even if the operator only edited the list (the list is checked on each request)', async () => {
    const a = await go();
    const al = new AccessList(a.dir); await al.allow('ada');
    const ada = await made(a, 'ada', { kind: 'github' });
    expect((await a.pub('/api/view', { session: ada })).status).toBe(200);
    await al.remove('ada'); // the operator forgot to end the session
    expect((await a.pub('/api/view', { session: ada })).status).toBe(401);
  });
});

describe('sign out is logged without a secret (spec 013 FR-1269)', () => {
  // R: FR-1269
  it('writes the person to auth.log, never the session', async () => {
    const a = await go();
    const ada = await made(a, 'ada');
    await a.pub('/api/signout', { method: 'POST', session: ada, body: {} });
    expect(a.text('auth.log')).toMatch(/sign-out ada/);
    expect(a.text('auth.log')).not.toContain(ada);
  });
});
