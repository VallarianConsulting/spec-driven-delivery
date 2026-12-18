import { describe, it, expect, afterEach } from 'vitest';
import http from 'node:http';
import { mkdtempSync, rmSync, realpathSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { startDashboard } from '../src/dashboard/server.mjs';
import { makeRepo, req, authed } from './helpers/dash-fixture.mjs';

const KEY = ['mk', 'round', 'key', 'six', 'a11c'].join('-');
const ENVKEY = ['mk', 'round', 'env', 'seven', 'b22d'].join('-');
const cleanups = [];
afterEach(async () => { while (cleanups.length) await cleanups.pop()(); });

/** A stand-in OpenRouter: records what it is sent. The dashboard's model fetch keeps the address it built and sends the request here. */
async function standInServer() {
  const seen = []; const targets = [];
  const server = http.createServer((rq, rs) => { let b = ''; rq.on('data', (c) => { b += c; }); rq.on('end', () => { seen.push({ path: rq.url, auth: rq.headers.authorization, body: JSON.parse(b || '{}') }); rs.writeHead(200, { 'content-type': 'application/json' }); rs.end(JSON.stringify({ choices: [{ message: { content: '{"components":[{"id":"a","label":"A"}],"edges":[]}' }, finish_reason: 'stop' }], usage: { prompt_tokens: 1, completion_tokens: 1 } })); }); });
  await new Promise((ok) => server.listen(0, '127.0.0.1', ok));
  const local = `http://127.0.0.1:${server.address().port}`;
  cleanups.push(() => new Promise((r) => { server.closeAllConnections?.(); server.close(r); }));
  return { seen, targets, fetch: (url, init) => { targets.push(String(url)); return fetch(String(url).replace('https://openrouter.ai', local), { ...init, dispatcher: undefined }); } };
}
async function dash({ env = {}, config = {} } = {}) {
  const S = await standInServer();
  const repo = makeRepo(); const state = realpathSync(mkdtempSync(join(tmpdir(), 'mkrt-state-')));
  const d = await startDashboard({ root: repo.root, specDir: repo.dir, as: 'Eric', config, env: { XDG_STATE_HOME: state, ...env }, model: null, auth: { modelFetch: S.fetch } });
  cleanups.push(async () => { await d.close(); rmSync(repo.root, { recursive: true, force: true }); rmSync(state, { recursive: true, force: true }); });
  const call = (path, o = {}) => req(d.port, { path, method: o.method || 'GET', headers: authed(d), body: o.body ?? null });
  const modelStep = () => call('/api/specs/new', { method: 'POST', body: { idea: 'a flower shop contact form' } }); // the dashboard draws the first diagram with the model
  return { S, d, call, modelStep };
}

describe('a key saved in the dashboard reaches the model at once, and goes when it is removed (spec 014 FR-1306)', () => {
  // R: FR-1306
  it('with no key a model step makes no request; after Save the next one reaches the OpenRouter stand-in with that key as the bearer; after Remove it makes none again', async () => {
    const t = await dash();
    expect((await t.modelStep()).status).toBe(200);
    expect(t.S.seen).toHaveLength(0);
    const set = await t.call('/api/model-key', { method: 'POST', body: { provider: 'openrouter', key: KEY, name: 'vendor/some-model' } });
    expect(set.status).toBe(200);
    expect((await t.modelStep()).status).toBe(200);
    expect(t.S.targets.length).toBeGreaterThan(0);
    expect(new Set(t.S.targets)).toEqual(new Set(['https://openrouter.ai/api/v1/chat/completions']));
    expect(t.S.seen.length).toBeGreaterThan(0);
    for (const r of t.S.seen) { expect(r.path).toBe('/api/v1/chat/completions'); expect(r.auth).toBe(`Bearer ${KEY}`); expect(r.body.model).toBe('vendor/some-model'); }
    expect((await t.call('/api/view')).json().header).toBeTruthy();
    const n = t.S.seen.length;
    await t.call('/api/model-key/remove', { method: 'POST', body: {} });
    expect((await t.modelStep()).status).toBe(200);
    expect(t.S.seen).toHaveLength(n);
  });
  // R: FR-1306
  it('Replace: the new key is the one sent from then on', async () => {
    const t = await dash();
    await t.call('/api/model-key', { method: 'POST', body: { provider: 'openrouter', key: KEY, name: 'a/b' } });
    await t.modelStep();
    const newer = `${KEY}-newer`;
    await t.call('/api/model-key', { method: 'POST', body: { provider: 'openrouter', key: newer, name: 'a/b' } });
    t.S.seen.length = 0;
    await t.modelStep();
    expect(t.S.seen.length).toBeGreaterThan(0);
    for (const r of t.S.seen) expect(r.auth).toBe(`Bearer ${newer}`);
  });
  // R: FR-1305
  it('an environment key wins: with the variable set, the key sent is the environment one, and saved or removed makes no difference to it', async () => {
    const cfg = { model: { provider: 'openai-compatible', base_url: 'https://openrouter.ai/api/v1', name: 'cfg/model', api_key_env: 'SPEC_OPENROUTER_KEY' } };
    const t = await dash({ env: { SPEC_OPENROUTER_KEY: ENVKEY, SPEC_KEY_HOSTS: 'openrouter.ai' }, config: cfg });
    await t.call('/api/model-key', { method: 'POST', body: { provider: 'openrouter', key: KEY, name: 'vendor/some-model' } });
    await t.modelStep();
    expect(t.S.seen.length).toBeGreaterThan(0);
    for (const r of t.S.seen) { expect(r.auth).toBe(`Bearer ${ENVKEY}`); expect(r.body.model).toBe('cfg/model'); }
    expect(JSON.stringify(t.S.seen)).not.toContain(KEY);
    await t.call('/api/model-key/remove', { method: 'POST', body: {} });
    t.S.seen.length = 0;
    await t.modelStep();
    for (const r of t.S.seen) expect(r.auth).toBe(`Bearer ${ENVKEY}`); // still the environment one
    expect(t.S.seen.length).toBeGreaterThan(0);
  });
  // R: FR-1306
});
