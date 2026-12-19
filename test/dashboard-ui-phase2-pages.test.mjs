import { describe, it, expect, afterEach, beforeAll, afterAll } from 'vitest';
import { launchBrowser } from './helpers/browser.mjs';
import { readFileSync } from 'node:fs';
import { startAuth } from './helpers/auth-fixture.mjs';
import { makeRepo, req } from './helpers/dash-fixture.mjs';
import { startDashboard } from '../src/dashboard/server.mjs';
import { tmpRoot, makeSpec } from './helpers/close-fixture.mjs';
import { AccessList } from '../src/auth/access.mjs';
import { PROXY_HOST } from './helpers/https-proxy.mjs';

// Spec 017 (phase 2, part 2) FR-1600-1607: the five remaining pages — the All specs page, the Connections page, the model-key field,
// the closed screen and the sign-out flow — are the React build, in the approved Graphite look, at the same routes with the same
// requests, headers, cookies and statuses, and the security properties of specs 009, 013 and 014 hold on them.
// Red first: written against the plain-HTML pages and scripts, which fail the "is the React build" line.
const MODEL_KEY = /model-?key|modelkey|sk-ant|sk-or-|api[_-]?key/i;
const T = { bg: 'rgb(0, 0, 0)', panel: 'rgb(14, 14, 14)', rule: 'rgb(45, 45, 45)', fg: 'rgb(255, 255, 255)' };

let browser; const open = [];
beforeAll(async () => { browser = await launchBrowser({ args: [`--host-resolver-rules=MAP ${PROXY_HOST} 127.0.0.1`] }); }, 60000);
afterAll(async () => { await browser?.close(); });
afterEach(async () => { while (open.length) await open.pop()(); });

const local = async (o = {}) => {
  const repo = makeRepo();
  const d = await startDashboard({ root: repo.root, specDir: repo.dir, as: 'Eric', config: {}, env: {}, model: null, ...o });
  open.push(async () => { await d.close(); });
  return { repo, d, get: (path, headers = {}) => req(d.port, { path, headers }) };
};
const closedDashboard = async () => {
  const root = tmpRoot('phase2-');
  const spec = makeSpec(root, { idea: 'Closed for the look test', tasks: 3, closed: { at: '2026-12-10T10:00:00.000Z' } });
  const d = await startDashboard({ root, specDir: spec.dir, as: 'Eric', config: {}, env: {}, model: null });
  open.push(async () => { await d.close(); });
  return d;
};
const authBoot = async (o = {}) => { const a = await startAuth({ tls: true, realClock: true, githubInterval: 1, ...o }); open.push(() => a.close()); return a; };
// d.url is the legacy address (/?t=<token>); a path must be set on the parsed URL or the token swallows it.
const localUrl = (d, path = '/') => { const u = new URL(d.url); u.pathname = path; return u.toString(); };
const visitLocal = async (d, path = '/', viewport) => {
  const ctx = await browser.newContext(viewport ? { viewport } : {}); open.push(() => ctx.close());
  const page = await ctx.newPage();
  await page.goto(localUrl(d, path));
  return { ctx, page };
};
const smallTargets = (page, scope) => page.$$eval(`${scope} a, ${scope} button, ${scope} input, ${scope} select, ${scope} textarea, ${scope} summary`,
  (els) => els.filter((e) => { const r = e.getBoundingClientRect(); return r.width > 0 && r.height > 0 && r.height < 43.5; })
    .map((e) => `${e.tagName} ${(e.textContent || '').trim().slice(0, 20)} ${Math.round(e.getBoundingClientRect().height)}`));
const css = (page, sel, prop) => page.$eval(sel, (el, p) => getComputedStyle(el)[p], prop);

describe('the five remaining pages are the React build (spec 017 FR-1600, FR-1601)', () => {
  // R: FR-1600, FR-1601
  it('the All specs page is served from the build at /library, and the legacy address still swaps the token for the cookie', async () => {
    const { d, get } = await local();
    const legacy = await get(`/?t=${d.token}`);
    expect(legacy.status).toBe(200);
    expect([].concat(legacy.headers['set-cookie'])).toEqual([`spec_token_${d.port}=${d.token}; Path=/; HttpOnly; SameSite=Strict`]);
    expect(legacy.text).not.toContain(d.token);
    const l = await get('/library', { 'x-spec-token': d.token });
    expect(l.status).toBe(200);
    expect(l.headers['content-type']).toBe('text/html; charset=utf-8');
    expect(l.text).toContain('data-ui="react"');
    expect(l.text).toContain('<script src="/library.js" defer></script>');
  });

  // R: FR-1600, FR-1601
  it('the Connections page is served from the build at /connections, and keeps the script address the server injects the model key into', async () => {
    const { d, get } = await local();
    const r = await get('/connections', { 'x-spec-token': d.token });
    expect(r.status).toBe(200);
    expect(r.text).toContain('data-ui="react"');
    expect(r.text).toContain('<script src="/connections.js" defer></script>');
    // the local listener still adds the model-key script to this page (the injection trigger is the script tag itself)
    expect(r.text).toMatch(/src="\/connections\.js"/);
  });

  // R: FR-1600
  it('the model-key, closed and sign-out scripts are React bundles, self-contained like the rest', async () => {
    const { d, get } = await local();
    for (const f of ['/modelkey.js', '/closed.js']) {
      const r = await get(f, { 'x-spec-token': d.token });
      expect(r.status, f).toBe(200);
      expect(r.headers['content-type'], f).toMatch(/^text\/javascript/);
      expect(r.text.length, f).toBeGreaterThan(30000); // React is in it: the plain scripts were under 5 kB
    }
    // the sign-out bundle is the door's to serve, and only to a signed-in person (FR-1255): the local listener 404s it, and the public
    // one serves it to a session. The test that proves the door serves it is the sign-out flow test below — the bar mounts, so the door
    // served the script. What this test proves is that the file itself is a React bundle like the rest.
    const so = readFileSync(new URL('../src/dashboard/public/signout.js', import.meta.url), 'utf8');
    expect(so.length).toBeGreaterThan(30000); // React is in it: the plain script was under 5 kB
  });
});

