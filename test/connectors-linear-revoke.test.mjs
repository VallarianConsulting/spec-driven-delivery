import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { mkdtempSync, rmSync, readFileSync, writeFileSync, realpathSync, readdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { startLinear } from './helpers/linear-standin.mjs';
import { ConnectionStore } from '../src/connectors/store.mjs';
import { connectLinear } from '../src/connectors/linear-oauth.mjs';
import { LinearSession, NeedsReconnectError, TransientError, revokeLinear } from '../src/connectors/linear.mjs';
import { main } from '../src/discover/spec-cli.mjs';
import { FakeModel } from '../src/discover/model.mjs';
import { SCRIPT, IDEA } from './fixtures/v2-scenario.mjs';

let S; let root; let state; let env; let store; let sleeps;
beforeEach(async () => {
  S = await startLinear();
  root = realpathSync(mkdtempSync(join(tmpdir(), 'lrev-root-')));
  state = realpathSync(mkdtempSync(join(tmpdir(), 'lrev-state-')));
  env = { XDG_STATE_HOME: state, SPEC_CONNECTOR_KEY: 'revoke-test-key' };
  store = new ConnectionStore({ root, env });
  sleeps = [];
});
afterEach(async () => { await S.close(); rmSync(root, { recursive: true, force: true }); rmSync(state, { recursive: true, force: true }); });
const connect = () => connectLinear({ store, config: {}, env, endpoints: S.endpoints, port: 0, openUrl: async (u) => { await fetch(S.authorize(u)); } });
const session = (o = {}) => new LinearSession({ store, endpoints: S.endpoints, sleep: async (ms) => { sleeps.push(ms); }, backoffMs: 10, ...o });
const ping = (s) => s.request('Teams', 'query Teams { teams(first: 100) { nodes { id key name } } }', {});

describe('refresh (FR-937)', () => {
  it('refreshes before the access token expires, and stores the new pair', async () => {
    await connect();
    const rec = store.read('linear');
    store.write('linear', { ...rec, expiresAt: Date.now() + 20 * 1000 }); // inside the minute before expiry
    await ping(session());
    expect(S.refreshCount).toBe(1);
    const next = store.read('linear');
    expect(next.accessToken).not.toBe(rec.accessToken);
    expect(next.refreshToken).not.toBe(rec.refreshToken);
    expect(next.expiresAt).toBeGreaterThan(Date.now() + 3600 * 1000);
    expect(S.requests.at(-1).auth).toBe(`Bearer ${next.accessToken}`);
  });

  it('refreshes when Linear answers 401, then repeats the call once', async () => {
    await connect();
    S.expireAccess(); // the store still thinks the token is good
    const d = await ping(session());
    expect(d.teams.nodes.length).toBeGreaterThan(0);
    expect(S.refreshCount).toBe(1);
  });

  it('two processes that need a refresh at once make ONE refresh (the lock), and both get a working token', async () => {
    await connect();
    S.expireAccess();
    const [a, b] = await Promise.all([ping(session()), ping(session({ store: new ConnectionStore({ root, env }) }))]);
    expect(a.teams.nodes.length).toBeGreaterThan(0);
    expect(b.teams.nodes.length).toBeGreaterThan(0);
    expect(S.refreshCount).toBe(1);
    expect(readdirSync(store.dir).filter((n) => n.endsWith('.lock'))).toEqual([]);
  });

  it('a refresh whose answer was lost is repeated once with the same refresh token', async () => {
    await connect();
    S.expireAccess();
    S.loseNextRefreshAnswer = true;
    await ping(session());
    expect(S.refreshCount).toBe(1); // Linear did it once and answered the repeat from its window
    const refreshCalls = S.tokenCalls.filter((c) => c.grant_type === 'refresh_token');
    expect(refreshCalls).toHaveLength(2);
    expect(refreshCalls[0].refresh_token).toBe(refreshCalls[1].refresh_token);
    expect(store.read('linear').needsReconnect).toBe(false);
  });

  it('sends no client secret on a refresh, only the public client id', async () => {
    await connect(); S.expireAccess(); await ping(session());
    const c = S.tokenCalls.find((x) => x.grant_type === 'refresh_token');
    expect(c).not.toHaveProperty('client_secret');
    expect(c.client_id).toBeTruthy();
    expect(S.sawSecret).toBeFalsy();
  });
});

describe('revoked while a push is running (FR-938)', () => {
  const PLAN5 = {
    components: [{ id: 'api', name: 'jobs api', tool: 'node' }],
    connections: [], buildOrder: ['api'],
    tasks: [1, 2, 3, 4, 5].map((n) => ({ id: `T-00${n}`, title: `step ${n}`, fr: ['FR-001'], component: 'api', test: `step ${n} passes` })),
  };
  const run = async (args, extra = {}) => {
    const out = [];
    const code = await main(['--root', root, ...args], { cwd: root, env, model: new FakeModel({ ...SCRIPT }), out: (s) => out.push(String(s)), err: (s) => out.push(String(s)), forcedBy: 'agent', serverAnswerMode: 'lead', connect: { endpoints: S.endpoints, sleep: async () => {}, backoffMs: 1, ...extra }, ...extra.main });
    return { code, text: out.join('\n') };
  };
  const dir = () => join(root, 'specs', readdirSync(join(root, 'specs'))[0]);
  const rec = () => JSON.parse(readFileSync(join(dir(), 'report', 'tickets.json'), 'utf8'));
  const seed = async () => {
    await connect();
    writeFileSync(join(root, 'spec.config.json'), JSON.stringify({ answer_mode: 'lead', tracker: { kind: 'linear', team: 'team-1', epic: 'ENG-12' } }));
    await run(['start', IDEA]);
    writeFileSync(join(dir(), 'plan.json'), JSON.stringify(PLAN5));
  };

  it('stops at once with two ids kept and exit 2, says how far it got and what to do, and marks the connection', async () => {
    await seed();
    S.revokeAfterCreates = 2;
    const r = await run(['tickets', '--push']);
    expect(r.code).toBe(2);
    expect(S.createdCount).toBe(2); // not one more was attempted past the refusal
    expect(Object.keys(rec().created).filter((k) => k.startsWith('T-')).sort()).toEqual(['T-001', 'T-002']);
    expect(r.text).toMatch(/2 of 5 ticket\(s\) were created in epic ENG-12/);
    expect(r.text).toMatch(/spec connect linear/);
    expect(r.text).toMatch(/creates only the remaining 3, none twice/);
    expect(store.read('linear').needsReconnect).toBe(true);
    const status = await main(['--root', root, 'connect', 'status'], { cwd: root, env, out: (s) => { r.text += `\n${s}`; }, err: () => {} });
    expect(status).toBe(0);
    expect(r.text).toMatch(/linear: needs reconnect/);
  });

  it('after connecting again, the rerun creates only the rest and none twice', async () => {
    await seed();
    S.revokeAfterCreates = 2;
    await run(['tickets', '--push']);
    S.revokeAfterCreates = null;
    let r = await run(['tickets', '--push']); // still needs reconnect
    expect(r.code).toBe(2);
    expect(r.text).toMatch(/needs to be made again/);
    expect(S.createdCount).toBe(2);
    await connect();
    r = await run(['tickets', '--push']);
    expect(r.code).toBe(0);
    expect(S.createdCount).toBe(5);
    const titles = S.created().map((i) => i.title.slice(0, 5)).sort();
    expect(titles).toEqual(['T-001', 'T-002', 'T-003', 'T-004', 'T-005']);
    expect(Object.keys(rec().created).filter((k) => k.startsWith('T-'))).toHaveLength(5);
    expect(store.read('linear').needsReconnect).toBe(false);
  });

  it('an expired refresh token is the same: stop, keep, mark, exit 2', async () => {
    await seed();
    S.expireAccess(); S.expireRefresh();
    const r = await run(['tickets', '--push']);
    expect(r.code).toBe(2);
    expect(S.createdCount).toBe(0);
    expect(store.read('linear').needsReconnect).toBe(true);
  });

  it('Linear that refuses even a fresh token is a revocation too', async () => {
    await seed();
    const s = session();
    S.revokeAll();
    await expect(ping(s)).rejects.toBeInstanceOf(NeedsReconnectError);
  });
});

describe('Linear unreachable, rate limited or answering 5xx (FR-939)', () => {
  it('waits and retries a bounded number of times, then stops saying it is not a revocation, and does not mark the connection', async () => {
    await connect();
    S.failures.push({ match: () => true, status: 503, times: 999 });
    const s = session({ retries: 3 });
    const err = await ping(s).catch((e) => e);
    expect(err).toBeInstanceOf(TransientError);
    expect(err.message).toMatch(/not a revocation/);
    expect(S.requests.filter((x) => x.op === 'Teams')).toHaveLength(4); // the first try and three retries
    expect(sleeps).toEqual([10, 20, 40]);
    expect(store.read('linear').needsReconnect).toBe(false);
  });
  it('a 429 is retried, honouring Retry-After, and then succeeds', async () => {
    await connect();
    S.failures.push({ match: (op) => op === 'Teams', status: 429, times: 2, retryAfter: 3 });
    const d = await ping(session());
    expect(d.teams.nodes.length).toBeGreaterThan(0);
    expect(sleeps).toEqual([3000, 3000]);
  });
  it('a lost connection (the server goes away) is transient too, not a revocation', async () => {
    await connect();
    const s = session({ retries: 1, fetch: async () => { throw Object.assign(new TypeError('fetch failed'), { cause: { code: 'ECONNREFUSED' } }); } });
    const err = await ping(s).catch((e) => e);
    expect(err).toBeInstanceOf(TransientError);
    expect(store.read('linear').needsReconnect).toBe(false);
  });
  it('a refresh that cannot reach Linear says so, keeps the connection and does not mark it', async () => {
    await connect();
    store.write('linear', { ...store.read('linear'), expiresAt: Date.now() + 1000 });
    const s = session({ fetch: async (url, init) => { if (String(url).endsWith('/oauth/token')) throw new TypeError('fetch failed'); return fetch(url, init); } });
    const err = await ping(s).catch((e) => e);
    expect(err).toBeInstanceOf(TransientError);
    expect(err.message).toMatch(/not a revocation/);
    expect(store.read('linear').needsReconnect).toBe(false);
  });
  it('a ticket whose create got a 5xx AFTER Linear made it is found by its marker, not made twice', async () => {
    await connect();
    const PLAN = { components: [{ id: 'api', name: 'jobs api', tool: 'node' }], connections: [], buildOrder: ['api'], tasks: [{ id: 'T-001', title: 'one', fr: ['FR-001'], component: 'api', test: 'x' }, { id: 'T-002', title: 'two', fr: ['FR-001'], component: 'api', test: 'y' }] };
    writeFileSync(join(root, 'spec.config.json'), JSON.stringify({ answer_mode: 'lead', tracker: { kind: 'linear', team: 'team-1', epic: 'ENG-12' } }));
    const out = [];
    const go = (args) => main(['--root', root, ...args], { cwd: root, env, model: new FakeModel({ ...SCRIPT }), out: (s) => out.push(String(s)), err: (s) => out.push(String(s)), forcedBy: 'agent', serverAnswerMode: 'lead', connect: { endpoints: S.endpoints, sleep: async () => {}, backoffMs: 1 } });
    await go(['start', IDEA]);
    const d = join(root, 'specs', readdirSync(join(root, 'specs'))[0]);
    writeFileSync(join(d, 'plan.json'), JSON.stringify(PLAN));
    S.failures.push({ match: (op) => op === 'IssueCreate', status: 500, times: 1, afterProcess: true });
    expect(await go(['tickets', '--push'])).toBe(0);
    expect(S.created().filter((i) => i.title.startsWith('T-001'))).toHaveLength(1);
    expect(S.created()).toHaveLength(2);
  });
});

describe('spec connect revoke (FR-940)', () => {
  const cli = async (args, extra = {}) => { const out = []; const code = await main(['--root', root, ...args], { cwd: root, env, out: (s) => out.push(String(s)), err: (s) => out.push(String(s)), connect: { endpoints: S.endpoints, ...extra } }); return { code, text: out.join('\n') }; };

  it('tells Linear to revoke the tokens and deletes the stored copy', async () => {
    await connect();
    const rec = store.read('linear');
    const r = await cli(['connect', 'revoke', 'linear']);
    expect(r.code).toBe(0);
    expect(r.text).toMatch(/Linear revoked the tokens/);
    expect(S.revokes.map((x) => x.token)).toContain(rec.accessToken);
    expect(S.tokens.get(rec.accessToken).revoked).toBe(true);
    expect(store.read('linear')).toBeNull();
    expect(r.text).not.toContain(rec.accessToken);
  });
  it('deletes the stored copy even when Linear says they were already revoked', async () => {
    await connect(); S.revokeAll();
    const r = await cli(['connect', 'revoke', 'linear']);
    expect(r.text).toMatch(/already revoked/);
    expect(store.read('linear')).toBeNull();
  });
  it('deletes the stored copy even when Linear cannot be reached, and says where in Linear to remove it by hand', async () => {
    await connect();
    const r = await cli(['connect', 'revoke', 'linear'], { fetch: async () => { throw new TypeError('fetch failed'); } });
    expect(r.code).toBe(0);
    expect(r.text).toMatch(/could not be reached/);
    expect(r.text).toMatch(/Authorized applications/);
    expect(store.read('linear')).toBeNull();
  });
  it('deletes a connection that cannot be read', async () => {
    await connect();
    const bad = new ConnectionStore({ root, env: { ...env, SPEC_CONNECTOR_KEY: 'another' } });
    const r = await revokeLinear(bad, { endpoints: S.endpoints });
    expect(r.message).toMatch(/could not be read/);
    expect(new ConnectionStore({ root, env }).exists('linear')).toBe(false);
  });
  it('with nothing connected it says so', async () => {
    expect((await cli(['connect', 'revoke', 'linear'])).text).toMatch(/not connected/);
  });
});

// R: FR-937
// R: FR-938
// R: FR-939
// R: FR-940
