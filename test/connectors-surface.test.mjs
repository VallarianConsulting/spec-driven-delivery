import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { mkdtempSync, rmSync, writeFileSync, readFileSync, realpathSync, readdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { main } from '../src/discover/spec-cli.mjs';
import { createServer } from '../src/connector/server.mjs';
import { startDashboard } from '../src/dashboard/server.mjs';
import { ConnectionStore } from '../src/connectors/store.mjs';
import { makeRepo, req, authed } from './helpers/dash-fixture.mjs';
import { textHasSecret } from './helpers/secrets.mjs';

const ACCESS = ['lin', 'oauth', 'access', 'sentinel', 'alpha'].join('_');
const REFRESH = ['lin', 'oauth', 'refresh', 'sentinel', 'bravo'].join('_');
const GH = ['ghu', 'sentinel', 'charlie'].join('_');
const SECRETS = [ACCESS, REFRESH, GH];
const HERE = dirname(fileURLToPath(import.meta.url));

let repo; let state; let env; let opened = [];
beforeEach(() => {
  repo = makeRepo();
  state = realpathSync(mkdtempSync(join(tmpdir(), 'csurf-')));
  env = { XDG_STATE_HOME: state, SPEC_CONNECTOR_KEY: 'surface-test-key' };
});
afterEach(async () => { while (opened.length) await opened.pop().close(); rmSync(repo.root, { recursive: true, force: true }); rmSync(state, { recursive: true, force: true }); });
const store = () => new ConnectionStore({ root: repo.root, env });
const LINEAR = { service: 'linear', accessToken: ACCESS, refreshToken: REFRESH, expiresAt: Date.parse('2026-12-24T10:00:00Z'), workspace: { id: 'w1', name: 'Acme Inc' }, connectedBy: { id: 'u1', name: 'Ada Lovelace' }, connectedAt: '2026-12-17T09:30:00Z', scopes: ['read', 'issues:create'], needsReconnect: false };
const GITHUB = { service: 'github', accessToken: GH, refreshToken: GH + '_r', expiresAt: Date.parse('2026-12-17T17:30:00Z'), workspace: { id: 'o1', name: 'acme (organization)' }, connectedBy: { id: 'u2', name: 'octo' }, connectedAt: '2026-12-17T09:31:00Z', scopes: ['contents:read', 'issues:read', 'metadata:read', 'pull_requests:read'], needsReconnect: false };
const cli = async (args, e = env) => {
  const lines = [];
  const code = await main(['--root', repo.root, ...args], { cwd: repo.root, env: e, out: (s) => lines.push(String(s)), err: (s) => lines.push(String(s)) });
  return { code, text: lines.join('\n') };
};

describe('spec connect status (FR-925)', () => {
  it('says "not connected" when nothing is connected', async () => {
    const r = await cli(['connect', 'status']);
    expect(r.code).toBe(0);
    expect(r.text).toMatch(/linear: not connected/);
    expect(r.text).toMatch(/github: not connected/);
  });

  it('shows connected or needs reconnect, the workspace, who connected and when, the scopes, and when access expires', async () => {
    store().write('linear', LINEAR);
    store().write('github', { ...GITHUB, needsReconnect: true });
    const r = await cli(['connect', 'status']);
    expect(r.code).toBe(0);
    expect(r.text).toMatch(/linear: connected/);
    expect(r.text).toContain('Acme Inc');
    expect(r.text).toMatch(/connected by Ada Lovelace on 2026-12-17/);
    expect(r.text).toContain('read, issues:create');
    expect(r.text).toMatch(/access expires 2026-12-24/);
    expect(r.text).toMatch(/github: needs reconnect/);
    expect(r.text).toContain('acme (organization)');
    expect(r.text).toContain('pull_requests:read');
  });

  it('shows nothing secret', async () => {
    store().write('linear', LINEAR); store().write('github', GITHUB);
    const r = await cli(['connect', 'status']);
    expect(textHasSecret(r.text, [...SECRETS, 'surface-test-key'])).toBe(false);
  });

  it('an unreadable connection says so and names the reset command, and never crashes', async () => {
    store().write('linear', LINEAR);
    const r = await cli(['connect', 'status'], { ...env, SPEC_CONNECTOR_KEY: 'a-different-key' });
    expect(r.code).toBe(0);
    expect(r.text).toMatch(/linear: cannot be read.*spec connect reset linear/s);
  });

  it('runs even when spec.config.json is wrong (the way in must not need a valid file)', async () => {
    writeFileSync(join(repo.root, 'spec.config.json'), '{ nope');
    expect((await cli(['connect', 'status'])).code).toBe(0);
  });
});

describe('the dashboard Connections view (FR-925, FR-924)', () => {
  const dash = async () => { const d = await startDashboard({ root: repo.root, specDir: repo.dir, as: 'Eric', config: {}, env, model: null }); opened.push(d); return d; };

  it('serves the view and a JSON status of the same facts, with no secret', async () => {
    store().write('linear', LINEAR);
    const d = await dash();
    const page = await req(d.port, { path: '/connections', headers: authed(d) });
    expect(page.status).toBe(200);
    expect(page.headers['content-type']).toMatch(/text\/html/);
    const api = await req(d.port, { path: '/api/connections', headers: authed(d) });
    expect(api.status).toBe(200);
    const j = api.json();
    const lin = j.connections.find((c) => c.service === 'linear');
    expect(lin).toMatchObject({ state: 'connected', workspace: 'Acme Inc', connectedBy: 'Ada Lovelace', scopes: ['read', 'issues:create'] });
    expect(lin.connectedAt).toBe('2026-12-17T09:30:00.000Z');
    expect(j.connections.find((c) => c.service === 'github').state).toBe('not connected');
    expect(textHasSecret(api.text + page.text, SECRETS)).toBe(false);
  });

  it('needs the token like every other page', async () => {
    const d = await dash();
    expect((await req(d.port, { path: '/api/connections' })).status).toBe(401);
    expect((await req(d.port, { path: '/connections' })).status).toBe(401);
  });

  it('has no request that returns, exports, connects, revokes or resets a credential', async () => {
    store().write('linear', LINEAR);
    const d = await dash();
    const tries = [
      ['GET', '/api/connections/linear'], ['GET', '/api/connections/linear/token'], ['GET', '/api/credentials'], ['GET', '/api/token'], ['GET', '/api/connections/export'],
      ['POST', '/api/connect'], ['POST', '/api/connect/linear'], ['POST', '/api/connections'], ['POST', '/api/connections/linear'], ['POST', '/api/connections/linear/revoke'], ['POST', '/api/revoke'],
      ['POST', '/api/reset'], ['POST', '/api/connections/reset'], ['DELETE', '/api/connections/linear'], ['PUT', '/api/connections/linear'], ['GET', '/connect/linear'], ['GET', '/oauth/callback'],
    ];
    for (const [method, path] of tries) {
      const r = await req(d.port, { method, path, headers: authed(d, { connection: 'close' }), body: method === 'GET' ? null : '{}' }); // a fresh connection each time: an answer to a body the server did not read closes the old one
      expect(r.status, `${method} ${path}`).toBeGreaterThanOrEqual(400);
      expect(textHasSecret(r.text, SECRETS), `${method} ${path}`).toBe(false);
    }
    expect(store().read('linear').accessToken).toBe(ACCESS); // nothing was revoked or reset
  });

  it('the Connections page itself has no form and sends nothing but a read of the status', () => {
    const html = readFileSync(join(HERE, '..', 'src', 'dashboard', 'public', 'connections.html'), 'utf8');
    const js = readFileSync(join(HERE, '..', 'src', 'dashboard', 'public', 'connections.js'), 'utf8');
    expect(html).not.toMatch(/<form|<input|method=/i);
    expect(js).not.toMatch(/method:\s*['"](POST|PUT|DELETE|PATCH)/i);
    expect(js).toContain('/api/connections');
    expect(js).toMatch(/spec connect linear/); // it points at the terminal command instead — the how-to is in the bundle the React page is built from
  });
});

describe('the MCP connector (FR-924)', () => {
  it('has no tool that returns, exports, connects, revokes or resets a credential, and the connect verb refuses an agent', async () => {
    const server = createServer({ cwd: repo.root, env });
    const [a, b] = InMemoryTransport.createLinkedPair();
    const client = new Client({ name: 'test', version: '0' });
    await Promise.all([server.connect(b), client.connect(a)]);
    const { tools } = await client.listTools();
    expect(tools.map((t) => t.name).filter((n) => /connect|revoke|reset|credential|token|secret|key|auth/i.test(n))).toEqual([]);
    await client.close();
    store().write('linear', LINEAR);
    const lines = [];
    const code = await main(['--root', repo.root, 'connect', 'reset', 'linear'], { cwd: repo.root, env, forcedBy: 'agent', out: (s) => lines.push(s), err: (s) => lines.push(s) });
    expect(code).not.toBe(0);
    expect(store().read('linear').accessToken).toBe(ACCESS);
  });
});

// R: FR-924
// R: FR-925
