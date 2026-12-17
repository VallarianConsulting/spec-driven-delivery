import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { mkdtempSync, rmSync, realpathSync, readdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { startGitHub } from './helpers/github-standin.mjs';
import { ConnectionStore } from '../src/connectors/store.mjs';
import { connectGitHub } from '../src/connectors/github-device.mjs';
import { GitHubSession, revokeGitHub } from '../src/connectors/github.mjs';
import { NeedsReconnectError, TransientError } from '../src/connectors/linear.mjs';
import { main } from '../src/discover/spec-cli.mjs';
import { connectionStatuses } from '../src/connectors/status.mjs';

let S; let root; let state; let env; let store; let sleeps;
beforeEach(async () => {
  S = await startGitHub();
  root = realpathSync(mkdtempSync(join(tmpdir(), 'ghl-root-')));
  state = realpathSync(mkdtempSync(join(tmpdir(), 'ghl-state-')));
  env = { XDG_STATE_HOME: state, SPEC_CONNECTOR_KEY: 'github-life-key' };
  store = new ConnectionStore({ root, env });
  sleeps = [];
  await connectGitHub({ store, config: {}, endpoints: S.endpoints, sleep: async () => {}, openUrl: async () => { S.approveAll(); } });
});
afterEach(async () => { await S.close(); rmSync(root, { recursive: true, force: true }); rmSync(state, { recursive: true, force: true }); });
const session = (o = {}) => new GitHubSession({ store, endpoints: S.endpoints, sleep: async (ms) => { sleeps.push(ms); }, backoffMs: 10, ...o });

describe('refresh (FR-954, with GitHub\'s 8 hour and 6 month lifetimes)', () => {
  it('stores an access token that lasts 8 hours and a refresh token that lasts 6 months', () => {
    const rec = store.read('github');
    expect(rec.expiresAt - Date.now()).toBeLessThanOrEqual(8 * 3600 * 1000);
    expect(rec.refreshExpiresAt - Date.now()).toBeGreaterThan(183 * 86400000);
  });
  it('refreshes before the access token expires, with the public client id only (no secret), and stores the new pair', async () => {
    const before = store.read('github');
    store.write('github', { ...before, expiresAt: Date.now() + 20 * 1000 });
    await session().get('/user');
    expect(S.refreshCount).toBe(1);
    const after = store.read('github');
    expect(after.accessToken).not.toBe(before.accessToken);
    expect(after.refreshToken).not.toBe(before.refreshToken);
    expect(after.expiresAt - Date.now()).toBeGreaterThan(7.9 * 3600 * 1000);
    const call = S.tokenCalls.find((c) => c.grant_type === 'refresh_token');
    expect(call.refresh_token).toBe(before.refreshToken);
    expect(call).not.toHaveProperty('client_secret');
    expect(S.sawSecret).toBeFalsy();
    expect(S.requests.at(-1).auth).toBe(`Bearer ${after.accessToken}`);
  });
  it('refreshes when GitHub answers 401, then repeats the read once', async () => {
    S.expireAccess();
    expect((await session().get('/user')).login).toBe('octo');
    expect(S.refreshCount).toBe(1);
  });
  it('two processes that need a refresh at once make ONE refresh', async () => {
    S.expireAccess();
    await Promise.all([session().get('/user'), session({ store: new ConnectionStore({ root, env }) }).get('/user')]);
    expect(S.refreshCount).toBe(1);
    expect(readdirSync(store.dir).filter((n) => n.endsWith('.lock'))).toEqual([]);
  });
});

describe('revoked or expired (FR-954 = FR-938)', () => {
  it('a revoked authorization marks the connection needs reconnect and says how to connect again', async () => {
    S.revokeAll();
    const err = await session().get('/user').catch((e) => e);
    expect(err).toBeInstanceOf(NeedsReconnectError);
    expect(err.message).toMatch(/spec connect github/);
    expect(store.read('github').needsReconnect).toBe(true);
    expect(connectionStatuses(store).find((c) => c.service === 'github').state).toBe('needs reconnect');
    const again = await session().get('/user').catch((e) => e);
    expect(again).toBeInstanceOf(NeedsReconnectError);
  });
  it('an expired refresh token is the same', async () => {
    S.expireAccess(); S.expireRefresh();
    await expect(session().get('/user')).rejects.toBeInstanceOf(NeedsReconnectError);
  });
  it('a refresh whose answer was lost cannot be repeated (GitHub does not honour the old refresh token twice): it is a connection to make again, said plainly', async () => {
    S.expireAccess(); S.loseNextRefreshAnswer = true;
    const err = await session().get('/user').catch((e) => e);
    expect(err).toBeInstanceOf(NeedsReconnectError);
    expect(err.message).toMatch(/refresh token was refused, expired or already used/);
  });
});

describe('unreachable, rate limited or 5xx (FR-954 = FR-939)', () => {
  it('retries a bounded number of times, then says it is not a revocation, and does not mark the connection', async () => {
    S.failures.push({ match: () => true, status: 503, times: 999 });
    const base = S.requests.length;
    const err = await session({ retries: 3 }).get('/user').catch((e) => e);
    expect(err).toBeInstanceOf(TransientError);
    expect(err.message).toMatch(/not a revocation/);
    expect(S.requests.slice(base).filter((r) => r.path === '/user')).toHaveLength(4);
    expect(sleeps).toEqual([10, 20, 40]);
    expect(store.read('github').needsReconnect).toBe(false);
  });
  it('a rate limit (429 or 403 with Retry-After) is retried honouring Retry-After and then succeeds', async () => {
    S.failures.push({ match: (p) => p === '/user', status: 403, times: 1, headers: { 'retry-after': '2' } });
    S.failures.push({ match: (p) => p === '/user', status: 429, times: 1, headers: { 'retry-after': '3' } });
    expect((await session().get('/user')).login).toBe('octo');
    expect(sleeps).toEqual([2000, 3000]);
  });
  it('a missing repo (404) is an answer, not a retry', async () => {
    const err = await session().get('/repos/acme/nothing').catch((e) => e);
    expect(err.status).toBe(404);
    expect(sleeps).toEqual([]);
  });
  it('a refresh that cannot reach GitHub keeps the connection and does not mark it', async () => {
    store.write('github', { ...store.read('github'), expiresAt: Date.now() + 1000 });
    const s = session({ fetch: async (url, init) => { if (String(url).includes('/login/oauth/')) throw new TypeError('fetch failed'); return fetch(url, init); } });
    const err = await s.get('/user').catch((e) => e);
    expect(err).toBeInstanceOf(TransientError);
    expect(store.read('github').needsReconnect).toBe(false);
  });
});

describe('revoke and reset (FR-954 = FR-940, FR-960)', () => {
  const cli = async (args) => { const out = []; const code = await main(['--root', root, ...args], { cwd: root, env, out: (s) => out.push(String(s)), err: (s) => out.push(String(s)), connect: { githubEndpoints: S.endpoints } }); return { code, text: out.join('\n') }; };

  it('revoke deletes the stored copy, sends nothing to GitHub (the tool holds no secret to do it with), and says where to remove the authorization by hand', async () => {
    const before = S.requests.length; const calls = S.tokenCalls.length;
    const r = await cli(['connect', 'revoke', 'github']);
    expect(r.code).toBe(0);
    expect(r.text).toMatch(/stored copy on this machine was deleted/);
    expect(r.text).toMatch(/Authorized GitHub Apps/);
    expect(r.text).toMatch(/organization Settings, GitHub Apps/);
    expect(store.read('github')).toBeNull();
    expect(S.requests.length).toBe(before);
    expect(S.tokenCalls.length).toBe(calls);
  });
  it('revoke deletes a connection that cannot be read, and says nothing when nothing is connected', () => {
    const bad = new ConnectionStore({ root, env: { ...env, SPEC_CONNECTOR_KEY: 'other' } });
    expect(revokeGitHub(bad).message).toMatch(/could not be read/);
    expect(new ConnectionStore({ root, env }).exists('github')).toBe(false);
    expect(revokeGitHub(store).message).toMatch(/not connected/);
  });
  it('reset deletes the stored connection without any network', async () => {
    const before = S.requests.length;
    const r = await cli(['connect', 'reset', 'github']);
    expect(r.code).toBe(0);
    expect(store.exists('github')).toBe(false);
    expect(S.requests.length).toBe(before);
  });
  it('reset all deletes every connection and the key file', async () => {
    store.write('linear', { service: 'linear', accessToken: 'x', workspace: { name: 'w' } });
    const r = await cli(['connect', 'reset', 'all']);
    expect(r.code).toBe(0);
    expect(store.exists('linear')).toBe(false);
    expect(store.exists('github')).toBe(false);
  });
});

// R: FR-954
