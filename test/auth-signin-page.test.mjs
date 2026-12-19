import { describe, it, expect, beforeAll, afterAll, afterEach } from 'vitest';
import { launchBrowser } from './helpers/browser.mjs';
import { AccessList } from '../src/auth/access.mjs';
import { Links } from '../src/auth/link.mjs';
import { PROXY_HOST } from './helpers/https-proxy.mjs';
import { startAuth } from './helpers/auth-fixture.mjs';
import { expectMinSize } from './helpers/min-size.mjs';

// Spec 013: the sign-in page, proven in a real browser reaching the dashboard over https through a real TLS front (a stand-in for
// `tailscale serve`), the way a person outside would. Read from the DOM and the cookie jar; no screenshot.
let browser;
const open = []; const ctxs = [];
beforeAll(async () => { browser = await launchBrowser({ args: [`--host-resolver-rules=MAP ${PROXY_HOST} 127.0.0.1`] }); }, 60000);
afterAll(async () => { await browser?.close(); });
afterEach(async () => { while (ctxs.length) await ctxs.pop().close(); while (open.length) await open.pop().close(); });
const boot = async (o = {}) => { const a = await startAuth({ tls: true, realClock: true, githubInterval: 1, ...o }); open.push(a); return a; };
const visit = async (a, path = '/', { viewport } = {}) => {
  const ctx = await browser.newContext({ ignoreHTTPSErrors: true, ...(viewport ? { viewport } : {}) }); ctxs.push(ctx);
  const page = await ctx.newPage();
  const external = []; page.on('request', (r) => { if (!r.url().startsWith(a.PUB) && !/^(data|blob):/.test(r.url())) external.push(r.url()); });
  await page.goto(`${a.PUB}${path}`);
  return { ctx, page, external };
};
const allow = (a, ...l) => Promise.all(l.map((x) => new AccessList(a.dir).allow(x)));
const sessionCookie = async (ctx) => (await ctx.cookies()).find((c) => c.name === '__Host-spec_session');

describe('what a person sees with no session (spec 013 FR-1250, FR-1273)', () => {
  // R: FR-1250
  it('the sign-in page with one button, over https, loading nothing from anywhere else, and a stray token in the address is dropped from it', async () => {
    const a = await boot(); await allow(a, 'ada');
    const { page, external } = await visit(a, `/?t=${a.d.token}`);
    expect(await page.title()).toBe('Sign in');
    expect(await page.textContent('#go')).toBe('Sign in with GitHub');
    expect(page.url()).toBe(`${a.PUB}/`);
    expect(page.url()).not.toContain(a.d.token);
    expect(external).toEqual([]);
    expect(await page.isHidden('#step')).toBe(true);
    expect(await page.isHidden('#setup')).toBe(true);
  });
  // R: FR-1273
  it('says nobody has been set up when the list is empty, and the button cannot be pressed', async () => {
    const a = await boot();
    const { page } = await visit(a);
    await page.waitForSelector('#setup:not([hidden])');
    expect(await page.textContent('#setup')).toMatch(/Nobody has been set up to sign in yet/);
    expect(await page.isDisabled('#go')).toBe(true);
  });
  // R: FR-1250
  it('is usable on a phone: no sideways scroll, a button at least 44px tall, and a visible focus ring', async () => {
    const a = await boot(); await allow(a, 'ada');
    const { page } = await visit(a, '/', { viewport: { width: 390, height: 844 } });
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth)).toBe(true);
    expectMinSize(await page.$eval('#go', (e) => e.getBoundingClientRect().height));
    await page.focus('#go');
    expect(await page.$eval('#go', (e) => getComputedStyle(e).outlineStyle)).not.toBe('none');
  });
});

