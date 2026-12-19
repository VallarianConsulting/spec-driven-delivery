// look-check harness (spec 017 phase 2, T-1613): screenshots + element probes of the five ported pages at 1440 and 390, to be
// compared against docs/dashboard/reference/shots/ per page per width. Runs on basement-backend-server through the queue;
// screenshots land in $LOOK_OUT (default /tmp/lookcheck) and are rsynced back for the visual pass. Nothing here is a test —
// the probes are the same computed-style family the look tests use, widened to every page at both widths.
import { launchBrowser } from './helpers/browser.mjs';
import { mkdirSync } from 'node:fs';
import { startDashboard } from '../src/dashboard/server.mjs';
import { startAuth } from './helpers/auth-fixture.mjs';
import { tmpRoot, makeSpec, withTrackerIds } from './helpers/close-fixture.mjs';
import { PROXY_HOST } from './helpers/https-proxy.mjs';

const OUT = process.env.LOOK_OUT || '/tmp/lookcheck';
mkdirSync(OUT, { recursive: true });
const browser = await launchBrowser({ args: [`--host-resolver-rules=MAP ${PROXY_HOST} 127.0.0.1`] });
const log = (o) => console.log(JSON.stringify(o));

const probe = (page, name) => page.evaluate(() => {
  const cs = (sel, props) => { const el = document.querySelector(sel); if (!el) return null; const s = getComputedStyle(el); const o = {}; for (const p of props) o[p] = s[p]; return o; };
  return {
    body: cs('body', ['backgroundColor', 'backgroundImage']),
    card: cs('#lib .card, #list .card, [data-model-key], #croot section.card, .authcard', ['backgroundColor', 'borderColor', 'borderRadius', 'padding']),
    h1: (document.querySelector('#lib h1, #conn h1, #croot h1, [data-testid="page-signed-out"] h1') || { textContent: null }).textContent,
    // every control's height, not just the first: the 390 rule is that NO control is under 44px
    btn: (() => {
      const els = [...document.querySelectorAll('.btn, button, a.btn, [role="button"], [data-testid$="-btn"], [data-testid="go"], [data-testid="signed-out-signin"]')];
      const hs = els.map((b) => { const s = getComputedStyle(b); return { h: parseFloat(s.minHeight) || b.getBoundingClientRect().height, id: b.getAttribute('data-testid') || b.id || b.className.slice(0, 24) }; }).filter((x) => x.h > 0);
      return { count: els.length, min: hs.length ? Math.min(...hs.map((x) => x.h)) : null, smallest: hs.sort((p, q) => p.h - q.h).slice(0, 3) };
    })(),
    tabbar: !!document.querySelector('[data-testid="tabbar"]'),
    overflow: document.documentElement.scrollWidth - window.innerWidth,
  };
}).then((v) => log({ page: name, ...v }));

const shot = (page, name) => page.screenshot({ path: `${OUT}/${name}.png` });

const root = tmpRoot('look-');
const live1 = makeSpec(root, { idea: 'Shapes for the spec tool', approved: false, ageMin: 120 });
makeSpec(root, { idea: 'Automated demo builder', approved: false, mode: 'agent', tasks: 3, ageMin: 1500 });
makeSpec(root, { idea: 'Ready to close spec', tasks: 3, ageMin: 10 });
const closedSpec = makeSpec(root, { idea: 'Review reasons in the invoice report', tasks: 3, closed: { at: '2026-12-10T10:00:00.000Z' } });
withTrackerIds(closedSpec.dir, 3);
makeSpec(root, { idea: 'Old archived idea', tasks: 3, closed: { at: '2026-11-01T10:00:00.000Z' }, archived: {} });
const d = await startDashboard({ root, specDir: live1.dir, as: 'Eric', config: {}, env: {}, model: null });
const base = `http://127.0.0.1:${d.port}`;
// the signed-out state is a state of the sign-in app, and the sign-in app lives at the public door — the local listener never
// serves it — so that shot comes from the auth fixture's public address, the same way the signed-out test reaches it.
const a = await startAuth({ tls: true, realClock: true, githubInterval: 1 });

for (const width of [1440, 390]) {
  const height = width === 390 ? 844 : 900;
  const ctx = await browser.newContext({ viewport: { width, height }, ignoreHTTPSErrors: true });
  const page = await ctx.newPage();
  // the All specs page (live view)
  await page.goto(`${base}/?t=${d.token}`); // the cookie swap
  await page.goto(`${base}/library`);
  await page.waitForSelector('#lib [data-spec-row]');
  await page.waitForTimeout(400);
  await shot(page, `library-${width}`); await probe(page, `library-${width}`);
  // the Connections page, model-key card included
  await page.goto(`${base}/connections`);
  await page.waitForSelector('[data-testid="conn-list"] [data-testid^="conn-"]');
  await page.waitForTimeout(900);
  await shot(page, `connections-${width}`); await probe(page, `connections-${width}`);
  // the close-out screen, through the same path a person takes
  await page.goto(`${base}/library`);
  await page.click('[data-filter="closed"]');
  await page.click('#lib [data-spec-row]:has([data-role="title"]:text-is("Review reasons in the invoice report"))');
  await page.waitForSelector('#croot [data-testid="closed-badge"]');
  await page.waitForTimeout(400);
  await shot(page, `closed-${width}`); await probe(page, `closed-${width}`);
  // the signed-out state, at the public door where the sign-in app lives
  const ctx2 = await browser.newContext({ viewport: { width, height }, ignoreHTTPSErrors: true });
  const page2 = await ctx2.newPage();
  await page2.goto(`${a.PUB}/?signedout=1`);
  await page2.waitForSelector('[data-testid="page-signed-out"]');
  await page2.waitForTimeout(400);
  await shot(page2, `signedout-${width}`); await probe(page2, `signedout-${width}`);
  await ctx.close(); await ctx2.close();
}
await browser.close();
await d.close();
await a.close();
log({ done: true, out: OUT });