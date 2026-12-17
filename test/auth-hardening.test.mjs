import { describe, it, expect, afterEach } from 'vitest';
import http from 'node:http';
import { writeFileSync, readFileSync, mkdirSync, chmodSync, statSync, utimesSync } from 'node:fs';
import { join } from 'node:path';
import { AccessList } from '../src/auth/access.mjs';
import { Sessions } from '../src/auth/sessions.mjs';
import { AuthLog } from '../src/auth/log.mjs';
import { JsonStateFile, StateFileError, ensureDir } from '../src/auth/statefile.mjs';
import { main } from '../src/discover/spec-cli.mjs';
import { startAuth } from './helpers/auth-fixture.mjs';
import { req } from './helpers/dash-fixture.mjs';

const open = [];
const go = async (o = {}) => { const a = await startAuth(o); open.push(a); await new AccessList(a.dir, { now: () => a.clock.t }).allow('ada'); return a; };
afterEach(async () => { while (open.length) await open.pop().close(); });
const BIND = /^__Host-spec_signin=/;
const mode = (p) => statSync(p).mode & 0o777;

describe('a sign-in belongs to the browser that started it (audit M2)', () => {
  // R: FR-1253
  it('the start sets a short-lived HttpOnly __Host- binding cookie, Secure, SameSite=Strict, no Domain, and the poll gives nothing without it', async () => {
    const a = await go();
    const s = await a.start();
    const c = [].concat(s.headers['set-cookie']).find((x) => BIND.test(x));
    expect(c).toMatch(/^__Host-spec_signin=[A-Za-z0-9_-]{43}; Path=\/; Secure; HttpOnly; SameSite=Strict; Max-Age=900$/);
    expect(JSON.stringify(s.json())).not.toContain(c.split(';')[0].split('=')[1]);
    const id = s.json().signinId;
    a.approve('ada');
    // someone who was given the code (or the id) but is not the browser that started it
    expect((await a.poll(id, { bind: null })).status).toBe(404);
    expect((await a.poll(id, { bind: 'A'.repeat(43) })).status).toBe(404);
    expect((await a.poll(id, { advance: 0 })).status).toBe(200); // the browser that started it still gets in
  });
  // R: FR-1253
  it('a phished user code hands the attacker nothing: the attacker polls with the victim\'s sign-in id and their own cookie, after the victim approved at GitHub, and gets no session', async () => {
    const a = await go();
    const victim = await a.start(); const id = victim.json().signinId;
    const mine = await a.start();
    const attackerCookie = [].concat(mine.headers['set-cookie']).find((x) => BIND.test(x)).split(';')[0].slice('__Host-spec_signin='.length);
    a.G.devices.get([...a.G.devices.keys()][0]).user = 'ada'; a.G.devices.get([...a.G.devices.keys()][0]).approved = true; // the victim types the code
    const stolen = await a.poll(id, { bind: attackerCookie });
    expect(stolen.status).toBe(404);
    expect(stolen.headers['set-cookie']).toBeUndefined();
    expect(JSON.parse((() => { try { return a.text('sessions.json'); } catch { return '{"sessions":[]}'; } })()).sessions).toEqual([]);
    // the attacker's tries did not use the sign-in up: the victim's own browser still finishes it
    const right = await a.poll(id, { advance: 0 });
    expect(right.json().status).toBe('ok');
    expect([].concat(right.headers['set-cookie']).some((x) => /^__Host-spec_signin=; .*Max-Age=0/.test(x))).toBe(true); // the binding is cleared
    expect([].concat(right.headers['set-cookie']).some((x) => x.startsWith('__Host-spec_session='))).toBe(true);
  });
  // R: FR-1253
  it('the sign-in page warns in one line to enter only a code you started there, and docs/SIGN-IN.md says why', () => {
    const page = readFileSync(join(process.cwd(), 'src/dashboard/public/signin.html'), 'utf8');
    expect(page).toMatch(/Only enter a code you started here yourself\./);
    const doc = readFileSync(join(process.cwd(), 'docs/SIGN-IN.md'), 'utf8');
    expect(doc).toMatch(/binding cookie/i);
    expect(doc).toMatch(/only enter a code you started/i);
  });
});

describe('one client cannot use up everyone\'s codes (audit L1, spec 013 FR-1274)', () => {
  // R: FR-1274
  it('three new codes a minute for each client, the fourth from that client waits, another client is not held up, and the dashboard-wide five is still the backstop', async () => {
    const a = await go();
    for (let i = 0; i < 3; i++) expect((await a.start({ client: '203.0.113.1' })).status).toBe(200);
    const fourth = await a.start({ client: '203.0.113.1' });
    expect(fourth.status).toBe(429);
    expect(fourth.json().message).toMatch(/Wait \d+ seconds? and try again/);
    expect((await a.start({ client: '203.0.113.2' })).status).toBe(200);
    expect((await a.start({ client: '203.0.113.3' })).status).toBe(200); // five in all now
    expect((await a.start({ client: '203.0.113.4' })).status).toBe(429); // the whole-dashboard limit
    a.clock.t += 61 * 1000;
    expect((await a.start({ client: '203.0.113.1' })).status).toBe(200);
  });
});

