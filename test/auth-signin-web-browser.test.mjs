import { describe, it, expect, beforeAll, afterAll, afterEach } from 'vitest';
import { launchBrowser } from './helpers/browser.mjs';
import { AccessList } from '../src/auth/access.mjs';
import { PROXY_HOST } from './helpers/https-proxy.mjs';
import { startAuth } from './helpers/auth-fixture.mjs';
import { expectMinSize } from './helpers/min-size.mjs';

// Spec 013 FR-1279..FR-1285: the web sign-in on a phone-sized screen, in a real browser over https, against a stand-in GitHub on another site
// (so the return from "GitHub" is a real cross-site navigation, as it is from github.com). Read from the DOM and the cookie jar.
const SECRET = ['planted', 'browser', 'secret', '31415926'].join('-');
let browser;
const open = []; const ctxs = [];
beforeAll(async () => { browser = await launchBrowser({ args: [`--host-resolver-rules=MAP ${PROXY_HOST} 127.0.0.1`] }); }, 60000);
afterAll(async () => { await browser?.close(); });
afterEach(async () => { while (ctxs.length) await ctxs.pop().close(); while (open.length) await open.pop().close(); });
const boot = async (o = {}) => {
  const a = await startAuth({ tls: true, realClock: true, env: { SPEC_GITHUB_CLIENT_SECRET: SECRET }, config: { connectors: { github: { client_id: 'Iv23liTESTCLIENTID00000' } } }, ...o });
  a.G.web.secret = SECRET; open.push(a); await new AccessList(a.dir).allow('ada'); a.G.web.user = 'ada'; return a;
};
const phone = async (a) => { const ctx = await browser.newContext({ ignoreHTTPSErrors: true, viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true }); ctxs.push(ctx); return { ctx, page: await ctx.newPage() }; };
const session = async (ctx) => (await ctx.cookies()).find((c) => c.name === '__Host-spec_session');

describe('the web sign-in on a phone (spec 013 FR-1279, FR-1281, FR-1285)', () => {
  // R: FR-1285
  it('at 390x844 the button is a link at least 44px tall, one tap goes to GitHub and back, and the person is on /home signed in; a reload stays signed in', async () => {
    const a = await boot();
    const { ctx, page } = await phone(a);
    await page.goto(`${a.PUB}/`);
    expect(await page.title()).toBe('Sign in');
    expect(await page.$eval('#go', (e) => e.tagName)).toBe('A');
    expect(await page.getAttribute('#go', 'href')).toBe('/auth/github');
    expectMinSize(await page.$eval('#go', (e) => e.getBoundingClientRect().height));
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth)).toBe(true);
    await Promise.all([page.waitForURL(`${a.PUB}/home`), page.tap('#go')]);
    expect(await page.title()).toBe('Speckter · Home');
    expect(a.G.web.authorizeCalls).toHaveLength(1); // one trip to GitHub
    const c = await session(ctx);
    expect(c).toMatchObject({ secure: true, httpOnly: true, sameSite: 'Lax', path: '/' });
    await page.reload();
    expect(page.url()).toBe(`${a.PUB}/home`);
    expect(await page.title()).toBe('Speckter · Home');
    await page.goto(`${a.PUB}/`);
    expect(await page.title()).not.toBe('Sign in');
    expect(a.G.web.authorizeCalls).toHaveLength(1); // no second sign-in was asked for
  });
  // R: FR-1280
  it('with script off, the same link still signs in', async () => {
    const a = await boot();
    const ctx = await browser.newContext({ ignoreHTTPSErrors: true, javaScriptEnabled: false, viewport: { width: 390, height: 844 } }); ctxs.push(ctx);
    const page = await ctx.newPage();
    await page.goto(`${a.PUB}/`);
    await Promise.all([page.waitForURL(`${a.PUB}/home`), page.click('#go', { force: true })]); // force: with script off the card's entrance never settles, so the stability check would wait for ever
    expect((await session(ctx))?.sameSite).toBe('Lax');
  });
  // R: FR-1280
  it('a refusal at github.com lands back on the sign-in page with a plain sentence and no raw error in the address', async () => {
    const a = await boot(); a.G.web.deny = true;
    const { ctx, page } = await phone(a);
    await page.goto(`${a.PUB}/`);
    await Promise.all([page.waitForURL(/\/$/), page.tap('#go')]);
    await page.waitForSelector('[data-testid="signin-msg"]:not(:empty)');
    expect(await page.textContent('[data-testid="signin-msg"]')).toBe('The sign-in was refused on github.com.');
    expect(page.url()).toBe(`${a.PUB}/`);
    expect(await session(ctx)).toBeUndefined();
  });
  // R: FR-1281
  it('the session cookie survives a link followed from another site (what Strict would drop), and a Strict one does not: why it is Lax', async () => {
    const a = await boot();
    const b = await a.pub('/auth/github', { headers: { 'x-forwarded-for': '10.9.0.7' } });
    const bind = [].concat(b.headers['set-cookie']).find((x) => x.startsWith('__Host-spec_oauth=')).split(';')[0];
    const back = new URL((await fetch(b.headers.location, { redirect: 'manual' })).headers.get('location'));
    const made = { session: a.sessionValue(await a.pub(back.pathname + back.search, { headers: { cookie: bind, 'x-forwarded-for': '10.9.0.7' } })) };
    for (const [sameSite, signedIn] of [['Lax', true], ['Strict', false]]) {
      const { ctx, page } = await phone(a);
      await ctx.addCookies([{ name: '__Host-spec_session', value: made.session, url: a.PUB, secure: true, httpOnly: true, sameSite }]);
      await page.route('http://elsewhere.test/**', (r) => r.fulfill({ contentType: 'text/html', body: `<a id="l" href="${a.PUB}/home">open</a>` }));
      await page.goto('http://elsewhere.test/');
      await Promise.all([page.waitForURL(`${a.PUB}/**`), page.click('#l')]);
      expect(await page.title() !== 'Sign in', sameSite).toBe(signedIn);
    }
  });
});
