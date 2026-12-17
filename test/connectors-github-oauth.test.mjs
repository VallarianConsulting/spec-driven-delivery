import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { mkdtempSync, rmSync, readFileSync, realpathSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { startGitHub } from './helpers/github-standin.mjs';
import { ConnectionStore } from '../src/connectors/store.mjs';
import { connectGitHub, startDevice } from '../src/connectors/github-device.mjs';
import { main } from '../src/discover/spec-cli.mjs';
import { GITHUB_CLIENT_ID } from '../src/connectors/constants.mjs';
import { textHasSecret } from './helpers/secrets.mjs';

const HERE = dirname(fileURLToPath(import.meta.url));
let S; let root; let state; let env; let store; let sleeps;
beforeEach(async () => {
  S = await startGitHub();
  root = realpathSync(mkdtempSync(join(tmpdir(), 'gh-root-')));
  state = realpathSync(mkdtempSync(join(tmpdir(), 'gh-state-')));
  env = { XDG_STATE_HOME: state, SPEC_CONNECTOR_KEY: 'github-test-key' };
  store = new ConnectionStore({ root, env });
  sleeps = [];
});
afterEach(async () => { await S.close(); rmSync(root, { recursive: true, force: true }); rmSync(state, { recursive: true, force: true }); });
const sleep = async (ms) => { sleeps.push(ms); };
// The person types the code at github.com/login/device: the stand-in is told as soon as the code has been shown.
const connect = (over = {}) => connectGitHub({ store, config: {}, endpoints: S.endpoints, sleep, say: () => {}, openUrl: async () => { S.approveAll(); }, ...over });

describe('the shared GitHub App manifest (FR-951)', () => {
  const manifest = JSON.parse(readFileSync(join(HERE, '..', 'kit', 'templates', 'github-app-manifest.json'), 'utf8'));
  it('asks for read access to exactly Metadata, Contents, Pull requests and Issues', () => {
    expect(manifest.default_permissions).toEqual({ metadata: 'read', contents: 'read', pull_requests: 'read', issues: 'read' });
  });
  it('fails if the manifest asks for any write permission', () => {
    for (const [name, level] of Object.entries(manifest.default_permissions)) expect(level, name).toBe('read');
    expect(JSON.stringify(manifest)).not.toMatch(/"(write|admin)"/);
  });
  it('subscribes to no events and sets no webhook: nothing can call back into the tool', () => {
    expect(manifest.default_events).toEqual([]);
    expect(manifest.hook_attributes).toBeUndefined();
  });
});

describe('the device flow (FR-950)', () => {
  it('asks for a code with only the public client id, then polls with the device-code grant; no secret, no callback address', async () => {
    await connect();
    expect(S.deviceCalls).toHaveLength(1);
    expect(Object.keys(S.deviceCalls[0])).toEqual(['client_id']);
    expect(S.deviceCalls[0].client_id).toBe(GITHUB_CLIENT_ID);
    expect(S.tokenCalls.every((c) => c.grant_type === 'urn:ietf:params:oauth:grant-type:device_code' && c.client_id === GITHUB_CLIENT_ID)).toBe(true);
    expect(S.sawSecret).toBeFalsy();
    expect(S.tokenCalls.some((c) => c.redirect_uri)).toBe(false);
  });
  it('the client id can be overridden in connectors.github.client_id', async () => {
    await connect({ config: { connectors: { github: { client_id: 'Iv1.my-own-app' } } } });
    expect(S.deviceCalls[0].client_id).toBe('Iv1.my-own-app');
  });
  it('shows the person the code and where to type it', async () => {
    const said = [];
    await connect({ say: (s) => said.push(s) });
    expect(said.join('\n')).toMatch(/\/login\/device and enter the code WDJB-MJHT/);
  });
  it('waits the interval between polls and slows down when GitHub says slow_down', async () => {
    S.slowDownOnce = true;
    let polls = 0;
    await connect({ sleep: async (ms) => { sleeps.push(ms); polls += 1; if (polls === 3) S.approveAll(); }, openUrl: async () => {} });
    expect(sleeps).toEqual([5000, 10000, 10000]);
  });
  it('stores the token, the account the App is installed on, who connected, the permissions and the 8 hour and 6 month lifetimes', async () => {
    const r = await connect();
    expect(r.workspace.name).toBe('acme (organization)');
    const rec = store.read('github');
    expect(rec).toMatchObject({ service: 'github', connectedBy: { name: 'octo' }, needsReconnect: false, scopes: ['contents:read', 'issues:read', 'metadata:read', 'pull_requests:read'] });
    expect(rec.accessToken).toMatch(/^ghu_/);
    expect(rec.refreshToken).toMatch(/^ghr_/);
    expect(rec.expiresAt - Date.now()).toBeGreaterThan(7.9 * 3600 * 1000);
    expect(rec.expiresAt - Date.now()).toBeLessThan(8.1 * 3600 * 1000);
    expect(rec.refreshExpiresAt - Date.now()).toBeGreaterThan(180 * 86400000 - 1000);
  });
  it('a refused sign-in, an expired code and a disabled device flow each say so and store nothing', async () => {
    await expect(connect({ openUrl: async () => { for (const d of S.devices.values()) d.denied = true; } })).rejects.toThrow(/refused on github\.com/);
    await expect(connect({ openUrl: async () => { for (const d of S.devices.values()) d.expired = true; } })).rejects.toThrow(/expired/);
    S.deviceFlowEnabled = false;
    await expect(connect()).rejects.toThrow(/device flow is not enabled.*Nothing was stored/);
    expect(store.read('github')).toBeNull();
  });
  it('refuses to store a connection whose installation holds a write permission', async () => {
    S.installations[0].permissions.contents = 'write';
    await expect(connect()).rejects.toThrow(/beyond read \(contents:write\).*nothing was stored/s);
    expect(store.read('github')).toBeNull();
  });
  it('with no installation yet it still connects and says the App is not installed anywhere', async () => {
    S.installations = [];
    const r = await connect();
    expect(r.workspace.name).toBe('octo (no installation yet)');
  });
  it('startDevice reports a GitHub that does not know the client id', async () => {
    const bad = { ...S.endpoints, device: `${S.url}/nope` };
    await expect(startDevice({ clientId: 'x', fetch, endpoints: bad })).rejects.toThrow();
  });
});

describe('spec connect github (the command)', () => {
  it('connects through the command, prints the code and the account, and never a token', async () => {
    const lines = [];
    const code = await main(['--root', root, 'connect', 'github'], { cwd: root, env, out: (s) => lines.push(String(s)), err: (s) => lines.push(String(s)), connect: { githubEndpoints: S.endpoints, sleep, openUrl: async () => { S.approveAll(); } } });
    expect(code).toBe(0);
    const text = lines.join('\n');
    expect(text).toMatch(/WDJB-MJHT/);
    expect(text).toMatch(/Connected to GitHub as octo \(acme \(organization\)\)/);
    const rec = store.read('github');
    expect(textHasSecret(text, [rec.accessToken, rec.refreshToken])).toBe(false);
  });
  it('is not reachable by an agent through the connector', async () => {
    const code = await main(['--root', root, 'connect', 'github'], { cwd: root, env, forcedBy: 'agent', out: () => {}, err: () => {}, connect: { githubEndpoints: S.endpoints, sleep } });
    expect(code).not.toBe(0);
    expect(S.deviceCalls).toHaveLength(0);
  });
});

describe('docs/CONNECT-GITHUB.md (FR-950)', () => {
  it('explains why an App was chosen over an OAuth app', () => {
    const doc = readFileSync(join(HERE, '..', 'docs', 'CONNECT-GITHUB.md'), 'utf8');
    expect(doc).toMatch(/Why a GitHub App and not an OAuth app/);
    expect(doc).toMatch(/Per-repository install, chosen by an owner/);
    expect(doc).toMatch(/Read only permissions/);
    expect(doc).toMatch(/eight hours/);
    expect(doc).toMatch(/six months/);
    expect(doc).toMatch(/the owner can see and remove/);
    expect(doc).toMatch(/no client secret and no private key/);
  });
});

// R: FR-950
// R: FR-951