describe('a request a proxy forwarded is not a local request (audit M3, spec 013 FR-1251)', () => {
  const forwarded = [{ 'x-forwarded-for': '198.51.100.7' }, { 'x-forwarded-host': 'box.tailnet.ts.net' }, { forwarded: 'for=198.51.100.7;host=box.tailnet.ts.net' }, { 'x-real-ip': '198.51.100.7' }, { 'x-forwarded-proto': 'https' }];
  // R: FR-1251
  it('a request with a local Host, the right token and a sign of a proxy gets the sign-in page or a 401, never the token path', async () => {
    const a = await go();
    for (const h of forwarded) {
      const api = await a.local('/api/view', { headers: h });
      expect(api.status, JSON.stringify(h)).toBe(401);
      expect(api.json().error).toBe('sign in required');
      const page = await req(a.d.port, { path: `/?t=${a.d.token}`, headers: h });
      expect(page.text, JSON.stringify(h)).toMatch(/Sign in with GitHub/);
      expect(page.headers['set-cookie']).toBeUndefined();
    }
  });
  // R: FR-1251
  it('a genuine loopback request, with no sign of a proxy, is byte for byte what it was', async () => {
    const a = await go();
    expect((await a.local('/api/view')).status).toBe(200);
    const swap = await req(a.d.port, { path: `/?t=${a.d.token}` });
    expect(swap.status).toBe(200);
    expect(swap.headers['set-cookie']).toEqual([`spec_token_${a.d.port}=${a.d.token}; Path=/; HttpOnly; SameSite=Strict`]);
    expect((await a.local('/api/view', { headers: { host: `localhost:${a.d.port}` } })).status).toBe(200);
  });
  // R: FR-1252
  it('with no public origin there is no door and a forwarded header changes nothing', async () => {
    const { startDashboard } = await import('../src/dashboard/server.mjs');
    const { makeRepo, authed } = await import('./helpers/dash-fixture.mjs');
    const repo = makeRepo();
    const d = await startDashboard({ root: repo.root, specDir: repo.dir, as: 'Eric', config: {}, env: {}, model: null });
    try { expect((await req(d.port, { path: '/api/view', headers: authed(d, { 'x-forwarded-for': '198.51.100.7' }) })).status).toBe(200); } finally { await d.close(); }
  });
  // R: FR-1271
  it('in the operator\'s weaker mode the token is the control, so a forwarded request with the token is accepted there as it was', async () => {
    const a = await go({ env: { SPEC_DASHBOARD_PUBLIC_TOKEN: '1' } });
    expect((await a.local('/api/view', { headers: { 'x-forwarded-for': '198.51.100.7' } })).status).toBe(200);
    expect((await a.local('/api/view', { headers: { 'x-forwarded-for': '198.51.100.7' }, token: false })).status).toBe(401);
  });
});

/** An event stream opened as a signed-in person; resolves `ended` when the server closes it. */
function stream(a, session) {
  return new Promise((ok, bad) => {
    const state = { ended: false, got: '' };
    const r = http.request({ host: '127.0.0.1', port: a.d.port, path: '/api/events', headers: { host: a.PUB_HOST, cookie: `__Host-spec_session=${session}` } }, (res) => {
      state.status = res.statusCode;
      res.on('data', (c) => { state.got += c; });
      res.on('end', () => { state.ended = true; }); res.on('close', () => { state.ended = true; });
      ok({ state, req: r });
    });
    r.on('error', () => { state.ended = true; });
    r.end();
    setTimeout(() => bad(new Error('no stream')), 5000);
  });
}
const until = async (f, ms = 3000) => { const t = Date.now(); while (Date.now() - t < ms) { if (f()) return true; await new Promise((r) => setTimeout(r, 20)); } return f(); };

