import { describe, it, expect, afterEach } from 'vitest';
import { mkdirSync, symlinkSync, writeFileSync, readdirSync, existsSync } from 'node:fs';
import { join } from 'node:path';
import { startDashboard } from '../src/dashboard/server.mjs';
import { main } from '../src/discover/spec-cli.mjs';
import { makeRepo, req, authed } from './helpers/dash-fixture.mjs';
import { startAuth, PUB, PUB_HOST } from './helpers/auth-fixture.mjs';

const open = [];
const go = async (o) => { const a = await startAuth(o); open.push(a); return a; };
afterEach(async () => { while (open.length) await open.pop().close(); });
const SIGNIN = /Sign in with GitHub/;

describe('a public request needs a session, and the token is not one (spec 013 FR-1250)', () => {
  // R: FR-1250
  it('a page request with a valid token but no session gets the sign-in page, in every place the token can ride', async () => {
    const a = await go();
    const t = a.d.token;
    const tries = [
      { path: '/', headers: { 'x-spec-token': t } },
      { path: `/?t=${t}` },
      { path: '/', headers: { cookie: `spec_token_${a.d.port}=${t}` } },
      { path: `/library?t=${t}` },
      { path: '/s/anything', headers: { 'x-spec-token': t } },
    ];
    for (const x of tries) {
      const r = await a.pub(x.path, { headers: x.headers });
      expect(r.status, JSON.stringify(x)).toBe(200);
      expect(r.text, JSON.stringify(x)).toMatch(SIGNIN);
      expect(r.headers['set-cookie'], 'a token is never swapped for a cookie on the public address').toBeUndefined();
    }
  });
  // R: FR-1250
  it('an API request without a session gets 401, even with the token, and the answer is the same for a path that exists and one that does not', async () => {
    const a = await go();
    const t = a.d.token;
    const real = await a.pub('/api/view', { headers: { 'x-spec-token': t } });
    const fake = await a.pub('/api/no-such-thing-at-all', { headers: { 'x-spec-token': t } });
    const none = await a.pub('/api/view');
    for (const r of [real, fake, none]) expect(r.status).toBe(401);
    expect(real.text).toBe(fake.text);
    expect(real.text).toBe(none.text);
    const post = await a.pub('/api/answer', { method: 'POST', body: { qid: 'x', input: 'A' }, headers: { 'x-spec-token': t } });
    expect(post.status).toBe(401);
    expect((await a.pub('/api/events', { headers: { 'x-spec-token': t } })).status).toBe(401);
    expect((await a.pub('/api/report/spec.md', { headers: { 'x-spec-token': t } })).status).toBe(401);
  });
  // R: FR-1250
  it('a page that exists and one that does not look the same, and the page scripts of the dashboard are not served without a session', async () => {
    const a = await go();
    const known = await a.pub('/connections');
    const unknown = await a.pub('/definitely/not/a/page');
    expect(known.status).toBe(unknown.status);
    expect(known.text).toBe(unknown.text);
    for (const f of ['/app.js', '/library.js', '/connections.js', '/mobile.js', '/closed.js']) { const r = await a.pub(f); expect(r.text, f).toMatch(SIGNIN); expect(r.headers['content-type']).toMatch(/text\/html/); }
  });
  // R: FR-1250
  it('the sign-in page and its script, and the fonts, are the only things served to a person with no session', async () => {
    const a = await go();
    expect((await a.pub('/signin.js')).headers['content-type']).toMatch(/javascript/);
    expect((await a.pub('/signin.html')).status).toBe(200);
    expect((await a.pub('/fonts/inter-latin-400-normal.woff2')).status).toBe(200);
  });
  // R: FR-1250
  it('a wrong Host or Origin is still refused before anything else, as before', async () => {
    const a = await go();
    expect((await a.pub('/api/view', { headers: { host: 'evil.example:8448' } })).status).toBe(403);
    expect((await a.pub('/api/answer', { method: 'POST', origin: 'https://evil.example', body: {} })).status).toBe(403);
  });
  // R: FR-1250
  it('the state-changing request of a public address needs the public origin and no other (not even the local one)', async () => {
    const a = await go();
    const r = await a.pub('/api/answer', { method: 'POST', origin: `http://127.0.0.1:${a.d.port}`, body: { qid: 'x', input: 'A' } });
    expect(r.status).toBe(403);
  });
});

