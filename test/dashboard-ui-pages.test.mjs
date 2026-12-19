import { describe, it, expect, afterEach } from 'vitest';
import { startAuth } from './helpers/auth-fixture.mjs';
import { makeRepo, req, authed } from './helpers/dash-fixture.mjs';
import { startDashboard } from '../src/dashboard/server.mjs';
import { AccessList } from '../src/auth/access.mjs';

// Spec 017 (phase 2) FR-1601, FR-1602: the React pages are served at the same routes with the same statuses, and every security property of
// specs 009, 013 and 014 is proven again on them. Red first: written against the plain-HTML pages, which fail the "is the React build" line.
const open = [];
afterEach(async () => { while (open.length) await open.pop()(); });
const boot = async (o = {}) => { const a = await startAuth(o); open.push(() => a.close()); return a; };
const MODEL_KEY = /model-?key|modelkey|sk-ant|sk-or-|api[_-]?key/i;

describe('the sign-in page is the React build (spec 017 FR-1600, FR-1601)', () => {
  // R: FR-1601
  it('is served at /, /signin.html and /signin/link/<code> with no session, as 200 HTML, and its script at /signin.js, the same routes as before', async () => {
    const a = await boot();
    for (const p of ['/', '/signin.html']) {
      const r = await a.pub(p);
      expect(r.status, p).toBe(200);
      expect(r.headers['content-type']).toMatch(/^text\/html/);
      expect(r.text, p).toContain('data-ui="react"');
      expect(r.text, p).toContain('<script src="/signin.js" defer></script>');
      expect(r.headers['cache-control']).toBe('no-store');
    }
    const js = await a.pub('/signin.js');
    expect(js.status).toBe(200);
    expect(js.headers['content-type']).toMatch(/javascript/);
    expect(js.text.length).toBeGreaterThan(50000); // React is in it: one self-contained file, served before any session exists
    expect((await a.pub('/signin/link/nope')).status).toBe(200);
  });

  // R: FR-1601
  it('carries its words in the HTML itself, so the page says what it is with or without script', async () => {
    const a = await boot();
    const r = await a.pub('/signin.html');
    for (const s of ['Sign in with GitHub', 'Only enter a code you started here yourself.', 'Nobody has been set up to sign in yet']) expect(r.text, s).toContain(s);
  });
});

describe('the security properties still hold on the React sign-in page (spec 017 FR-1602)', () => {
  // R: FR-1602
  it('the page and its script have no model key field, no password input and no credential of any kind', async () => {
    const a = await boot();
    for (const p of ['/signin.html', '/signin.js']) {
      const r = await a.pub(p);
      expect(r.text, p).not.toMatch(MODEL_KEY);
      expect(r.text, p).not.toMatch(/type="password"|type=\\?"password/);
      expect(r.text, p).not.toContain(a.d.token);
    }
  });

  // R: FR-1602
  it('a wrong or missing session still gets the sign-in page and never a page of the dashboard, and the token in the address is not echoed', async () => {
    const a = await boot();
    for (const p of ['/', '/library', '/connections', '/s/anything']) {
      const r = await a.pub(`${p}?t=${a.d.token}`);
      expect(r.text, p).toContain('data-ui="react"');
      expect(r.text, p).not.toContain(a.d.token);
    }
    expect((await a.pub('/api/view')).status).toBe(401);
  });

  // R: FR-1602
  it('the public listener answers 404 for the model key field, its script and its requests, with no session and with a session', async () => {
    const a = await boot(); await new AccessList(a.dir).allow('ada');
    const { session } = await a.signIn('ada');
    for (const how of [{}, { session }]) {
      for (const p of ['/modelkey.js', '/api/model-key', '/api/model-key/remove']) for (const method of ['GET', 'POST']) {
        expect((await a.pub(p, { method, body: method === 'POST' ? { provider: 'anthropic', key: 'x' } : null, ...how })).status, `${method} ${p}`).toBe(404);
      }
    }
  });

  // R: FR-1602
  it('no response the public listener gave while a person signed in holds the session, a token or a model key', async () => {
    const a = await boot(); await new AccessList(a.dir).allow('ada');
    const { session } = await a.signIn('ada');
    await a.pub('/', { session }); await a.pub('/signin.html'); await a.pub('/signin.js');
    for (const r of a.responses) {
      if (!r.text) continue;
      expect(r.text, `${r.method} ${r.path}`).not.toContain(session);
      expect(r.text, `${r.method} ${r.path}`).not.toContain(a.d.token);
    }
  });
});

describe('the local listener is unchanged (spec 017 FR-1601)', () => {
  // R: FR-1601
  it('still serves the model key field only on the local listener, with the token', async () => {
    const repo = makeRepo();
    const d = await startDashboard({ root: repo.root, specDir: repo.dir, as: 'Eric', config: {}, env: {}, model: null });
    open.push(async () => { await d.close(); });
    expect((await req(d.port, { path: '/modelkey.js', headers: { 'x-spec-token': d.token } })).status).toBe(200);
    expect((await req(d.port, { path: '/api/model-key', headers: authed(d) })).status).toBe(200);
    expect((await req(d.port, { path: '/api/model-key' })).status).toBe(401);
  });
});
