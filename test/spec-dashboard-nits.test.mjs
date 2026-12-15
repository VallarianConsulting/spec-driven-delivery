import { describe, it, expect, afterEach } from 'vitest';
import { readFileSync, writeFileSync, symlinkSync, mkdtempSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import http from 'node:http';
import { startDashboard } from '../src/dashboard/server.mjs';
import { FakeModel } from '../src/discover/model.mjs';
import { safeWrite } from '../src/discover/safe-write.mjs';
import { saveState, loadState } from '../src/discover/store.mjs';
import { writePlanFiles } from '../src/discover/plan-store.mjs';
import { PLAN } from './fixtures/v2-plan.mjs';
import { makeRepo, req, authed } from './helpers/dash-fixture.mjs';

const open = [];
afterEach(async () => { while (open.length) await open.pop().close(); });
async function dash(start = {}) {
  const repo = makeRepo();
  const d = await startDashboard({ root: repo.root, specDir: repo.dir, as: 'Eric', config: {}, env: {}, model: null, ...start });
  open.push(d);
  return { d, ...repo };
}
const events = (d, headers) => new Promise((resolve, reject) => {
  const r = http.get({ host: '127.0.0.1', port: d.port, path: '/api/events', headers: { host: `127.0.0.1:${d.port}`, ...headers } }, (res) => { r.destroy(); resolve(res); });
  r.on('error', (e) => { if (e.code !== 'ECONNRESET') reject(e); });
  setTimeout(() => reject(new Error('no response')), 4000);
});

describe('SSE headers', () => {
  // R: FR-678
  it('the event stream carries nosniff, CSP and referrer-policy like every other response', async () => {
    const { d } = await dash();
    const res = await events(d, { 'x-spec-token': d.token });
    expect(res.statusCode).toBe(200);
    expect(res.headers['x-content-type-options']).toBe('nosniff');
    expect(res.headers['content-security-policy']).toMatch(/default-src 'none'/);
    expect(res.headers['referrer-policy']).toBe('no-referrer');
  });
});

describe('skip identity', () => {
  // R: FR-679
  it('skip needs the human name like answer, and logs by:human with the name', async () => {
    const repo = makeRepo();
    const d0 = await startDashboard({ root: repo.root, specDir: repo.dir, config: {}, env: {}, model: null });
    open.push(d0);
    const no = await req(d0.port, { method: 'POST', path: '/api/skip', headers: authed(d0), body: { qid: 'fullScope' } });
    expect(no.status).toBe(400);
    expect(no.text).toMatch(/--as|human_name/);
    expect(loadState(repo.dir).skipped || []).toEqual([]);
    const { d, dir } = await dash();
    expect((await req(d.port, { method: 'POST', path: '/api/skip', headers: authed(d), body: { qid: 'fullScope' } })).status).toBe(200);
    const ev = loadState(dir).log.find((e) => e.ev === 'skipped');
    expect(ev).toMatchObject({ qid: 'fullScope', by: 'human', name: 'Eric' });
  });
});

describe('safe write', () => {
  // R: FR-680
  it('refuses to write through a symlink and leaves the target alone', () => {
    const base = mkdtempSync(join(tmpdir(), 'sw-'));
    const target = join(base, 'target.txt');
    writeFileSync(target, 'precious');
    symlinkSync(target, join(base, 'link.json'));
    expect(() => safeWrite(base, 'link.json', 'x')).toThrow(/symlink/);
    expect(readFileSync(target, 'utf8')).toBe('precious');
    safeWrite(base, 'ok.json', 'fine');
    expect(readFileSync(join(base, 'ok.json'), 'utf8')).toBe('fine');
    safeWrite(base, 'ok.json', 'again');
    expect(readFileSync(join(base, 'ok.json'), 'utf8')).toBe('again');
    expect(() => safeWrite(base, '../evil', 'x')).toThrow(/name/);
    rmSync(base, { recursive: true, force: true });
  });

  // R: FR-680
  it('state, plan and arch writers all refuse a symlinked file in the spec folder', async () => {
    const { dir } = await dash();
    const outside = join(mkdtempSync(join(tmpdir(), 'out-')), 'victim');
    writeFileSync(outside, 'precious');
    const st = loadState(dir);
    for (const name of ['spec.md', 'question-log.md', 'state.json']) {
      rmSync(join(dir, name)); symlinkSync(outside, join(dir, name));
      expect(() => saveState(dir, st)).toThrow(/symlink/);
      rmSync(join(dir, name)); writeFileSync(join(dir, name), name === 'state.json' ? JSON.stringify(st) : 'x');
    }
    const planned = { ...st, plan: { ...JSON.parse(JSON.stringify(PLAN)), totalMonthlyUsd: 0, status: 'draft' }, stack: null };
    for (const name of ['plan.md', 'plan.json', 'stack.json', 'diagram.mmd']) {
      symlinkSync(outside, join(dir, name));
      expect(() => writePlanFiles(dir, planned)).toThrow(/symlink/);
      rmSync(join(dir, name), { force: true });
    }
    expect(readFileSync(outside, 'utf8')).toBe('precious');
  });

  // R: FR-680
  it('arch-draft does not follow a symlinked arch.json; the answer still lands and says why', async () => {
    const model = new FakeModel({ 'arch-draft': { components: [{ id: 'a', label: 'a' }], edges: [] } });
    const { d, dir } = await dash({ model });
    const outside = join(mkdtempSync(join(tmpdir(), 'out-')), 'victim');
    writeFileSync(outside, 'precious');
    symlinkSync(outside, join(dir, 'arch.json'));
    const r = await req(d.port, { method: 'POST', path: '/api/answer', headers: authed(d), body: { qid: 'fullScope', input: 'C' } });
    expect(r.status).toBe(200);
    expect(readFileSync(outside, 'utf8')).toBe('precious');
    expect(r.json().arch.note).toMatch(/symlink/);
  });
});

describe('token cookie', () => {
  // R: FR-681
  it('the page load sets an HttpOnly SameSite=Strict cookie and the page source carries no token', async () => {
    const { d } = await dash();
    const r = await req(d.port, { path: `/?t=${d.token}` });
    expect(r.status).toBe(200);
    const c = [].concat(r.headers['set-cookie'] || []).join(';');
    expect(c).toMatch(/HttpOnly/i);
    expect(c).toMatch(/SameSite=Strict/i);
    expect(c).toContain(d.token);
    expect(r.text).not.toContain(d.token);
  });

  // R: FR-681
  it('the cookie alone authenticates the page, the API and the event stream; a query token does not open the stream', async () => {
    const { d } = await dash();
    const cookie = `spec_token_${d.port}=${d.token}`;
    expect((await req(d.port, { path: '/', headers: { cookie } })).status).toBe(200);
    expect((await req(d.port, { path: '/api/view', headers: { cookie } })).status).toBe(200);
    expect((await events(d, { cookie })).statusCode).toBe(200);
    expect((await req(d.port, { path: '/api/view', headers: { cookie: `spec_token_${d.port}=wrong` } })).status).toBe(401);
    expect((await req(d.port, { path: `/api/events?t=${d.token}` })).status).toBe(401);
    expect((await req(d.port, { path: `/api/view?t=${d.token}` })).status).toBe(401);
    const post = await req(d.port, { method: 'POST', path: '/api/skip', headers: { cookie, 'content-type': 'application/json' }, body: { qid: 'fullScope' } });
    expect(post.status).toBe(403); // a cookie never lets a state change skip the Origin check
  });

  // R: FR-681
  it('the cookie is named for the port; a wrong value or another port\'s name is no credential and never shadows a query token', async () => {
    const { d } = await dash();
    const d2 = (await dash()).d;
    const c = [].concat((await req(d.port, { path: `/?t=${d.token}` })).headers['set-cookie']).join(';');
    expect(c).toContain(`spec_token_${d.port}=`);
    expect((await req(d.port, { path: '/api/view', headers: { cookie: `spec_token_${d.port}=${'x'.repeat(d.token.length)}` } })).status).toBe(401);
    expect((await req(d.port, { path: '/api/view', headers: { cookie: `spec_token_${d2.port}=${d.token}` } })).status).toBe(401);
    expect((await req(d.port, { path: '/api/view', headers: { cookie: `spec_token=${d.token}` } })).status).toBe(401);
    // a bad cookie does not block a valid query token on the page load, and the good cookie replaces it
    const r = await req(d.port, { path: `/?t=${d.token}`, headers: { cookie: `spec_token_${d.port}=bad` } });
    expect(r.status).toBe(200);
    expect([].concat(r.headers['set-cookie']).join(';')).toContain(d.token);
    // two dashboards do not accept each other's tokens, by header, cookie or query
    expect((await req(d2.port, { path: '/api/view', headers: { 'x-spec-token': d.token } })).status).toBe(401);
    expect((await req(d2.port, { path: '/api/view', headers: { cookie: `spec_token_${d2.port}=${d.token}` } })).status).toBe(401);
    expect((await req(d2.port, { path: `/?t=${d.token}` })).status).toBe(401);
  });
});
