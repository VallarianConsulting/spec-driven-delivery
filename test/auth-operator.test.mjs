import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { mkdtempSync, rmSync, writeFileSync, readFileSync, existsSync, realpathSync, mkdirSync, symlinkSync, chmodSync, readdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { main } from '../src/discover/spec-cli.mjs';
import { stateDir, JsonStateFile } from '../src/auth/statefile.mjs';
import { Sessions } from '../src/auth/sessions.mjs';
import { AccessList } from '../src/auth/access.mjs';
import { makeRepo, req } from './helpers/dash-fixture.mjs';
import { startAuth } from './helpers/auth-fixture.mjs';

const open = [];
afterEach(async () => { while (open.length) await open.pop().close(); });
const go = async (o = {}) => { const a = await startAuth(o); open.push(a); return a; };
const operator = async (a, args, o = {}) => {
  const out = []; const err = [];
  const code = await main(['--root', a.repo.root, 'auth', ...args], { cwd: a.repo.root, env: a.env, out: (s) => out.push(String(s)), err: (s) => err.push(String(s)), ...o });
  return { code, out: out.join('\n'), err: err.join('\n') };
};
const names = (a) => (existsSync(a.dir) ? readdirSync(a.dir).sort() : []);

describe('spec auth reset works with nothing else working (spec 013 FR-1267)', () => {
  // R: FR-1267
  it('deletes the access list, every session and every pending link, offline, and tells the operator the next command', async () => {
    const a = await go();
    await new AccessList(a.dir).allow('ada');
    const { value } = await new Sessions(a.dir, { now: () => a.clock.t }).create({ login: 'ada', id: 1 });
    await new JsonStateFile(join(a.dir, 'links.json'), { empty: () => ({ links: [] }) }).update((s) => { s.links = [{ hash: 'x'.repeat(64), name: 'Visitor', expiresAt: a.clock.t + 1000 }]; return s; });
    expect((await a.pub('/api/view', { session: value })).status).toBe(200);
    const realFetch = globalThis.fetch; globalThis.fetch = () => { throw new Error('reset must not use the network'); };
    let r;
    try { r = await operator(a, ['reset']); } finally { globalThis.fetch = realFetch; }
    expect(r.code).toBe(0);
    expect(r.out).toMatch(/Deleted the access list, 1 session and 1 pending link/);
    expect(r.out).toContain('spec auth allow <github-login>');
    expect(names(a).filter((n) => /^(access|sessions|links)\.json/.test(n))).toEqual([]);
    expect((await a.pub('/api/view', { session: value })).status).toBe(401); // the open session ended with the file
    expect((await a.pub('/api/signin/status')).json().nobodySetUp).toBe(true);
    expect(a.text('auth.log')).toMatch(/user=\S+ reset$/m);
  });
  // R: FR-1267
  it('runs with a broken spec.config.json and with files that fail every rule: a link, the wrong mode, text that is not JSON, a folder', async () => {
    const a = await go();
    mkdirSync(a.dir, { recursive: true, mode: 0o700 });
    writeFileSync(join(a.repo.root, 'spec.config.json'), '{ not json at all');
    const real = join(a.state, 'real'); writeFileSync(real, 'precious', { mode: 0o600 });
    symlinkSync(real, join(a.dir, 'access.json'));
    writeFileSync(join(a.dir, 'sessions.json'), '{"sessions":[]}', { mode: 0o644 }); chmodSync(join(a.dir, 'sessions.json'), 0o644);
    mkdirSync(join(a.dir, 'links.json'));
    expect((await a.pub('/api/view')).status).toBe(503); // closed, as it should be
    const r = await operator(a, ['reset']);
    expect(r.code).toBe(0);
    expect(names(a).filter((n) => /^(access|sessions|links)\.json/.test(n))).toEqual([]);
    expect(readFileSync(real, 'utf8')).toBe('precious'); // the link was removed, never followed
    expect((await a.pub('/api/view')).status).toBe(401); // the public side is open again, with no restart
    expect((await a.pub('/')).text).toMatch(/Sign in with GitHub/);
  });
  // R: FR-1267
  it('takes away a stale lock a dead process left, keeps the token and the log, and works on a machine that has never had sign-in', async () => {
    const a = await go();
    mkdirSync(a.dir, { recursive: true, mode: 0o700 });
    writeFileSync(join(a.dir, 'access.json.lock'), '1', { mode: 0o600 });
    writeFileSync(join(a.dir, 'token'), 'T'.repeat(40) + '\n', { mode: 0o600 });
    writeFileSync(join(a.dir, 'auth.log'), 'earlier line\n', { mode: 0o600 });
    expect((await operator(a, ['reset'])).code).toBe(0);
    expect(names(a)).toEqual(['auth.log', 'token']);
    expect(readFileSync(join(a.dir, 'auth.log'), 'utf8')).toMatch(/^earlier line\n/);
    const fresh = await go();
    const r = await operator(fresh, ['reset']);
    expect(r.code).toBe(0);
    expect(r.out).toMatch(/Nothing to delete/);
    expect(r.out).toContain('spec auth allow <github-login>');
  });
  // R: FR-1267
  it('is refused to an agent and to another account, and a state folder that is a link is not followed', async () => {
    const a = await go();
    await new AccessList(a.dir).allow('ada');
    expect((await operator(a, ['reset'], { forcedBy: 'agent' })).code).toBe(1);
    const mine = typeof process.getuid === 'function' ? process.getuid() : 0;
    expect((await operator(a, ['reset'], { auth: { uid: mine + 1 } })).code).toBe(2);
    expect(new AccessList(a.dir).find('ada')).not.toBeNull();
    const b = await go();
    const elsewhere = join(b.state, 'elsewhere'); mkdirSync(elsewhere); writeFileSync(join(elsewhere, 'access.json'), 'precious');
    mkdirSync(join(b.state, 'spec-dashboard'), { recursive: true });
    symlinkSync(elsewhere, b.dir);
    expect((await operator(b, ['reset'])).code).toBe(2);
    expect(readFileSync(join(elsewhere, 'access.json'), 'utf8')).toBe('precious');
  });
});

describe('a local request gets in whatever the sign-in state (spec 013 FR-1267)', () => {
  // R: FR-1267
  it('with a damaged state, an empty list and GitHub unreachable, the local side still answers with the token', async () => {
    const a = await go({ authExtra: { fetch: () => Promise.reject(new TypeError('fetch failed')) } });
    mkdirSync(a.dir, { recursive: true, mode: 0o700 });
    writeFileSync(join(a.dir, 'access.json'), 'garbage', { mode: 0o600 });
    expect((await a.local('/api/view')).status).toBe(200);
    expect((await a.local('/')).status).toBe(200);
    expect((await a.pub('/api/view')).status).toBe(503);
  });
  // R: FR-1267
  it('with the settings file broken after the dashboard started, and with it broken at start under safe mode, the local token still opens it', async () => {
    const a = await go();
    writeFileSync(join(a.repo.root, 'spec.config.json'), '{ broken');
    expect((await a.local('/api/view')).status).toBe(200);
    // at start: the CLI refuses a broken file, and SPEC_SAFE_MODE=1 is the way in that spec 009 gave; it still opens the dashboard locally
    const out = []; let server;
    const code = await main(['--root', a.repo.root, 'dashboard', '--no-open', '--as', 'Eric'], { cwd: a.repo.root, env: { XDG_STATE_HOME: a.state, SPEC_SAFE_MODE: '1' }, out: (s) => out.push(s), err: (s) => out.push(s), onServer: (d) => { server = d; } });
    expect(code).toBe(0);
    try { expect((await req(server.port, { path: '/api/view', headers: { 'x-spec-token': server.token } })).status).toBe(200); } finally { await server.close(); }
    const refused = await main(['--root', a.repo.root, 'dashboard', '--no-open'], { cwd: a.repo.root, env: { XDG_STATE_HOME: a.state }, out: () => {}, err: (s) => out.push(s) });
    expect(refused).toBe(2);
    expect(out.join('\n')).toMatch(/SPEC_SAFE_MODE=1/);
  });
  // R: FR-1267
  it('no setting of spec.config.json switches the local door off: the dashboard keys that exist change nothing about it', async () => {
    for (const dashboard of [{ idle_minutes: 0, persist_token: true }, { public_origin: 'https://box.tailnet.ts.net:8448' }]) {
      const a = await go({ config: { dashboard } });
      expect((await a.local('/api/view')).status, JSON.stringify(dashboard)).toBe(200);
      expect((await a.local('/api/view', { token: false })).status).toBe(401);
    }
  });
});

describe('with a public origin and an empty list it says how to add the first person (spec 013 FR-1273)', () => {
  // R: FR-1273
  it('prints at start how to add the first person, serves the sign-in page with a line saying nobody has been set up, and lets no one in', async () => {
    const a = await go();
    expect(a.notices.join('\n')).toMatch(/Nobody can sign in yet.*spec auth allow <github-login>/);
    expect((await a.pub('/')).text).toMatch(/Nobody has been set up to sign in yet/);
    expect((await a.pub('/api/signin/status')).json()).toMatchObject({ nobodySetUp: true });
    const s = await a.start();
    expect(s.status).toBe(409);
    expect(a.G.deviceCalls).toHaveLength(0);
  });
  // R: FR-1273
  it('says nothing of the kind once somebody is on the list, and names the damaged file when the list cannot be read', async () => {
    const repo = makeRepo();
    const a = await go();
    await new AccessList(a.dir).allow('ada');
    const before = a.notices.length;
    await a.restart();
    expect(a.notices.slice(before).join('\n')).not.toMatch(/Nobody can sign in yet/);
    writeFileSync(join(a.dir, 'access.json'), 'garbage', { mode: 0o600 });
    await a.restart();
    expect(a.notices.slice(-1).join('\n')).toMatch(/access\.json/);
    expect(a.notices.slice(-1).join('\n')).toContain('spec auth reset');
    rmSync(repo.root, { recursive: true, force: true });
  });
  // R: FR-1273
  it('`spec dashboard` shows the same line to the person who started it, and starts nothing of the kind without a public origin', async () => {
    const a = await go();
    const out = []; let server;
    writeFileSync(join(a.repo.root, 'spec.config.json'), JSON.stringify({ dashboard: { public_origin: 'https://spec.example.com' } }));
    await main(['--root', a.repo.root, 'dashboard', '--no-open', '--as', 'Eric'], { cwd: a.repo.root, env: { XDG_STATE_HOME: a.state }, out: (s) => out.push(s), err: (s) => out.push(s), onServer: (d) => { server = d; } });
    expect(out.join('\n')).toMatch(/spec auth allow <github-login>/);
    await server.close();
    rmSync(join(a.repo.root, 'spec.config.json'));
    const out2 = [];
    await main(['--root', a.repo.root, 'dashboard', '--no-open', '--as', 'Eric'], { cwd: a.repo.root, env: { XDG_STATE_HOME: a.state }, out: (s) => out2.push(s), err: (s) => out2.push(s), onServer: (d) => { server = d; } });
    expect(out2.join('\n')).not.toMatch(/spec auth allow/);
    await server.close();
  });
});
