import { describe, it, expect, afterEach } from 'vitest';
import http from 'node:http';
import { mkdtempSync, rmSync, realpathSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { startDashboard } from '../src/dashboard/server.mjs';
import { main } from '../src/discover/spec-cli.mjs';
import { ConnectionStore } from '../src/connectors/store.mjs';
import { saveModelKey } from '../src/connectors/model-key.mjs';
import { makeRepo, req, authed } from './helpers/dash-fixture.mjs';
import { findSecrets, filesUnder } from './helpers/secrets.mjs';

const K1 = ['mk', 'sweep', 'key', 'twelve', '0a1b'].join('-');
const K2 = ['mk', 'sweep', 'key', 'thirteen', '2c3d'].join('-');
const cleanups = [];
afterEach(async () => { while (cleanups.length) await cleanups.pop()(); });

describe('the model key is nowhere but the encrypted store (spec 014 FR-1302, FR-1303)', () => {
  // R: FR-1302
  it('after a save, a replace, a use, a bad request, a remove and a save again, a search of the repo, the state folders, every log, every response and every message finds none of it', async () => {
    const seenByServer = [];
    const server = http.createServer((rq, rs) => { let b = ''; rq.on('data', (c) => { b += c; }); rq.on('end', () => { seenByServer.push({ url: rq.url, headers: rq.headers, body: b }); rs.writeHead(200, { 'content-type': 'application/json' }); rs.end(JSON.stringify({ choices: [{ message: { content: '{"components":[{"id":"a","label":"A"}],"edges":[]}' }, finish_reason: 'stop' }], usage: { prompt_tokens: 1, completion_tokens: 1 } })); }); });
    await new Promise((ok) => server.listen(0, '127.0.0.1', ok));
    cleanups.push(() => new Promise((r) => { server.closeAllConnections?.(); server.close(r); }));
    const local = `http://127.0.0.1:${server.address().port}`;
    const repo = makeRepo(); const state = realpathSync(mkdtempSync(join(tmpdir(), 'mkn-state-'))); const env = { XDG_STATE_HOME: state };
    const logs = []; const messages = [];
    const d = await startDashboard({ root: repo.root, specDir: repo.dir, as: 'Eric', config: {}, env, model: null, notice: (m) => messages.push(m), auth: { modelFetch: (u, i) => fetch(String(u).replace('https://openrouter.ai', local), { ...i, dispatcher: undefined }) } });
    cleanups.push(async () => { await d.close(); rmSync(repo.root, { recursive: true, force: true }); rmSync(state, { recursive: true, force: true }); });
    const responses = [];
    const call = async (path, o = {}) => { const r = await req(d.port, { path, method: o.method || 'GET', headers: authed(d, o.headers || {}), body: o.body ?? null }); responses.push(`${path}\n${JSON.stringify(r.headers)}\n${r.text}`); return r; };
    await call('/api/model-key', { method: 'POST', body: { provider: 'openrouter', key: K1, name: 'vendor/some-model' } });
    await call('/api/model-key', { method: 'POST', body: { provider: 'openrouter', key: K2, name: 'vendor/some-model' } });
    await call('/api/model-key', { method: 'POST', body: { provider: 'openrouter', key: 'x' } });
    await call('/api/model-key', { method: 'POST', body: { provider: 'nope', key: K2 } });
    await call('/api/model-key', { method: 'POST', body: '{ broken' });
    await call('/api/specs/new', { method: 'POST', body: { idea: 'a flower shop contact form' } }); // a model step: the key is used
    await call('/api/model-key'); await call('/connections'); await call('/api/connections'); await call('/api/view');
    await call('/api/model-key/remove', { method: 'POST', body: {} });
    await call('/api/model-key', { method: 'POST', body: { provider: 'anthropic', key: K1 } });
    // the CLI looks at it too
    const out = [];
    for (const a of [['doctor'], ['connect', 'status'], ['config', 'check']]) await main(['--root', repo.root, ...a], { cwd: repo.root, env, out: (s) => out.push(String(s)), err: (s) => out.push(String(s)), checkExec: async () => ({ code: 0, stdout: 'true\n', stderr: '' }) });
    expect(seenByServer.length).toBeGreaterThan(0);
    // 1. files: the repo, the state folders (the encrypted file holds it in neither plain nor base64)
    expect(findSecrets([repo.root, state], [K1, K2], (p) => p.endsWith('/key'))).toEqual([]);
    expect(findSecrets([repo.root], [K1, K2])).toEqual([]);
    // 2. logs: every .log file under the state and the repo
    for (const f of [...filesUnder(state), ...filesUnder(repo.root)].filter((f) => /\.log$/.test(f))) { const t = readFileSync(f, 'utf8'); expect(t, f).not.toContain(K1); expect(t, f).not.toContain(K2); }
    // 3. responses and messages, whole
    for (const r of responses) { expect(r).not.toContain(K1); expect(r).not.toContain(K2); expect(r).not.toContain(K1.slice(0, -4)); }
    for (const m of [...messages, ...out]) { expect(m).not.toContain(K1); expect(m).not.toContain(K2); }
    // 4. the model server saw the key only as the bearer, never in a URL or a body
    for (const s of seenByServer) { expect(s.url).not.toContain(K2); expect(s.body).not.toContain(K2); expect(s.headers.authorization).toBe(`Bearer ${K2}`); }
    // 5. and it IS in the encrypted store: the record decrypts to the key last saved
    expect(new ConnectionStore({ root: repo.root, env }).read('model').apiKey).toBe(K1);
    expect(readdirSync(new ConnectionStore({ root: repo.root, env }).dir).sort()).toEqual(['key', 'model.enc']);
    expect(logs).toEqual([]);
  });
  // R: FR-1303
  it('a damaged or unreadable record gives one message that names the reset command and holds no key, in the page status, the CLI and the dashboard', async () => {
    const repo = makeRepo(); const state = realpathSync(mkdtempSync(join(tmpdir(), 'mkn-state-'))); const env = { XDG_STATE_HOME: state };
    const store = new ConnectionStore({ root: repo.root, env });
    saveModelKey(store, { provider: 'anthropic', key: K1 });
    writeFileSync(join(store.dir, 'model.enc'), Buffer.concat([Buffer.from('SPC1'), Buffer.alloc(80, 7)]), { mode: 0o600 });
    const d = await startDashboard({ root: repo.root, specDir: repo.dir, as: 'Eric', config: {}, env, model: null });
    try {
      const r = await req(d.port, { path: '/api/model-key', headers: authed(d) });
      expect(r.status).toBe(200);
      expect(r.json()).toMatchObject({ saved: false, unreadable: true });
      expect(r.json().note).toMatch(/spec connect reset model/);
      expect(r.text).not.toContain(K1);
      const out = []; await main(['--root', repo.root, 'doctor'], { cwd: repo.root, env, out: (s) => out.push(s), err: (s) => out.push(s), checkExec: async () => ({ code: 0, stdout: 'true\n', stderr: '' }) });
      expect(out.join('\n')).toMatch(/model key: the saved key cannot be read/);
      expect(out.join('\n')).not.toContain(K1);
    } finally { await d.close(); rmSync(repo.root, { recursive: true, force: true }); rmSync(state, { recursive: true, force: true }); }
  });
});
