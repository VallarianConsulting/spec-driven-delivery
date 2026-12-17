import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { mkdtempSync, rmSync, readFileSync, realpathSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import http from 'node:http';
import { createHash } from 'node:crypto';
import { startLinear } from './helpers/linear-standin.mjs';
import { ConnectionStore } from '../src/connectors/store.mjs';
import { connectLinear, pkcePair, buildAuthorizeUrl, ConnectError, LINEAR_SCOPES } from '../src/connectors/linear-oauth.mjs';
import { listenForCallback } from '../src/connectors/oauth-loopback.mjs';
import { LINEAR_CLIENT_ID, LINEAR_CALLBACK_PATH, LINEAR_LOOPBACK_PORT } from '../src/connectors/constants.mjs';
import { main } from '../src/discover/spec-cli.mjs';

const HERE = dirname(fileURLToPath(import.meta.url));
let S; let root; let state; let env; let store;
beforeEach(async () => {
  S = await startLinear();
  root = realpathSync(mkdtempSync(join(tmpdir(), 'lo-root-')));
  state = realpathSync(mkdtempSync(join(tmpdir(), 'lo-state-')));
  env = { XDG_STATE_HOME: state, SPEC_CONNECTOR_KEY: 'oauth-test-key' };
  store = new ConnectionStore({ root, env });
});
afterEach(async () => { await S.close(); rmSync(root, { recursive: true, force: true }); rmSync(state, { recursive: true, force: true }); });

// What a person's browser does: open the authorize address (Linear checks it and sends back), then follow the redirect to the local listener.
const browser = (over = {}) => async (url) => { await fetch(S.authorize(url, over)); };
const connect = (over = {}) => connectLinear({ store, config: {}, env, endpoints: S.endpoints, port: 0, openUrl: browser(), ...over });

describe('the authorize address (FR-931, FR-932)', () => {
  it('asks for exactly read and issues:create, PKCE S256, a state, response_type=code and the user as actor', async () => {
    await connect();
    const a = S.authorizes[0];
    expect(a.scope).toBe('read,issues:create');
    expect(a.code_challenge_method).toBe('S256');
    expect(a.code_challenge).toMatch(/^[A-Za-z0-9_-]{43}$/);
    expect(a.response_type).toBe('code');
    expect(a.actor).toBe('user');
    expect(a.state).toMatch(/^[A-Za-z0-9_-]{40,}$/);
    expect(a.client_id).toBe(LINEAR_CLIENT_ID);
    expect(a.redirect_uri).toMatch(new RegExp(`^http://127\\.0\\.0\\.1:\\d+${LINEAR_CALLBACK_PATH}$`));
    expect(Object.keys(a).sort()).toEqual(['actor', 'client_id', 'code_challenge', 'code_challenge_method', 'redirect_uri', 'response_type', 'scope', 'state']);
  });

  it('fails if the requested scope list changes (no write, no admin)', () => {
    expect([...LINEAR_SCOPES]).toEqual(['read', 'issues:create']);
    expect(Object.isFrozen(LINEAR_SCOPES)).toBe(true);
    const u = new URL(buildAuthorizeUrl({ clientId: 'c', redirectUri: 'http://127.0.0.1:1/x', state: 's', challenge: 'k' }));
    expect(u.searchParams.get('scope')).toBe('read,issues:create');
    expect(u.searchParams.get('scope')).not.toMatch(/write|admin/);
  });

  it('uses a different state and challenge every time', async () => {
    await connect(); await connect();
    expect(S.authorizes[0].state).not.toBe(S.authorizes[1].state);
    expect(S.authorizes[0].code_challenge).not.toBe(S.authorizes[1].code_challenge);
  });

  it('PKCE: the challenge is the S256 of the verifier, and the verifier is what the token call carries; no client secret is ever sent', async () => {
    const p = pkcePair();
    expect(p.challenge).toBe(createHash('sha256').update(p.verifier).digest('base64url'));
    expect(p.verifier.length).toBeGreaterThanOrEqual(43);
    await connect();
    expect(S.tokenCalls).toHaveLength(1);
    expect(S.tokenCalls[0]).toMatchObject({ grant_type: 'authorization_code' });
    expect(S.tokenCalls[0].code_verifier).toBeTruthy();
    expect(S.tokenCalls[0]).not.toHaveProperty('client_secret');
    expect(S.sawSecret).toBeFalsy();
  });

  it('the public client id can be overridden in connectors.linear.client_id', async () => {
    await connect({ config: { connectors: { linear: { client_id: 'my-own-app-id' } } } });
    expect(S.authorizes[0].client_id).toBe('my-own-app-id');
    expect(S.tokenCalls[0].client_id).toBe('my-own-app-id');
  });
});

describe('the local listener (FR-931)', () => {
  const start = (o = {}) => listenForCallback({ port: 0, path: LINEAR_CALLBACK_PATH, state: 'the-right-state', ttlMs: 5000, ...o });
  const get = (port, path, headers = {}) => new Promise((ok, bad) => { http.get({ host: '127.0.0.1', port, path, headers: { host: `127.0.0.1:${port}`, ...headers } }, (r) => { let d = ''; r.on('data', (c) => { d += c; }); r.on('end', () => ok({ status: r.statusCode, text: d })); }).on('error', bad); });

  it('listens on 127.0.0.1 only', async () => {
    const l = await start();
    expect(l.address.address).toBe('127.0.0.1');
    await l.close();
  });
  it('refuses a callback whose state does not match, and keeps waiting for the right one', async () => {
    const l = await start();
    expect((await get(l.port, `${LINEAR_CALLBACK_PATH}?code=c1&state=wrong`)).status).toBe(400);
    expect((await get(l.port, `${LINEAR_CALLBACK_PATH}?code=c1`)).status).toBe(400);
    expect((await get(l.port, `${LINEAR_CALLBACK_PATH}?code=c1&state=the-right-state`)).status).toBe(200);
    expect(await l.result).toEqual({ code: 'c1' });
    await l.close();
  });
  it('refuses a callback with the wrong path or the wrong host', async () => {
    const l = await start();
    expect((await get(l.port, '/other?code=c1&state=the-right-state')).status).toBe(404);
    expect((await get(l.port, `${LINEAR_CALLBACK_PATH}?code=c1&state=the-right-state`, { host: 'evil.example' })).status).toBe(403);
    expect((await get(l.port, `${LINEAR_CALLBACK_PATH}?code=c1&state=the-right-state`)).status).toBe(200);
    await l.close();
  });
  it('a state is single use: after the first valid callback a second is refused', async () => {
    const l = await start();
    await get(l.port, `${LINEAR_CALLBACK_PATH}?code=c1&state=the-right-state`);
    await l.result;
    let second = null;
    try { second = await get(l.port, `${LINEAR_CALLBACK_PATH}?code=c2&state=the-right-state`); } catch { second = { status: 'closed' }; }
    expect(second.status === 'closed' || second.status === 409).toBe(true);
  });
  it('stops listening after its time (ten minutes in the tool) and says to run the command again', async () => {
    const l = await start({ ttlMs: 60 });
    await expect(l.result).rejects.toThrow(/ten minutes/);
    await new Promise((r) => setTimeout(r, 30));
    await expect(get(l.port, `${LINEAR_CALLBACK_PATH}?code=c&state=the-right-state`)).rejects.toThrow();
  });
  it('says so when the fixed port is busy', async () => {
    const hog = http.createServer(); await new Promise((r) => hog.listen(0, '127.0.0.1', r));
    await expect(start({ port: hog.address().port })).rejects.toThrow(/in use/);
    await new Promise((r) => hog.close(r));
  });
  it('the fixed port and path are part of the tool, not a setting', () => {
    expect(LINEAR_LOOPBACK_PORT).toBeGreaterThan(1024);
    expect(LINEAR_CALLBACK_PATH).toBe('/oauth/linear/callback');
  });
});

describe('the connect (FR-931, FR-932)', () => {
  it('a callback with the wrong state is refused and nothing is stored', async () => {
    await expect(connect({ openUrl: async (url) => { await fetch(S.authorize(url, { state: 'forged' })).catch(() => {}); }, ttlMs: 250 })).rejects.toThrow(/ten minutes/);
    expect(store.read('linear')).toBeNull();
    expect(S.tokenCalls).toHaveLength(0);
  });
  it('stores the tokens, the workspace, who connected and the granted scopes after the exchange', async () => {
    const r = await connect();
    expect(r).toMatchObject({ workspace: { name: 'Acme Inc' }, user: { name: 'Ada' }, scopes: ['read', 'issues:create'] });
    const rec = store.read('linear');
    expect(rec).toMatchObject({ service: 'linear', workspace: { id: 'ws-1', name: 'Acme Inc' }, connectedBy: { name: 'Ada' }, scopes: ['read', 'issues:create'], needsReconnect: false });
    expect(rec.accessToken).toMatch(/^lin_access_/);
    expect(rec.refreshToken).toMatch(/^lin_refresh_/);
    expect(rec.expiresAt).toBeGreaterThan(Date.now());
    expect(rec.refreshExpiresAt).toBeGreaterThan(Date.now() + 29 * 86400000);
  });
  it('a granted scope that lacks issues:create says which and stores nothing (and gives the access back)', async () => {
    S.grantScopes = ['read'];
    await expect(connect()).rejects.toThrow(/did not grant "issues:create".*Nothing was stored/);
    expect(store.read('linear')).toBeNull();
    expect(S.revokes).toHaveLength(1);
  });
  it('a granted scope that lacks both says both', async () => {
    S.grantScopes = [];
    await expect(connect()).rejects.toThrow(/"read" and "issues:create"/);
    expect(store.read('linear')).toBeNull();
  });
  it('reads the granted scopes whether Linear sends them as text or as an array', async () => {
    S.scopeStyle = 'array';
    expect((await connect()).scopes).toEqual(['read', 'issues:create']);
  });
  it('a refused authorization stores nothing', async () => {
    await expect(connect({ openUrl: async (url) => { await fetch(S.authorize(url, { approve: false })); } })).rejects.toThrow(/denied/);
    expect(store.read('linear')).toBeNull();
  });
  it('an answer from Linear that is an error says the status and the fixed code, never the body', async () => {
    S.failTokenWith = { status: 400, body: { error: 'invalid_grant', error_description: 'secret-looking-detail-9999' } };
    let err; try { await connect(); } catch (e) { err = e; }
    expect(err).toBeInstanceOf(ConnectError);
    expect(err.message).toMatch(/HTTP 400, invalid_grant/);
    expect(err.message).not.toContain('secret-looking-detail');
  });
});

describe('spec connect linear (the command)', () => {
  it('connects through the command and prints the workspace, never a token', async () => {
    const lines = [];
    const code = await main(['--root', root, 'connect', 'linear'], { cwd: root, env, out: (s) => lines.push(String(s)), err: (s) => lines.push(String(s)),
      connect: { endpoints: S.endpoints, port: 0, fetch: globalThis.fetch, openUrl: browser(), ask: null } });
    expect(code).toBe(0);
    const text = lines.join('\n');
    expect(text).toMatch(/Connected to Linear workspace "Acme Inc" as Ada/);
    const rec = store.read('linear');
    expect(text).not.toContain(rec.accessToken);
    expect(text).not.toContain(rec.refreshToken);
  });
});

describe('docs/CONNECT-LINEAR.md (FR-930)', () => {
  it('says which approval Linear asks for and how to remove the authorization', () => {
    const doc = readFileSync(join(HERE, '..', 'docs', 'CONNECT-LINEAR.md'), 'utf8');
    expect(doc).toMatch(/workspace admin/i);
    expect(doc).toMatch(/Authorized applications/);
    expect(doc).toMatch(/spec connect revoke linear/);
    expect(doc).toContain('`read`');
    expect(doc).toContain('`issues:create`');
  });
});

// R: FR-930
// R: FR-931
// R: FR-932
