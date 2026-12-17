import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { mkdtempSync, rmSync, writeFileSync, readFileSync, existsSync, realpathSync, statSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { tmpdir, userInfo } from 'node:os';
import { join } from 'node:path';
import { main } from '../src/discover/spec-cli.mjs';
import { stateDir } from '../src/auth/statefile.mjs';
import { Sessions } from '../src/auth/sessions.mjs';
import { AccessList } from '../src/auth/access.mjs';
import { createServer } from '../src/connector/server.mjs';

let root; let state; let env; let dir;
beforeEach(() => {
  root = realpathSync(mkdtempSync(join(tmpdir(), 'auth-cli-root-')));
  state = realpathSync(mkdtempSync(join(tmpdir(), 'auth-cli-state-')));
  env = { XDG_STATE_HOME: state };
  dir = stateDir(root, env);
});
afterEach(() => { rmSync(root, { recursive: true, force: true }); rmSync(state, { recursive: true, force: true }); });
const cfg = (x) => writeFileSync(join(root, 'spec.config.json'), typeof x === 'string' ? x : JSON.stringify(x));
const auth = async (args, o = {}) => {
  const out = []; const err = [];
  const code = await main(['--root', root, 'auth', ...args], { cwd: root, env: o.env || env, out: (s) => out.push(String(s)), err: (s) => err.push(String(s)), forcedBy: o.forcedBy, ...(o.main || {}) });
  return { code, out: out.join('\n'), err: err.join('\n'), all: [...out, ...err].join('\n') };
};
const logLines = () => (existsSync(join(dir, 'auth.log')) ? readFileSync(join(dir, 'auth.log'), 'utf8').trim().split('\n') : []);
const session = async (login, kind = 'github') => (await new Sessions(dir).create({ login, id: 5, kind, display: login === 'ada' ? 'Ada Lovelace' : null }));

describe('spec auth allow, remove and list (spec 013 FR-1265)', () => {
  // R: FR-1265
  it('allow adds a person, says how they sign in, and list shows them with whether they have signed in yet', async () => {
    cfg({ dashboard: { public_origin: 'https://spec.example.com' } });
    const a = await auth(['allow', 'Ada-Lovelace']);
    expect(a.code).toBe(0);
    expect(a.out).toContain('Added ada-lovelace to the list');
    expect(a.out).toContain('https://spec.example.com');
    expect((await auth(['allow', 'ada-lovelace'])).out).toMatch(/already on the list/);
    const l = await auth(['list']);
    expect(l.out).toMatch(/^ada-lovelace {2}\(has not signed in yet; added \d{4}-\d{2}-\d{2}\)$/m);
    await new AccessList(dir).bind('ada-lovelace', 1815);
    expect((await auth(['list'])).out).toMatch(/signed in before as GitHub id 1815/);
  });
  // R: FR-1265
  it('list on an empty list says how to add the first person; allow without a public origin says nothing can reach it yet', async () => {
    expect((await auth(['list'])).out).toContain('spec auth allow <github-login>');
    expect((await auth(['allow', 'ada'])).out).toMatch(/public_origin is not set/);
  });
  // R: FR-1265
  it('a name that is not a GitHub login is refused with exit 2 and nothing is written', async () => {
    for (const bad of ['', 'a b', '--force', 'https://github.com/ada', '../x']) {
      const r = await auth(['allow', ...(bad ? [bad] : [])]);
      expect(r.code, JSON.stringify(bad)).toBe(2);
    }
    expect(new AccessList(dir).isEmpty()).toBe(true);
  });
  // R: FR-1265
  it('remove takes a person off the list and ends their open sessions, and says how many', async () => {
    await auth(['allow', 'ada']); await auth(['allow', 'bob']);
    await session('ada'); await session('ada'); await session('bob');
    const r = await auth(['remove', 'ADA']);
    expect(r.code).toBe(0);
    expect(r.out).toMatch(/Removed ada from the list and ended 2 open sessions/);
    expect(new AccessList(dir).find('ada')).toBeNull();
    expect(new Sessions(dir).list().map((s) => s.login)).toEqual(['bob']);
    const none = await auth(['remove', 'ghost']);
    expect(none.code).toBe(1);
    expect(none.err).toMatch(/ghost is not on the list/);
  });
  // R: FR-1265
  it('the list is read and changed only by this verb: it works with a broken spec.config.json and with no network at all', async () => {
    cfg('{ this is not json');
    expect((await auth(['allow', 'ada'])).code).toBe(0);
    expect((await auth(['list'])).out).toContain('ada');
    const realFetch = globalThis.fetch; globalThis.fetch = () => { throw new Error('no network in this test'); };
    try { expect((await auth(['remove', 'ada'])).code).toBe(0); } finally { globalThis.fetch = realFetch; }
  });
});

describe('spec auth sessions, revoke and status (spec 013 FR-1266)', () => {
  // R: FR-1266
  it('sessions lists each session\'s person, when it began and when it was last used, and never a value or a hash', async () => {
    await auth(['allow', 'ada']);
    const { value } = await session('ada');
    await session('Visitor', 'link');
    const r = await auth(['sessions']);
    expect(r.out).toMatch(/^ada \(Ada Lovelace\) {2}\[via GitHub\] {2}from unknown {2}began \d{4}-\d{2}-\d{2} \d{2}:\d{2} UTC, last used \d{4}-\d{2}-\d{2} \d{2}:\d{2} UTC$/m);
    expect(r.out).toMatch(/^Visitor {2}\[via link\] {2}from unknown/m);
    expect(r.all).not.toContain(value);
    expect(r.all).not.toContain(createHash('sha256').update(value).digest('hex'));
    expect((await auth(['revoke', 'nobody'])).out).toMatch(/has no open session/);
  });
  // R: FR-1266
  it('revoke ends a person\'s sessions and keeps them on the list', async () => {
    await auth(['allow', 'ada']); await session('ada'); await session('ada');
    const r = await auth(['revoke', 'ada']);
    expect(r.out).toMatch(/Ended 2 open sessions of ada\. They stay on the list/);
    expect(new Sessions(dir).list()).toEqual([]);
    expect(new AccessList(dir).find('ada')).not.toBeNull();
  });
  // R: FR-1266
  it('status says whether a public origin is set, how many people are on the list and how many sessions are open, and warns about the weaker mode', async () => {
    let r = await auth(['status']);
    expect(r.out).toMatch(/public origin: not set/);
    expect(r.out).toMatch(/people on the list: 0/);
    expect(r.out).toMatch(/sessions open: 0/);
    cfg({ dashboard: { public_origin: 'https://spec.example.com' } });
    await auth(['allow', 'ada']); await auth(['allow', 'bob']); await session('ada');
    r = await auth(['status']);
    expect(r.out).toContain('public origin: https://spec.example.com');
    expect(r.out).toContain('people on the list: 2');
    expect(r.out).toContain('sessions open: 1');
    expect(r.out).not.toMatch(/WARNING/);
    expect((await auth(['status'], { env: { ...env, SPEC_DASHBOARD_PUBLIC_TOKEN: '1' } })).out).toMatch(/WARNING: SPEC_DASHBOARD_PUBLIC_TOKEN=1/);
  });
  // R: FR-1266
  it('status runs on a broken settings file and says the origin is unknown rather than guessing', async () => {
    cfg('{ nope');
    const r = await auth(['status']);
    expect(r.code).toBe(0);
    expect(r.out).toMatch(/public origin: unknown/);
  });
});

describe('every operator command is logged, with no secret (spec 013 FR-1269)', () => {
  // R: FR-1269
  it('appends one line with the time and the operating-system user for allow, remove and revoke', async () => {
    await auth(['allow', 'ada']); await session('ada'); await auth(['revoke', 'ada']); await auth(['remove', 'ada']);
    const lines = logLines();
    expect(lines).toHaveLength(3);
    const user = userInfo().username;
    expect(lines[0]).toMatch(new RegExp(`^\\d{4}-\\d{2}-\\d{2}T[\\d:.]+Z user=${user} allow ada$`));
    expect(lines[1]).toMatch(new RegExp(`user=${user} revoke ada \\(1 session ended\\)$`));
    expect(lines[2]).toMatch(new RegExp(`user=${user} remove ada \\(0 sessions ended\\)$`));
    expect(statSync(join(dir, 'auth.log')).mode & 0o777).toBe(0o600);
  });
  // R: FR-1269
  it('a read (list, sessions, status) logs nothing, and a refused or failed command logs nothing', async () => {
    await auth(['list']); await auth(['sessions']); await auth(['status']); await auth(['allow', '--bad']); await auth(['remove', 'ghost']);
    expect(logLines().filter((l) => !/remove ghost/.test(l))).toEqual([]);
  });
});

describe('an agent cannot reach it, nor the connector (spec 013 FR-1270)', () => {
  // R: FR-1270
  it('refuses every verb of spec auth to an agent caller and to --by agent, reads included, and changes nothing', async () => {
    await auth(['allow', 'ada']);
    const before = readFileSync(join(dir, 'access.json'), 'utf8');
    for (const sub of [['allow', 'mallory'], ['remove', 'ada'], ['list'], ['sessions'], ['revoke', 'ada'], ['link', 'x'], ['reset'], ['status']]) {
      for (const how of [{ forcedBy: 'agent' }, { main: {}, extra: ['--by', 'agent'] }]) {
        const r = await auth(how.extra ? [...sub, ...how.extra] : sub, how);
        expect(r.code, `${sub.join(' ')} ${JSON.stringify(how)}`).toBe(1);
        expect(r.err).toMatch(/not through the connector or as an agent/);
        expect(r.out).not.toMatch(/ada/);
      }
    }
    expect(readFileSync(join(dir, 'access.json'), 'utf8')).toBe(before);
    expect(logLines()).toHaveLength(1);
  });
  // R: FR-1270
  it('the connector has no tool for it, and `spec dashboard` is still refused to an agent as before', async () => {
    const server = createServer({ cwd: root, env });
    expect(Object.keys(server._registeredTools || {}).filter((n) => /auth|sign|session|access/i.test(n))).toEqual([]);
    const r = await main(['--root', root, 'dashboard', '--no-open'], { cwd: root, env, forcedBy: 'agent', out: () => {}, err: () => {} });
    expect(r).toBe(1);
  });
  // R: FR-1270
  it('only the account that owns the state folder is the operator: another account is refused before anything is read or changed', async () => {
    await auth(['allow', 'ada']);
    const mine = typeof process.getuid === 'function' ? process.getuid() : 0;
    const before = readFileSync(join(dir, 'access.json'), 'utf8');
    const r = await auth(['allow', 'mallory'], { main: { auth: { uid: mine + 1 } } });
    expect(r.code).toBe(2);
    expect(r.err).toMatch(/belongs to another account/);
    expect(readFileSync(join(dir, 'access.json'), 'utf8')).toBe(before);
  });
});

describe('usage', () => {
  // R: FR-1266
  it('an unknown sub-verb prints the usage with exit 2, and the usage line of the CLI names auth', async () => {
    const r = await auth(['frobnicate']);
    expect(r.code).toBe(2);
    expect(r.err).toMatch(/usage: spec auth allow/);
    const u = await main(['nonsense'], { cwd: root, env, out: () => {}, err: (s) => { r.u = s; } });
    expect(u).toBe(2);
    expect(r.u).toMatch(/\bauth allow\|remove\|list\|sessions\|revoke\|link\|reset\|status/);
  });
});
