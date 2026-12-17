import { describe, it, expect, afterEach } from 'vitest';
import http from 'node:http';
import { writeFileSync, readFileSync, mkdirSync, chmodSync, statSync, utimesSync } from 'node:fs';
import { join } from 'node:path';
import { AccessList } from '../src/auth/access.mjs';
import { Sessions } from '../src/auth/sessions.mjs';
import { Links } from '../src/auth/link.mjs';
import { AuthLog } from '../src/auth/log.mjs';
import { JsonStateFile, StateFileError, ensureDir } from '../src/auth/statefile.mjs';
import { main } from '../src/discover/spec-cli.mjs';
import { startAuth } from './helpers/auth-fixture.mjs';
import { req } from './helpers/dash-fixture.mjs';
import { clientKeyOf } from '../src/auth/door.mjs';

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

describe('the token is never taken on the public-facing listener (audit M3, spec 013 FR-1250, FR-1251)', () => {
  // R: FR-1250
  it('a request on the public listener with a local Host, a loopback peer and no forwarded header gets the door, never the token path', async () => {
    const a = await go();
    expect(a.d.publicPort).not.toBe(a.d.port);
    for (const host of [`127.0.0.1:${a.d.publicPort}`, `localhost:${a.d.publicPort}`, a.PUB_HOST]) {
      const api = await req(a.d.publicPort, { path: '/api/view', headers: { host, 'x-spec-token': a.d.token } });
      expect(api.status, host).toBe(401);
      expect(api.json().error).toBe('sign in required');
      const page = await req(a.d.publicPort, { path: `/?t=${a.d.token}`, headers: { host } });
      expect(page.text, host).toMatch(/Sign in with GitHub/);
      expect(page.headers['set-cookie']).toBeUndefined();
      const ck = await req(a.d.publicPort, { path: '/api/view', headers: { host, cookie: `spec_token_${a.d.publicPort}=${a.d.token}` } });
      expect(ck.status, host).toBe(401);
    }
    const post = await req(a.d.publicPort, { method: 'POST', path: '/api/answer', headers: { host: `127.0.0.1:${a.d.publicPort}`, origin: `http://127.0.0.1:${a.d.publicPort}`, 'x-spec-token': a.d.token, 'content-type': 'application/json' }, body: { qid: 'fullScope', input: 'A' } });
    expect(post.status).toBe(403); // not the public origin
  });
  // R: FR-1251
  it('the token-bearing local path is a listener of its own on 127.0.0.1, and it does not answer to the public Host', async () => {
    const a = await go();
    expect(a.d.localServer.address().address).toBe('127.0.0.1');
    expect((await a.local('/api/view')).status).toBe(200);
    expect((await a.local('/api/view', { headers: { host: a.PUB_HOST } })).status).toBe(403);
    expect((await a.local('/api/view', { headers: { 'x-forwarded-for': '198.51.100.7' } })).status).toBe(200); // a local request is what it was
    const swap = await req(a.d.port, { path: `/?t=${a.d.token}` });
    expect(swap.headers['set-cookie']).toEqual([`spec_token_${a.d.port}=${a.d.token}; Path=/; HttpOnly; SameSite=Strict`]);
    expect(a.d.url).toBe(`http://127.0.0.1:${a.d.port}/?t=${a.d.token}`);
  });
  // R: FR-1252
  it('with no public origin there is one listener and the dashboard is exactly what it was', async () => {
    const { startDashboard } = await import('../src/dashboard/server.mjs');
    const { makeRepo, authed } = await import('./helpers/dash-fixture.mjs');
    const repo = makeRepo();
    const d = await startDashboard({ root: repo.root, specDir: repo.dir, as: 'Eric', config: {}, env: {}, model: null });
    try {
      expect(d.localServer).toBeNull();
      expect(d.publicPort).toBe(d.port);
      expect((await req(d.port, { path: '/api/view', headers: authed(d, { 'x-forwarded-for': '198.51.100.7' }) })).status).toBe(200);
    } finally { await d.close(); }
  });
  // R: FR-1271
  it('in the operator\'s weaker mode the public listener takes the token, and only then', async () => {
    const a = await go({ env: { SPEC_DASHBOARD_PUBLIC_TOKEN: '1' } });
    expect((await a.pub('/api/view', { headers: { 'x-spec-token': a.d.token } })).status).toBe(200);
    expect((await a.pub('/api/view')).status).toBe(401);
    expect((await a.local('/api/view')).status).toBe(200);
  });
});