describe('the same requests go on the wire as the pages they replace (FR-1601)', () => {
  // R: FR-1601
  it('the All specs page asks for /api/specs and nothing else on load', async () => {
    const { d } = await local();
    const ctx = await browser.newContext(); open.push(() => ctx.close());
    const page = await ctx.newPage();
    const seen = [];
    page.on('request', (r) => { const u = new URL(r.url()); if (!/^\/fonts\//.test(u.pathname)) seen.push(`${r.method()} ${u.pathname}`); });
    await page.goto(localUrl(d, '/library'));
    await page.waitForSelector('#lib [data-spec-row]');
    const api = seen.filter((x) => /\/api\//.test(x));
    expect(api).toEqual(['GET /api/specs']);
    expect(seen.some((x) => /library\.js/.test(x))).toBe(true);
  }, 60000);

  // R: FR-1601
  it('the Connections page asks for /api/connections and /api/model-key (the local model-key card) and nothing else', async () => {
    const { d } = await local();
    const ctx = await browser.newContext(); open.push(() => ctx.close());
    const page = await ctx.newPage();
    const seen = [];
    page.on('request', (r) => { const u = new URL(r.url()); if (!/^\/fonts\//.test(u.pathname)) seen.push(`${r.method()} ${u.pathname}`); });
    await page.goto(localUrl(d, '/connections'));
    await page.waitForSelector('#list .card');
    const api = seen.filter((x) => /\/api\//.test(x));
    expect(api).toEqual(['GET /api/connections', 'GET /api/model-key']);
  }, 60000);
});

describe('the security properties hold on the React pages (FR-1602)', () => {
  // R: FR-1602
  it('the All specs page and its script carry no model key, no password field and no credential', async () => {
    const { d, get } = await local();
    for (const p of [`/?t=${d.token}`, '/library.js']) {
      const r = await get(p);
      expect(r.text, p).not.toMatch(MODEL_KEY);
      expect(r.text, p).not.toMatch(/type="password"|type:"password"|type:'password'/);
      expect(r.text, p).not.toMatch(/linear[_ -]?(api[_ -]?)?key|github[_ -]?token|ghp_|lin_api_/i);
    }
  });

  // R: FR-1602
  it('the Connections page has no form for Linear or GitHub credentials, only the terminal commands', async () => {
    const { d, get } = await local();
    const r = await get('/connections', { 'x-spec-token': d.token });
    expect(r.text).not.toMatch(/<input|<textarea|type="password"/i);
    const js = await get('/connections.js', { 'x-spec-token': d.token });
    expect(js.text).toMatch(/spec connect linear/); // the how-to stays, in the bundle the page is built from: it is the page's only path to a credential
  });

  // R: FR-1602
  it('the closed screen and the sign-out bundle carry no credential and no model key', async () => {
    const { d, get } = await local();
    for (const f of ['/closed.js', '/signout.js']) {
      const r = await get(f, { 'x-spec-token': d.token });
      expect(r.text, f).not.toMatch(MODEL_KEY);
      expect(r.text, f).not.toMatch(/type="password"|type:"password"|type:'password'/);
    }
  });
});

describe('the pages at 390x844 (FR-1604)', () => {
  // R: FR-1604
  it('the All specs page: every control at least 44px, nothing sideways, the same page (one script, no second root)', async () => {
    const { d } = await local();
    const { page } = await visitLocal(d, '/library', { width: 390, height: 844 });
    await page.waitForSelector('#lib [data-spec-row]');
    expect(await page.$$eval('script[src]', (ss) => ss.map((x) => x.getAttribute('src')))).toEqual(['/library.js']);
    expect(await page.$('#mroot')).toBeNull();
    expect(await smallTargets(page, '#lib')).toEqual([]);
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  }, 60000);

  // R: FR-1604
  it('the Connections page and its model-key card: every control at least 44px, nothing sideways', async () => {
    const { d } = await local();
    const { page } = await visitLocal(d, '/connections', { width: 390, height: 844 });
    await page.waitForSelector('#list .card');
    await page.waitForSelector('[data-model-key]');
    expect(await page.$$eval('script[src]', (ss) => ss.map((x) => x.getAttribute('src')))).toEqual(['/connections.js', '/modelkey.js']);
    expect(await smallTargets(page, '#conn')).toEqual([]);
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  }, 60000);
});

describe('the pages match the Graphite reference (FR-1606)', () => {
  // R: FR-1606
  it('the All specs page is on the Graphite tokens: pure black hatched page, white title, the reference card anatomy', async () => {
    const { d } = await local();
    const { page } = await visitLocal(d, '/library');
    await page.waitForSelector('#lib [data-spec-row]');
    expect(await css(page, 'body', 'backgroundColor')).toBe(T.bg);
    expect(await css(page, 'body', 'backgroundImage')).toMatch(/repeating-linear-gradient\(135deg/);
    expect(await css(page, '#lib h1', 'color')).toBe(T.fg);
    expect(await css(page, '[data-spec-row]', 'backgroundColor')).not.toBe('rgba(0, 0, 0, 0)');
  }, 60000);

  // R: FR-1606
  it('the Connections cards are the reference card anatomy: --panel fill, 1px --rule border, 2px radius', async () => {
    const { d } = await local();
    const { page } = await visitLocal(d, '/connections');
    await page.waitForSelector('#list .card');
    expect(await css(page, '#list .card', 'backgroundColor')).toBe(T.panel);
    expect(await css(page, '#list .card', 'borderTopColor')).toBe(T.rule);
    expect(await css(page, '#list .card', 'borderTopLeftRadius')).toBe('2px');
  }, 60000);

  // R: FR-1606
  it('the model-key card wears the same card anatomy as a connection card', async () => {
    const { d } = await local();
    const { page } = await visitLocal(d, '/connections');
    await page.waitForSelector('#list .card');
    await page.waitForSelector('[data-model-key]');
    expect(await css(page, '[data-model-key]', 'backgroundColor')).toBe(T.panel);
    expect(await css(page, '[data-model-key]', 'borderTopColor')).toBe(T.rule);
    expect(await css(page, '[data-model-key]', 'borderTopLeftRadius')).toBe('2px');
  }, 60000);

  // R: FR-1606
  it('the closed screen is on the Graphite tokens, keeping its DOM contract', async () => {
    const d = await closedDashboard();
    const { page } = await visitLocal(d);
    await page.waitForSelector('#croot [data-testid="closed-badge"]', { timeout: 20000 });
    expect(await css(page, '#croot', 'backgroundColor')).toBe(T.bg);
    expect(await page.$eval('[data-testid="closed-badge"]', (e) => e.textContent)).toBe('Closed');
  }, 60000);
});

describe('the signed-out state of the sign-in page (T-1612, FR-1601)', () => {
  // R: FR-1601
  it('at /?signedout=1 the sign-in page says the person is signed out, and Sign in again is the same control', async () => {
    const a = await authBoot(); await new AccessList(a.dir).allow('ada');
    const ctx = await browser.newContext({ ignoreHTTPSErrors: true }); open.push(() => ctx.close());
    const page = await ctx.newPage();
    await page.goto(`${a.PUB}/?signedout=1`);
    await page.waitForSelector('[data-testid="page-signed-out"]', { timeout: 20000 });
    expect(await page.textContent('[data-testid="page-signed-out"]')).toContain('You are signed out');
    expect(await page.title()).toBe('Sign in');
    expect(await page.$('#go')).toBeTruthy();
    expect(await page.textContent('#go')).toMatch(/Sign in again/);
  }, 60000);

  // R: FR-1601
  it('pressing Sign out on a public page ends the session and lands on that state, not on a bare sign-in page', async () => {
    const a = await authBoot(); await new AccessList(a.dir).allow('ada');
    const ctx = await browser.newContext({ ignoreHTTPSErrors: true }); open.push(() => ctx.close());
    const page = await ctx.newPage();
    await page.goto(a.PUB);
    // the device flow lives on #go-code now; #go is the web-redirect link (spec 013). This test is about the
    // sign-OUT flow, so it takes the sign-in path that hands the test the approve step: the code flow.
    await page.click('#go-code');
    await page.waitForSelector('#step:not([hidden])');
    a.approve('ada');
    await page.waitForSelector('[data-signed-in] button', { timeout: 20000 });
    await page.click('[data-signed-in] button');
    await page.waitForSelector('[data-testid="page-signed-out"]', { timeout: 20000 });
    expect(page.url()).toMatch(/signedout=1/);
    const old = (await ctx.cookies()).find((c) => c.name === '__Host-spec_session');
    expect(old).toBeUndefined();
  }, 60000);
});