describe('an event stream ends with its session (audit L3, spec 013 FR-1263)', () => {
  const live = async (o = {}) => { const a = await go({ authExtra: { sseCheckMs: 40 }, ...o }); await new AccessList(a.dir, { now: () => a.clock.t }).allow('bob'); return a; };
  const made = async (a, login) => (await new Sessions(a.dir, { now: () => a.clock.t }).create({ login, id: login.length })).value;
  // R: FR-1263
  it('signing out closes that person\'s stream at once, and not another person\'s', async () => {
    const a = await live(); const ada = await made(a, 'ada'); const bob = await made(a, 'bob');
    const sa = await stream(a, ada); const sb = await stream(a, bob);
    expect(sa.state.status).toBe(200); expect(sa.state.got).toContain('event: hello');
    await a.pub('/api/signout', { method: 'POST', session: ada, body: {} });
    expect(await until(() => sa.state.ended)).toBe(true);
    await new Promise((r) => setTimeout(r, 150));
    expect(sb.state.ended).toBe(false);
    sb.req.destroy();
  });
  // R: FR-1263
  it('the operator\'s revoke, remove and reset each close the stream (they run in another process)', async () => {
    const a = await live();
    const op = new Sessions(a.dir, { now: () => a.clock.t });
    const ada = await made(a, 'ada'); const s1 = await stream(a, ada);
    await op.endFor('ada');
    expect(await until(() => s1.state.ended)).toBe(true);
    const bob = await made(a, 'bob'); const s2 = await stream(a, bob);
    await new AccessList(a.dir, { now: () => a.clock.t }).remove('bob'); // removed from the list, sessions not even ended
    expect(await until(() => s2.state.ended)).toBe(true);
    const ada2 = await made(a, 'ada'); const s3 = await stream(a, ada2);
    await op.endAll();
    expect(await until(() => s3.state.ended)).toBe(true);
  });
  // R: FR-1260
  it('an expired session closes its stream, and the stream itself does not keep the session alive', async () => {
    const a = await live(); const ada = await made(a, 'ada');
    const s = await stream(a, ada);
    a.clock.t += 8 * 3600 * 1000 + 1000; // idle for eight hours with the stream open
    expect(await until(() => s.state.ended)).toBe(true);
  });
  // R: FR-1272
  it('a damaged state file closes the streams too', async () => {
    const a = await live(); const ada = await made(a, 'ada');
    const s = await stream(a, ada);
    chmodSync(join(a.dir, 'sessions.json'), 0o644);
    expect(await until(() => s.state.ended)).toBe(true);
  });
});

describe('the state folder, the log and the lock are checked (audit L5, spec 013 FR-1261)', () => {
  // R: FR-1261
  it('an existing state folder must be exactly 0700, and is not repaired; the CLI and the public side say so', async () => {
    const a = await go();
    await new AccessList(a.dir).allow('bob');
    chmodSync(a.dir, 0o755);
    expect(() => ensureDir(a.dir)).toThrow(StateFileError);
    expect(() => ensureDir(a.dir)).toThrow(/mode 755, must be exactly 0700/);
    expect(mode(a.dir)).toBe(0o755);
    const err = [];
    const code = await main(['--root', a.repo.root, 'auth', 'allow', 'carol'], { cwd: a.repo.root, env: a.env, out: () => {}, err: (s) => err.push(s) });
    expect(code).toBe(2);
    expect(err.join('\n')).toMatch(/must be exactly 0700/);
    expect((await a.pub('/api/view')).status).toBe(503);
    expect((await a.local('/api/view')).status).toBe(200);
    chmodSync(a.dir, 0o700);
  });
  // R: FR-1269
  it('an existing auth.log must be ours with mode exactly 0600, or nothing is appended and it is not repaired', async () => {
    const a = await go();
    const log = new AuthLog(a.dir);
    expect(log.append('first', 'line')).toBe(true);
    chmodSync(join(a.dir, 'auth.log'), 0o644);
    const before = readFileSync(join(a.dir, 'auth.log'), 'utf8');
    expect(log.append('second', 'line')).toBe(false);
    expect(readFileSync(join(a.dir, 'auth.log'), 'utf8')).toBe(before);
    expect(mode(join(a.dir, 'auth.log'))).toBe(0o644);
  });
  // R: FR-1261
  it('a stale lock is taken over only when the process that made it is dead: a live owner\'s lock is waited for, a dead one\'s is removed', async () => {
    const a = await go();
    const f = join(a.dir, 'n.json');
    const lock = `${f}.lock`;
    writeFileSync(lock, String(process.pid), { mode: 0o600 });
    const old = new Date(Date.now() - 60000); utimesSync(lock, old, old);
    const live = new JsonStateFile(f, { empty: () => ({ n: 0 }), staleMs: 50, waitMs: 150 });
    await expect(live.update((s) => s)).rejects.toThrow(/busy/);
    expect(readFileSync(lock, 'utf8')).toBe(String(process.pid));
    writeFileSync(lock, '2147483646', { mode: 0o600 }); utimesSync(lock, old, old); // a process that is not there
    await live.update((s) => ({ n: s.n + 1 }));
    expect(live.read().n).toBe(1);
    writeFileSync(lock, 'not a pid', { mode: 0o600 }); utimesSync(lock, old, old);
    await live.update((s) => ({ n: s.n + 1 }));
    expect(live.read().n).toBe(2);
  });
});