/** An event stream opened as a signed-in person; resolves `ended` when the server closes it. */
function stream(a, session) {
  return new Promise((ok, bad) => {
    const state = { ended: false, got: '' };
    const r = http.request({ host: '127.0.0.1', port: a.d.publicPort, path: '/api/events', headers: { host: a.PUB_HOST, cookie: `__Host-spec_session=${session}` } }, (res) => {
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

describe('the client a limit and a log line name is not what the client wrote (audit L1, spec 013 FR-1274)', () => {
  const fake = (peer, xff) => ({ socket: { remoteAddress: peer }, headers: xff === undefined ? {} : { 'x-forwarded-for': xff } });
  // R: FR-1274
  it('uses the socket\'s peer unless the peer is the loopback or a listed proxy, and then the LAST forwarded entry, never the first', () => {
    expect(clientKeyOf(fake('198.51.100.5', '1.1.1.1, 2.2.2.2'))).toBe('198.51.100.5'); // a client writing its own header
    expect(clientKeyOf(fake('127.0.0.1', '9.9.9.9, 203.0.113.7'))).toBe('203.0.113.7');
    expect(clientKeyOf(fake('::1', '203.0.113.7'))).toBe('203.0.113.7');
    expect(clientKeyOf(fake('127.0.0.1'))).toBe('127.0.0.1');
    expect(clientKeyOf(fake('192.0.2.9', '1.1.1.1, 203.0.113.8'), ['192.0.2.9'])).toBe('203.0.113.8');
    expect(clientKeyOf(fake('192.0.2.9', '1.1.1.1, 203.0.113.8'), [])).toBe('192.0.2.9');
  });
  // R: FR-1274
  it('a client that rotates a made-up first X-Forwarded-For entry cannot get round the per-client limit', async () => {
    const a = await go();
    const real = '203.0.113.50'; // the entry the proxy added
    for (let i = 0; i < 3; i++) expect((await a.pub('/api/signin/start', { method: 'POST', body: {}, headers: { 'x-forwarded-for': `10.9.${i}.1, ${real}` } })).status).toBe(200);
    const evaded = await a.pub('/api/signin/start', { method: 'POST', body: {}, headers: { 'x-forwarded-for': `10.9.99.1, ${real}` } });
    expect(evaded.status).toBe(429);
  });
  // R: FR-1274
  it('only a valid session earns a budget of its own: a signed-in person is not locked out by an anonymous flood, and a replayed binding cookie is counted against the global five', async () => {
    const a = await go();
    const mine = await a.start({ client: '203.0.113.60' }); // anyone gets a binding cookie from one start
    const bind = [].concat(mine.headers['set-cookie']).find((x) => BIND.test(x)).split(';')[0];
    const ada = (await new Sessions(a.dir, { now: () => a.clock.t }).create({ login: 'ada', id: 1 })).value;
    // the same cookie replayed from other clients: each is counted, so the sixth start in the minute is refused
    for (let i = 0; i < 4; i++) expect((await a.pub('/api/signin/start', { method: 'POST', body: {}, headers: { 'x-forwarded-for': `203.0.113.${70 + i}`, cookie: bind } })).status).toBe(200);
    const sixth = await a.pub('/api/signin/start', { method: 'POST', body: {}, headers: { 'x-forwarded-for': '203.0.113.80', cookie: bind } });
    expect(sixth.status).toBe(429);
    expect((await a.start({ client: '203.0.113.81' })).status).toBe(429); // a stranger waits
    const signed = await a.pub('/api/signin/start', { method: 'POST', body: {}, session: ada, headers: { 'x-forwarded-for': '203.0.113.61' } });
    expect(signed.status).toBe(200); // a session is a returning person
    for (let i = 0; i < 2; i++) await a.pub('/api/signin/start', { method: 'POST', body: {}, session: ada, headers: { 'x-forwarded-for': '203.0.113.61' } });
    expect((await a.pub('/api/signin/start', { method: 'POST', body: {}, session: ada, headers: { 'x-forwarded-for': '203.0.113.61' } })).status).toBe(429); // and still has a limit of their own
  });
  // R: FR-1274
  it('one open sign-in for each binding: a start from the same browser replaces its old one, so the store cannot be filled by replaying a cookie', async () => {
    const a = await go();
    const first = await a.start({ client: '203.0.113.90' });
    const bind = [].concat(first.headers['set-cookie']).find((x) => BIND.test(x)).split(';')[0];
    const ids = [first.json().signinId];
    for (let i = 0; i < 2; i++) { const r = await a.pub('/api/signin/start', { method: 'POST', body: {}, headers: { 'x-forwarded-for': `203.0.113.${91 + i}`, cookie: bind } }); expect(r.status).toBe(200); ids.push(r.json().signinId); expect(r.headers['set-cookie']).toContain(`${bind}; Path=/; Secure; HttpOnly; SameSite=Strict; Max-Age=900`); }
    expect(a.d.pendingSignins()).toBe(1);
    for (const old of ids.slice(0, -1)) expect((await a.pub('/api/signin/poll', { method: 'POST', body: { signinId: old }, headers: { cookie: bind } })).status).toBe(404);
    a.clock.t += 5100;
    expect((await a.pub('/api/signin/poll', { method: 'POST', body: { signinId: ids.at(-1) }, headers: { cookie: bind } })).status).toBe(200);
    // another browser has an entry of its own
    await a.start({ client: '203.0.113.99' });
    expect(a.d.pendingSignins()).toBe(2);
  });
  // R: FR-1274
  it('docs/SIGN-IN.md says the proxy must append to X-Forwarded-For, and what a proxy that copies the header costs', () => {
    const doc = readFileSync(join(process.cwd(), 'docs/SIGN-IN.md'), 'utf8');
    expect(doc).toMatch(/must APPEND to `X-Forwarded-For`/);
    expect(doc).toContain('$proxy_add_x_forwarded_for');
    expect(doc).toMatch(/Caddy/);
    expect(doc).toMatch(/copies the client's own header.*limit on new codes can be got round/s);
  });
});

describe('a phished device code is the one risk accepted for 1.0, and the operator can see it (audit M2, spec 013 FR-1266, FR-1269)', () => {
  const cli = async (a, ...args) => { const out = []; await main(['--root', a.repo.root, 'auth', ...args], { cwd: a.repo.root, env: a.env, now: () => a.clock.t, out: (s) => out.push(s), err: (s) => out.push(s) }); return out.join('\n'); };
  // R: FR-1266
  it('spec auth sessions shows each session\'s login, start time, client address and via GitHub or via link', async () => {
    const a = await go();
    const r = await a.signIn('ada');
    const lk = await new Links(a.dir, { now: () => a.clock.t }).create('Visitor Vi');
    await a.pub('/api/signin/link', { method: 'POST', body: { code: lk.code }, headers: { 'x-forwarded-for': '203.0.113.99' } });
    const out = await cli(a, 'sessions');
    expect(out).toMatch(/^ada \(Ada Lovelace\) {2}\[via GitHub\] {2}from 10\.1\.\d+\.\d+ {2}began \d{4}-\d{2}-\d{2} \d{2}:\d{2} UTC, last used/m);
    expect(out).toMatch(/^Visitor Vi {2}\[via link\] {2}from 203\.0\.113\.99 {2}began/m);
    expect(out).not.toContain(r.session);
  });
  // R: FR-1269
  it('every new sign-in writes an auth.log line with the login and the client address', async () => {
    const a = await go();
    await a.signIn('ada');
    expect(a.text('auth.log')).toMatch(/sign-in ada \(github\) from 10\.1\.\d+\.\d+$/m);
  });
  // R: FR-1263
  it('the signed-in page says who is signed in, and docs/SIGN-IN.md names the risk plainly under Known limits with the operator\'s response', () => {
    expect(readFileSync(join(process.cwd(), 'src/dashboard/public/signout.js'), 'utf8')).toContain('Signed in as');
    const doc = readFileSync(join(process.cwd(), 'docs/SIGN-IN.md'), 'utf8');
    const lim = doc.slice(doc.indexOf('## Known limits'));
    expect(lim.length).toBeGreaterThan(200);
    expect(lim).toMatch(/phish/i);
    expect(lim).toMatch(/spec auth sessions/);
    expect(lim).toMatch(/spec auth revoke/);
    expect(lim).toMatch(/spec auth remove/);
    expect(lim).toMatch(/never enter a code someone sent you|Never enter a code/i);
  });
});
