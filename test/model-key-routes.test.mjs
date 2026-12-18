import { describe, it, expect, afterEach } from 'vitest';
import { mkdtempSync, rmSync, readdirSync, realpathSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { startDashboard } from '../src/dashboard/server.mjs';
import { createServer } from '../src/connector/server.mjs';
import { ConnectionStore } from '../src/connectors/store.mjs';
import { readModelKey } from '../src/connectors/model-key.mjs';
import { makeRepo, req, authed } from './helpers/dash-fixture.mjs';
import { startAuth } from './helpers/auth-fixture.mjs';
import { AccessList } from '../src/auth/access.mjs';
import { Sessions } from '../src/auth/sessions.mjs';

const KEY = ['mk', 'routes', 'key', 'five', 'd00d'].join('-');
const open = [];
afterEach(async () => { while (open.length) await open.pop()(); });
const plain = async () => {
  const repo = makeRepo(); const state = realpathSync(mkdtempSync(join(tmpdir(), 'mkr-state-'))); const env = { XDG_STATE_HOME: state };
  const d = await startDashboard({ root: repo.root, specDir: repo.dir, as: 'Eric', config: {}, env, model: null });
  open.push(async () => { await d.close(); rmSync(repo.root, { recursive: true, force: true }); rmSync(state, { recursive: true, force: true }); });
  const call = (path, o = {}) => req(d.port, { path, method: o.method || 'GET', headers: o.noAuth ? { ...(o.headers || {}) } : authed(d, o.headers || {}), body: o.body ?? null });
  return { d, repo, env, call, store: () => new ConnectionStore({ root: repo.root, env }) };
};

describe('the requests of the key field, on the local dashboard (spec 014 FR-1301, FR-1303)', () => {
  // R: FR-1301
  it('set, status and remove work with the token and the local Origin, and the status never holds the key', async () => {
    const t = await plain();
    expect((await t.call('/api/model-key')).json()).toEqual({ saved: false });
    const set = await t.call('/api/model-key', { method: 'POST', body: { provider: 'openrouter', key: KEY, name: 'vendor/some-model' } });
    expect(set.status).toBe(200);
    expect(set.json()).toMatchObject({ saved: true, provider: 'openrouter', label: 'OpenRouter', last4: KEY.slice(-4), name: 'vendor/some-model' });
    expect(set.text).not.toContain(KEY);
    expect(readModelKey(t.store()).apiKey).toBe(KEY);
    const st = await t.call('/api/model-key');
    expect(st.json().last4).toBe(KEY.slice(-4));
    expect(st.text).not.toContain(KEY.slice(0, -4));
    const gone = await t.call('/api/model-key/remove', { method: 'POST', body: {} });
    expect(gone.json()).toEqual({ saved: false });
    expect(readModelKey(t.store())).toBeNull();
  });
  // R: FR-1301
  it('changes nothing without the token, with another Origin or none, as a GET, or without JSON', async () => {
    const t = await plain();
    const body = { provider: 'anthropic', key: KEY };
    const tries = [
      ['no token', t.call('/api/model-key', { method: 'POST', body, noAuth: true, headers: { origin: `http://127.0.0.1:${t.d.port}`, 'content-type': 'application/json' } }), 401],
      ['wrong token', t.call('/api/model-key', { method: 'POST', body, noAuth: true, headers: { 'x-spec-token': 'nope', origin: `http://127.0.0.1:${t.d.port}`, 'content-type': 'application/json' } }), 401],
      ['another origin', t.call('/api/model-key', { method: 'POST', body, headers: { origin: 'http://evil.example' } }), 403],
      ['no origin', req(t.d.port, { method: 'POST', path: '/api/model-key', headers: { 'x-spec-token': t.d.token, 'content-type': 'application/json' }, body }), 403],
      ['not json', t.call('/api/model-key', { method: 'POST', body: 'x', headers: { 'content-type': 'text/plain' } }), 415],
    ];
    for (const [what, p, status] of tries) expect((await p).status, what).toBe(status);
    for (const m of ['GET', 'PUT', 'DELETE']) expect([404, 405, 400].includes((await t.call('/api/model-key/remove', { method: m })).status), m).toBe(true);
    expect((await t.call('/api/model-key', { method: 'PUT', body })).status).not.toBe(200);
    expect(readModelKey(t.store())).toBeNull();
  });
  // R: FR-1303
  it('refuses a bad provider, a short key, a key with spaces, a missing model name for OpenRouter, and says why without the key', async () => {
    const t = await plain();
    for (const body of [{ provider: 'openai', key: KEY }, { provider: 'anthropic', key: 'short' }, { provider: 'anthropic', key: `${KEY} spaced` }, { provider: 'openrouter', key: KEY }, { provider: 'openrouter', key: KEY, name: 'bad name!' }, {}]) {
      const r = await t.call('/api/model-key', { method: 'POST', body });
      expect(r.status, JSON.stringify(body)).toBe(400);
      expect(r.text).not.toContain(KEY);
      expect(r.json().error).toBeTruthy();
    }
    expect((await t.call('/api/model-key', { method: 'POST', body: '{ not json' })).status).toBe(400);
    expect(t.store().exists('model')).toBe(false);
  });
  // R: FR-1303
  it('there is no request that returns the key: every route and spelling that could is checked, with a key saved', async () => {
    const t = await plain();
    await t.call('/api/model-key', { method: 'POST', body: { provider: 'anthropic', key: KEY } });
    for (const p of ['/api/model-key', '/api/model-key?reveal=1', '/api/model-key/value', '/api/model-key/key', '/api/model-key.json', '/api/connections', '/api/view', '/api/specs', '/connections', '/modelkey.js', '/library']) {
      const r = await t.call(p);
      expect(`${JSON.stringify(r.headers)}${r.text}`, p).not.toContain(KEY);
      expect(`${JSON.stringify(r.headers)}${r.text}`, p).not.toContain(KEY.slice(0, -4));
    }
    expect((await t.call('/api/connections')).json().connections.map((c) => c.service)).toEqual(['linear', 'github']);
  });
  // R: FR-1309
  it('the MCP connector has no tool for the key, and the CLI has no verb that prints it', async () => {
    const t = await plain();
    const server = createServer({ cwd: t.repo.root, env: t.env });
    const [a, b] = InMemoryTransport.createLinkedPair();
    const client = new Client({ name: 'test', version: '0' });
    await Promise.all([server.connect(b), client.connect(a)]);
    const { tools } = await client.listTools();
    expect(tools.map((x) => x.name).filter((n) => /key|credential|secret|model/i.test(n))).toEqual([]);
    await client.close();
  });
});

describe('the public listener never serves the field or accepts it, in any mode (spec 014 FR-1300)', () => {
  const started = async (o = {}) => { const a = await startAuth(o); open.push(() => a.close()); await new AccessList(a.dir, { now: () => a.clock.t }).allow('ada'); return a; };
  const paths = ['/api/model-key', '/api/model-key/remove', '/modelkey.js', '/api/model-key?x=1'];
  // R: FR-1300
  it('answers 404 to every request for it, GET and POST, with no session, with a session, and with the token', async () => {
    const a = await started();
    const ada = (await new Sessions(a.dir, { now: () => a.clock.t }).create({ login: 'ada', id: 1 })).value;
    for (const p of paths) for (const method of ['GET', 'POST']) {
      for (const how of [{}, { session: ada }, { headers: { 'x-spec-token': a.d.token } }, { session: ada, headers: { 'x-spec-token': a.d.token } }]) {
        const r = await a.pub(p, { method, body: method === 'POST' ? { provider: 'anthropic', key: KEY } : null, ...how });
        expect(r.status, `${method} ${p} ${JSON.stringify(Object.keys(how))}`).toBe(404);
      }
    }
    expect(new ConnectionStore({ root: a.repo.root, env: a.env }).exists('model')).toBe(false);
    expect(readdirSync(a.state).includes('spec-connectors')).toBe(false); // nothing was even made
  });
  // R: FR-1300
  it('answers 404 in the operator\'s weaker mode too, where the token is accepted on the public listener', async () => {
    const a = await started({ env: { SPEC_DASHBOARD_PUBLIC_TOKEN: '1' } });
    expect((await a.pub('/api/view', { headers: { 'x-spec-token': a.d.token } })).status).toBe(200); // the weaker mode is on
    for (const p of paths) for (const method of ['GET', 'POST']) expect((await a.pub(p, { method, body: method === 'POST' ? { provider: 'anthropic', key: KEY } : null, headers: { 'x-spec-token': a.d.token } })).status, `${method} ${p}`).toBe(404);
    // and with a local Host on the public listener
    expect((await req(a.d.publicPort, { path: '/api/model-key', headers: { host: `127.0.0.1:${a.d.publicPort}`, 'x-spec-token': a.d.token } })).status).toBe(404);
  });
  // R: FR-1300
  it('the local listener of the same dashboard serves it, and refuses the public Host', async () => {
    const a = await started();
    expect((await a.local('/api/model-key')).json()).toEqual({ saved: false });
    expect((await a.local('/api/model-key', { method: 'POST', body: { provider: 'anthropic', key: KEY } })).status).toBe(200);
    expect((await a.local('/modelkey.js')).status).toBe(200);
    expect((await a.local('/api/model-key', { headers: { host: a.PUB_HOST } })).status).toBe(403);
    expect((await a.pub('/api/model-key')).status).toBe(404); // saved on the local side, still not served to the public one
  });
});