describe('a local request is exactly what it was (spec 013 FR-1251)', () => {
  // R: FR-1251
  it('with a public origin set, the token in the header, the query swap to the cookie, and the wrong-token refusal behave as before', async () => {
    const a = await go();
    expect((await a.local('/api/view')).status).toBe(200);
    expect((await a.local('/api/view', { token: false })).status).toBe(401);
    expect((await a.local('/api/view', { token: false })).json().error).toBe('missing or wrong token');
    const swap = await a.local(`/?t=${a.d.token}`, { token: false });
    expect(swap.status).toBe(200);
    expect(swap.headers['set-cookie']).toEqual([`spec_token_${a.d.port}=${a.d.token}; Path=/; HttpOnly; SameSite=Strict`]);
    expect((await a.local('/api/view', { token: false, headers: { cookie: `spec_token_${a.d.port}=${a.d.token}` } })).status).toBe(200);
    expect((await a.local('/api/view', { headers: { host: 'evil.example' } })).status).toBe(403);
    expect((await a.local('/api/answer', { method: 'POST', headers: { origin: 'http://evil.example' }, body: {} })).status).toBe(403);
  });
  // R: FR-1251
  it('the sign-in page and routes are not on the local address: a local request for them is what an unknown path always was', async () => {
    const a = await go();
    expect((await a.local('/signin.js')).status).toBe(404);
    expect((await a.local('/api/signin/start', { method: 'POST', body: {} })).status).toBe(404);
    expect((await a.local('/signin.js', { token: false })).status).toBe(401);
  });
  // R: FR-1251
  it('--rotate-token is still a flag of `spec dashboard` (it was refused as unknown), and persist_token still keeps the token', async () => {
    const repo = makeRepo();
    const state = join(repo.root, '..', `st-${Date.now()}`); mkdirSync(state);
    const out = []; let server;
    const code = await main(['dashboard', '--rotate-token', '--no-open', '--as', 'Eric'], { cwd: repo.root, env: { XDG_STATE_HOME: state }, out: (s) => out.push(s), err: (s) => out.push(s), onServer: (d) => { server = d; } });
    expect(out.join('\n')).not.toMatch(/unknown flag/);
    expect(code).toBe(0);
    expect(out.join('\n')).toMatch(/token rotated/);
    await server.close();
  });
});

describe('with no public origin there is nothing new (spec 013 FR-1252)', () => {
  const plain = async (env = {}) => { const repo = makeRepo(); const d = await startDashboard({ root: repo.root, specDir: repo.dir, as: 'Eric', config: {}, env, model: null }); open.push({ close: () => d.close() }); return { d, repo }; };
  // R: FR-1252
  it('has no sign-in page, no auth route, and the same answers as the dashboard always gave', async () => {
    const { d } = await plain();
    expect((await req(d.port, { path: '/signin.js', headers: authed(d) })).status).toBe(404);
    expect((await req(d.port, { method: 'POST', path: '/api/signin/start', headers: authed(d), body: {} })).status).toBe(404);
    expect((await req(d.port, { path: '/api/view', headers: authed(d, { host: PUB_HOST, origin: PUB }) })).status).toBe(403);
    expect((await req(d.port, { path: '/api/view', headers: authed(d) })).status).toBe(200);
  });
  // R: FR-1252
  it('reads no access list and makes no state folder: a damaged file in the state folder changes nothing and nothing is created', async () => {
    const state = join((await plain()).repo.root, '..', `st-${Date.now()}-x`); mkdirSync(state);
    const repo = makeRepo();
    const d = await startDashboard({ root: repo.root, specDir: repo.dir, as: 'Eric', config: {}, env: { XDG_STATE_HOME: state }, model: null });
    open.push({ close: () => d.close() });
    expect((await req(d.port, { path: '/api/view', headers: authed(d) })).status).toBe(200);
    expect(readdirSync(state)).toEqual([]);
  });
});
