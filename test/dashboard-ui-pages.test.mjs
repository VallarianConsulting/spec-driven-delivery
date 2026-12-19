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

// ---- the spec page ----
const T = async (o = {}) => {
  const repo = makeRepo();
  const d = await startDashboard({ root: repo.root, specDir: repo.dir, as: 'Eric', config: {}, env: {}, model: null, ...o });
  open.push(async () => { await d.close(); });
  return { repo, d, get: (path, headers = {}) => req(d.port, { path, headers }) };
};

describe('the spec page is the React build (spec 017 FR-1600, FR-1601)', () => {
  // R: FR-1601
  it('opens with the token in the address as it always did: 200 HTML, the same cookie, the spec id, closed.js then app.js, and no token in the page', async () => {
    const t = await T();
    const r = await t.get(`/?t=${t.d.token}`);
    expect(r.status).toBe(200);
    expect(r.headers['content-type']).toBe('text/html; charset=utf-8');
    expect([].concat(r.headers['set-cookie'])).toEqual([`spec_token_${t.d.port}=${t.d.token}; Path=/; HttpOnly; SameSite=Strict`]);
    expect(r.text).toContain('data-ui="react"');
    expect(r.text).toMatch(/<meta name="spec-id" content="[^"]+">/);
    expect(r.text.indexOf('<script src="/closed.js" defer></script>')).toBeGreaterThan(0);
    expect(r.text.indexOf('<script src="/app.js" defer></script>')).toBeGreaterThan(r.text.indexOf('/closed.js'));
    expect(r.text).not.toContain('/mobile.js'); // the phone layout is the same page now
    expect(r.text).not.toContain(t.d.token);
  });

  // R: FR-1601
  it('serves its scripts at the same addresses, answers /s/<id> and refuses a wrong or missing token as before', async () => {
    const t = await T();
    const h = { 'x-spec-token': t.d.token };
    for (const f of ['/app.js', '/closed.js', '/mobile.js', '/library.js', '/connections.js', '/modelkey.js']) {
      const r = await t.get(f);
      expect(r.status, f).toBe(200);
      expect(r.headers['content-type'], f).toMatch(/^text\/javascript/);
    }
    const id = (await t.get('/api/specs', h)).json().specs[0].id;
    const r = await t.get(`/s/${encodeURIComponent(id)}`, h);
    expect(r.status).toBe(200);
    expect(r.text).toContain(`<meta name="spec-id" content="${id}">`);
    expect((await t.get('/s/nope', h)).status).toBe(404);
    expect((await t.get('/api/view')).status).toBe(401);
    expect((await t.get('/?t=wrong')).status).toBe(401);
    expect((await t.get('/api/view', h)).json().header).toBeTruthy();
  });

  // R: FR-1601
  it('puts the same requests on the wire as the page it replaced: the view, then the event stream, and nothing else on load', async () => {
    const { chromium } = await import('playwright');
    const t = await T();
    const b = await chromium.launch(); open.push(() => b.close());
    const page = await (await b.newContext({ viewport: { width: 1440, height: 900 } })).newPage();
    const seen = [];
    page.on('request', (r) => { const u = new URL(r.url()); if (!/^\/fonts\//.test(u.pathname)) seen.push(`${r.method()} ${u.pathname}${u.search.replace(/t=[^&]+/, 't=*')}`); });
    await page.goto(t.d.url);
    await page.waitForSelector('header[data-role="status"]');
    await page.waitForFunction(() => /live/.test(document.querySelector('[data-role="live"]')?.textContent || ''));
    const api = seen.filter((x) => /\/api\//.test(x));
    expect(api.map((x) => x.replace(/\?s=.*/, ''))).toEqual(['GET /api/view', 'GET /api/events']);
    expect(seen.filter((x) => !/\/api\//.test(x))).toEqual(expect.arrayContaining(['GET /?t=*', 'GET /closed.js', 'GET /app.js']));
    expect(seen.some((x) => /mobile\.js/.test(x))).toBe(false);
  }, 60000);
});

describe('the security properties hold on the React spec page (spec 017 FR-1602)', () => {
  // R: FR-1602
  it('the page and its script have no model key field, no password input, no request for the model key and no credential form', async () => {
    const t = await T();
    for (const p of ['/?t=' + t.d.token, '/app.js']) {
      const r = await t.get(p);
      expect(r.text, p).not.toMatch(MODEL_KEY);
      expect(r.text, p).not.toMatch(/type="password"|type:"password"|type:'password'/);
      expect(r.text, p).not.toMatch(/linear[_ -]?(api[_ -]?)?key|github[_ -]?token|ghp_|lin_api_/i);
      expect(r.text, p).not.toContain(t.d.token);
    }
  });

  // R: FR-1602
  it('the local listener adds the key field to the Connections page only, the public listener never does, and neither adds it to the spec page', async () => {
    const a = await boot(); await new AccessList(a.dir).allow('ada');
    const { session } = await a.signIn('ada');
    expect((await a.local('/connections')).text).toContain('src="/modelkey.js"');
    expect((await a.pub('/connections', { session })).text).not.toMatch(/modelkey/);
    expect((await a.local('/', { headers: {} })).status).toBe(200);
    const id = (await a.pub('/api/specs', { session })).json().specs[0].id;
    const page = await a.pub(`/s/${encodeURIComponent(id)}`, { session });
    expect(page.status).toBe(200);
    expect(page.text).toContain('data-ui="react"');
    expect(page.text).toContain('<script src="/signout.js" defer></script>'); // the public page carries the Sign out bar, as before
    expect(page.text).not.toMatch(MODEL_KEY);
    expect((await a.pub('/app.js', { session })).text).not.toMatch(MODEL_KEY);
    expect((await a.pub('/modelkey.js', { session })).status).toBe(404);
  });

  // R: FR-1602
  it('the Connections page still has no form for Linear or GitHub credentials, only the terminal commands', async () => {
    const t = await T();
    const r = await t.get('/connections', { 'x-spec-token': t.d.token });
    expect(r.status).toBe(200);
    expect(r.text).not.toMatch(/<input|<textarea|type="password"/i);
  });
});

describe('the phone layout and reduced motion on the React spec page (spec 017 FR-1604, FR-1605)', () => {
  // R: FR-1604
  it('at 390x844 every button, link and field is at least 44px tall, nothing scrolls sideways, and the phone page is the same page (no second script)', async () => {
    const { chromium } = await import('playwright');
    const t = await T();
    const b = await chromium.launch(); open.push(() => b.close());
    const page = await (await b.newContext({ viewport: { width: 390, height: 844 }, hasTouch: true })).newPage();
    await page.goto(t.d.url);
    await page.waitForSelector('#mroot [data-testid="tab-bar"]');
    expect(await page.$$eval('script[src]', (ss) => ss.map((x) => x.getAttribute('src')))).toEqual(['/closed.js', '/app.js']);
    for (const id of ['ask', 'graph', 'spec', 'wrap']) {
      await page.click(`#mroot [data-testid="tab-${id}"]`);
      await page.waitForSelector(`#mroot main[data-testid="${id}-main"]`);
      const small = await page.$$eval('#mroot main button, #mroot main a, #mroot main input, #mroot main textarea, #mroot main select, #mroot nav.tabs a, #mroot .stick button', (els) => els.filter((e) => e.getBoundingClientRect().height < 43.5).map((e) => `${e.tagName} ${Math.round(e.getBoundingClientRect().height)}`));
      expect(small, id).toEqual([]);
      expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), id).toBe(true);
    }
  }, 60000);

  // R: FR-1605
  it('with "reduce motion" on, an answer that adds a box shows it at once: no canvas, no fade, no decoding text', async () => {
    const { chromium } = await import('playwright');
    const { FakeModel } = await import('../src/discover/model.mjs');
    const { writeFileSync } = await import('node:fs');
    const ARCH1 = { components: [{ id: 'intake', label: 'order intake' }, { id: 'queue', label: 'render queue', new: true }], edges: [['intake', 'queue']] };
    const ARCH2 = { components: [{ id: 'intake', label: 'order intake' }, { id: 'queue', label: 'render queue' }, { id: 'voice', label: 'voice (one take)', new: true }], edges: [['intake', 'queue'], ['queue', 'voice']] };
    const t = await T({ model: new FakeModel({ 'arch-draft': ARCH2 }) });
    writeFileSync(`${t.repo.dir}/arch.json`, JSON.stringify(ARCH1));
    const b = await chromium.launch(); open.push(() => b.close());
    const page = await (await b.newContext({ viewport: { width: 1600, height: 1100 }, reducedMotion: 'reduce' })).newPage();
    await page.goto(t.d.url);
    await page.waitForSelector('[data-card]');
    const watch = page.evaluate(() => new Promise((resolve) => {
      const t0 = performance.now(); const out = { canvas: false, partial: false, decode: false, voice: false };
      const tick = () => {
        const c = document.querySelector('canvas[data-converge]'); if (c && getComputedStyle(c).display !== 'none') out.canvas = true;
        const v = document.querySelector('[data-card="voice"]'); if (v) { out.voice = true; if (parseFloat(getComputedStyle(v).opacity) < 1) out.partial = true; }
        if (document.querySelector('[data-decode]')) out.decode = true;
        if (performance.now() - t0 < 2600) requestAnimationFrame(tick); else resolve(out);
      };
      requestAnimationFrame(tick);
    }));
    await page.click('button[data-option][data-recommended="true"]');
    await page.click('[data-action="answer"]');
    expect(await watch).toEqual({ canvas: false, partial: false, decode: false, voice: true });
  }, 60000);
});