describe('signing in, in a browser (spec 013 FR-1253, FR-1255, FR-1259, FR-1263)', () => {
  // R: FR-1253
  it('shows the code and the address, waits, and when the code has been typed at GitHub lands on the dashboard as that person', async () => {
    const a = await boot(); await allow(a, 'ada');
    const { ctx, page } = await visit(a);
    await page.click('#go-code');
    await page.waitForSelector('#step:not([hidden])');
    expect(await page.textContent('#code')).toBe('WDJB-MJHT');
    expect(await page.getAttribute('#where', 'href')).toBe(`${a.G.url}/login/device`);
    expect(await page.textContent('#msg')).toMatch(/Waiting for you to finish on github\.com/);
    expect(await sessionCookie(ctx)).toBeUndefined(); // nothing yet
    a.approve('ada');
    await page.waitForURL(`${a.PUB}/`, { timeout: 20000 });
    await page.waitForSelector('[data-signed-in]', { timeout: 20000 });
    expect(await page.title()).toBe('Speckter · Home'); // spec 019 FR-1800: a signed-in person lands on the tile home
    expect(await page.textContent('[data-signed-in] span')).toBe('Signed in as Ada Lovelace (ada)');
    expect(page.url()).not.toMatch(/[?#]/); // no session, token or code in the address
  });
  // R: FR-1259
  it('the cookie in the browser is __Host-spec_session, Secure, HttpOnly, SameSite=Lax, Path=/, with no Domain, and script cannot read it', async () => {
    const a = await boot(); await allow(a, 'ada');
    const { ctx, page } = await visit(a);
    await page.click('#go-code'); await page.waitForSelector('#step:not([hidden])'); a.approve('ada');
    await page.waitForSelector('[data-signed-in]', { timeout: 20000 });
    const c = await sessionCookie(ctx);
    expect(c).toMatchObject({ name: '__Host-spec_session', secure: true, httpOnly: true, sameSite: 'Lax', path: '/', domain: PROXY_HOST });
    expect(c.value).toMatch(/^[A-Za-z0-9_-]{43}$/);
    expect(await page.evaluate(() => document.cookie)).toBe('');
    expect((await ctx.cookies()).filter((x) => /token/i.test(x.name))).toEqual([]);
  });
  // R: FR-1263
  it('Sign out ends the session and returns to the sign-in page; the old cookie is refused', async () => {
    const a = await boot(); await allow(a, 'ada');
    const { ctx, page } = await visit(a);
    await page.click('#go-code'); await page.waitForSelector('#step:not([hidden])'); a.approve('ada');
    await page.waitForSelector('[data-signed-in] button', { timeout: 20000 });
    const old = (await sessionCookie(ctx)).value;
    await page.click('[data-signed-in] button');
    await page.waitForSelector('#go', { timeout: 20000 });
    expect(await page.title()).toBe('Sign in');
    expect(await sessionCookie(ctx)).toBeUndefined();
    expect((await a.pub('/api/view', { session: old })).status).toBe(401);
  });
  // R: FR-1255
  it('a local page has no sign-out bar and no new script: it is served as it always was', async () => {
    const a = await boot();
    for (const p of ['/', '/library', '/connections']) expect((await a.local(p)).text, p).not.toContain('signout.js');
    expect((await a.local('/signout.js')).status).toBe(404);
  });
});

describe('what the page says when it does not work out (spec 013 FR-1256, FR-1258, FR-1274)', () => {
  // R: FR-1256
  it('says in one neutral sentence that the person is not on the list, and lets them start again', async () => {
    const a = await boot({ config: { human_name: 'Erin' } }); await allow(a, 'ada');
    const { ctx, page } = await visit(a);
    await page.click('#go-code'); await page.waitForSelector('#step:not([hidden])'); a.approve('mallory');
    await page.waitForFunction(() => /not on the list/.test(document.getElementById('msg').textContent), null, { timeout: 20000 });
    expect(await page.textContent('#msg')).toBe('You are not on the list of people who may sign in here. Ask Erin to add you.');
    expect(await page.isEnabled('#go-code')).toBe(true);
    expect(await page.isHidden('#step')).toBe(true);
    expect(await sessionCookie(ctx)).toBeUndefined();
  });
  // R: FR-1258
  it('says GitHub could not be reached, never "not allowed", and works again for a second try', async () => {
    const net = { down: true };
    const a = await boot({ authExtra: { fetch: (...x) => (net.down ? Promise.reject(new TypeError('fetch failed')) : globalThis.fetch(...x)) } });
    await allow(a, 'ada');
    const { page } = await visit(a);
    await page.click('#go-code');
    await page.waitForFunction(() => /could not be reached/.test(document.getElementById('msg').textContent));
    expect(await page.textContent('#msg')).not.toMatch(/not allowed|not on the list/i);
    expect(await page.isEnabled('#go-code')).toBe(true);
    net.down = false;
    await page.click('#go-code');
    await page.waitForSelector('#step:not([hidden])');
    expect(await page.textContent('#code')).toBe('WDJB-MJHT');
  });
  // R: FR-1274
  it('says to wait when too many codes were asked for, and does not fail silently', async () => {
    const a = await boot(); await allow(a, 'ada');
    for (let i = 0; i < 5; i++) await a.start();
    const { page } = await visit(a);
    await page.click('#go-code');
    await page.waitForFunction(() => /Wait \d+ seconds? and try again/.test(document.getElementById('msg').textContent));
    expect(await page.isEnabled('#go-code')).toBe(true);
  });
});

describe('the link page (spec 013 FR-1268)', () => {
  // R: FR-1268
  it('shows who the link signs in as and does nothing until the button is pressed; then it signs in, and a second visit says it was used', async () => {
    const a = await boot();
    const { code } = await new Links(a.dir).create('Visitor Vi');
    const { ctx, page } = await visit(a, `/signin/link/${code}`);
    await page.waitForSelector('#link:not([hidden])');
    expect(await page.textContent('#linkwho')).toBe('This link signs you in as Visitor Vi.');
    expect(await page.isHidden('#go')).toBe(true);
    expect(await sessionCookie(ctx)).toBeUndefined(); // looking is not signing in
    await page.click('#linkgo');
    await page.waitForSelector('[data-signed-in]', { timeout: 20000 });
    expect(await page.textContent('[data-signed-in] span')).toBe('Signed in as Visitor Vi (by link)');
    expect(page.url()).toBe(`${a.PUB}/`);
    const second = await visit(a, `/signin/link/${code}`);
    await second.page.waitForFunction(() => /expired or was already used/.test(document.getElementById('msg').textContent));
    expect(await second.page.isHidden('#link')).toBe(true);
  });
});
