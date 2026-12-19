import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { writeFileSync } from 'node:fs';
import { launchBrowser } from './helpers/browser.mjs';
import { startDashboard } from '../src/dashboard/server.mjs';
import { FakeModel } from '../src/discover/model.mjs';
import { saveState, loadState } from '../src/discover/store.mjs';
import { applyAnswer } from '../src/discover/v2.mjs';
import { makeRepo } from './helpers/dash-fixture.mjs';

// Spec 006 stage 3: the page, proven by reading the DOM and computed styles
// (never a screenshot). Red first.
// Graphite (spec 017 phase 1, docs/dashboard/reference/tokens.css): pure black, neutral grays, white; green is state only.
const T = { bg: 'rgb(0, 0, 0)', panel: 'rgb(14, 14, 14)', rule: 'rgb(45, 45, 45)', rule3: 'rgb(78, 78, 78)', fg: 'rgb(255, 255, 255)', fg2: 'rgb(230, 230, 230)', fg3: 'rgb(214, 214, 214)', dim2: 'rgb(146, 146, 146)', grn: 'rgb(52, 211, 153)', grnSoft: 'rgb(167, 243, 208)', grnA18: 'rgba(52, 211, 153, 0.18)', a05: 'rgba(255, 255, 255, 0.05)' };
const ARCH1 = { components: [{ id: 'intake', label: 'order intake' }, { id: 'queue', label: 'render queue', new: true }], edges: [['intake', 'queue']] };
const ARCH2 = { components: [{ id: 'intake', label: 'order intake' }, { id: 'queue', label: 'render queue' }, { id: 'voice', label: 'voice (one take)', new: true }], edges: [['intake', 'queue'], ['queue', 'voice']] };

let browser; let d; let repo; let page; let external = [];
beforeAll(async () => {
  repo = makeRepo();
  let st = loadState(repo.dir);
  st = applyAnswer(st, 'fullScope', 'C', { by: 'human' });
  saveState(repo.dir, st);
  // arch.json is seeded with ARCH1 below, so every redraw to ARCH2 adds exactly one new component (voice).
  const model = new FakeModel({ 'arch-draft': ARCH2 });
  d = await startDashboard({ root: repo.root, specDir: repo.dir, as: 'Eric', config: {}, env: {}, model });
  // seed an arch so the first view has a diagram
  const { writeFileSync } = await import('node:fs');
  writeFileSync(`${repo.dir}/arch.json`, JSON.stringify(ARCH1));
  browser = await launchBrowser();
  const ctx = await browser.newContext({ viewport: { width: 1600, height: 1100 } });
  page = await ctx.newPage();
  page.on('request', (r) => { if (!/^(http:\/\/127\.0\.0\.1|data:|blob:)/.test(r.url())) external.push(r.url()); });
  await page.goto(d.url);
  await page.waitForSelector('[data-card]');
}, 60000);
afterAll(async () => { await browser?.close(); await d?.close(); });

const css = (sel, prop) => page.$eval(sel, (el, p) => getComputedStyle(el)[p], prop);

describe('tokens and fonts', () => {
  // R: FR-672
  it('uses the Graphite tokens on the page, the top bar, the cards and the text (hatch on pure black, 2px cards with four corner brackets)', async () => {
    expect(await css('body', 'backgroundColor')).toBe(T.bg);
    expect(await css('body', 'backgroundImage')).toMatch(/repeating-linear-gradient\(135deg/);
    expect(await css('header.top', 'position')).toBe('sticky');
    expect(await css('header.top', 'height')).toBe('64px');
    expect(await css('header.top', 'borderBottomColor')).toBe('rgba(0, 0, 0, 0)');
    expect(await css('[data-testid="card-answer"]', 'backgroundColor')).toBe(T.panel);
    expect(await css('[data-testid="card-answer"]', 'borderTopColor')).toBe(T.rule);
    expect(await css('[data-testid="card-answer"]', 'borderTopLeftRadius')).toBe('2px');
    expect(await page.$$eval('[data-testid="card-answer"] > .ibc', (b) => b.length)).toBe(4);
    expect(await css('[data-card]', 'backgroundColor')).toBe(T.panel);
    expect(await css('[data-card]', 'borderTopColor')).toBe(T.rule3);
    expect(await css('h1', 'color')).toBe(T.fg);
    expect(await css('[data-testid="card-spec"] .doc p', 'color')).toBe(T.fg3);
    expect(await css('[data-testid="card-spec"] .eyebrow', 'color')).toBe(T.dim2);
  });

  // R: FR-672
  it('uses JetBrains Mono for labels and code, Inter for body, and no serif fallback', async () => {
    expect(await css('header.top', 'fontFamily')).toMatch(/Inter/);
    expect(await css('.eyebrow', 'fontFamily')).toMatch(/JetBrains Mono/);
    expect(await css('[data-card]', 'fontFamily')).toMatch(/JetBrains Mono/);
    expect(await css('h1', 'fontFamily')).toMatch(/Inter/);
    expect(await css('[data-testid="card-spec"] .doc p', 'fontFamily')).toMatch(/Inter/);
    expect(await css('body', 'fontFamily')).not.toMatch(/Times/);
    const loaded = await page.evaluate(async () => { await document.fonts.ready; return [...document.fonts].filter((f) => f.status === 'loaded').map((f) => f.family.replace(/"/g, '')); });
    expect(loaded).toEqual(expect.arrayContaining(['Inter', 'JetBrains Mono']));
  });

  // R: FR-672
  it('marks the chosen option, the new box and the waiting state with Graphite state: a white choice border, a green new box, a Needs you chip', async () => {
    expect(await css('button[data-option][data-recommended="true"]', 'borderTopColor')).toBe(T.fg);
    expect(await css('button[data-option][data-recommended="true"]', 'backgroundColor')).toBe(T.a05);
    expect(await page.$eval('button[data-option][data-recommended="true"]', (e) => e.getAttribute('aria-checked'))).toBe('true');
    expect(await css('button[data-option]:not([data-recommended="true"])', 'borderTopColor')).toBe(T.rule);
    expect(await css('[data-card][data-new="true"]', 'borderTopColor')).toBe(T.grn);
    expect(await css('[data-card][data-new="true"]', 'backgroundColor')).toBe(T.grnA18);
    expect(await css('[data-card][data-new="true"]', 'color')).toBe(T.grnSoft);
    expect(await page.$eval('[data-card][data-new="true"]', (e) => e.textContent)).toContain('+new');
    expect(await css('[data-needs-you]', 'color')).toBe(T.dim2);
    expect(await page.$eval('[data-needs-you]', (e) => e.textContent)).toMatch(/question \d+ of \d+/i);
    expect(await css('[data-testid="needs-you"]', 'color')).toBe(T.fg3);
    expect(await page.$eval('[data-testid="needs-you"]', (e) => e.textContent)).toMatch(/needs you/i);
    expect(await css('p[data-waiting]', 'color')).toBe(T.dim2);
    expect(await page.$eval('p[data-waiting]', (e) => e.textContent)).toMatch(/waiting on you/);
  });

  // R: FR-672
  it('draws an external service as the reference does: dashed rule3 border, fg2 text, narrow card', async () => {
    const { writeFileSync } = await import('node:fs');
    writeFileSync(`${repo.dir}/arch.json`, JSON.stringify({ components: [{ id: 'intake', label: 'order intake' }, { id: 'copy-bot', label: 'copy bot', external: true }], edges: [['copy-bot', 'intake']] }));
    await page.reload();
    await page.waitForSelector('[data-card="copy-bot"]');
    expect(await css('[data-card="copy-bot"]', 'borderTopStyle')).toBe('dashed');
    expect(await css('[data-card="copy-bot"]', 'borderTopColor')).toBe(T.rule3);
    expect(await css('[data-card="copy-bot"]', 'color')).toBe(T.fg2);
    expect(await page.$eval('[data-card="copy-bot"]', (e) => e.getBoundingClientRect().width)).toBe(128);
    writeFileSync(`${repo.dir}/arch.json`, JSON.stringify(ARCH1));
    await page.reload();
    await page.waitForSelector('[data-card]');
  });

  // R: FR-671
  it('loads nothing from the internet', async () => {
    await page.reload();
    await page.waitForSelector('[data-card]');
    await page.evaluate(() => document.fonts.ready);
    expect(external).toEqual([]);
    const html = await page.content();
    expect(html).not.toMatch(/(?:src|href)="https?:\/\/(?!127\.0\.0\.1)/);
    expect(html).not.toMatch(/fonts\.googleapis|fonts\.gstatic/);
  });
});

describe('token hygiene', () => {
  // R: FR-681
  it('the address bar is clean after load, the token is not readable by page script, and the page still works', async () => {
    expect(page.url()).not.toContain('t=');
    expect(page.url()).not.toContain(d.token);
    expect(await page.evaluate(() => document.cookie)).toBe('');
    expect(await page.content()).not.toContain(d.token);
    await page.reload();
    await page.waitForSelector('[data-card]');
    // The page opens its event stream only after the first render, so the indicator reads
    // "reconnecting" until the stream's hello arrives. Wait for it (bounded); a dropped stream still fails.
    await page.waitForFunction(() => /live/.test(document.querySelector('[data-role="live"]')?.textContent || ''), null, { timeout: 10000 });
    expect(await page.$eval('[data-role="live"]', (e) => e.textContent)).toMatch(/live/);
  }, 20000);
});

describe('layout', () => {
  // all three read in one go, so nothing can move between the reads
  const boxes = () => page.evaluate(() => ['card-answer', 'card-spec', 'card-graph'].map((t) => { const r = document.querySelector(`[data-testid="${t}"]`).getBoundingClientRect(); return { x: r.x, y: r.y + scrollY, w: r.width, h: r.height }; }));

  // R: FR-673
  it('is the reference grid at 1600px: the top bar, then the answer (5 of 12) beside the written spec (7 of 12), and the shape graph full width below', async () => {
    await page.setViewportSize({ width: 1600, height: 1100 });
    const [q, sp, g] = await boxes();
    expect(Math.abs(q.y - sp.y)).toBeLessThan(2);
    expect(q.x).toBeLessThan(sp.x);
    expect(sp.w).toBeGreaterThan(q.w); // the reference: c5 beside c7
    expect(Math.abs(q.w / sp.w - 5 / 7)).toBeLessThan(0.08);
    expect(g.y).toBeGreaterThanOrEqual(Math.max(q.y + q.h, sp.y + sp.h) - 1);
    expect(g.w).toBeGreaterThan(sp.w);
    expect(Math.abs(g.w - (sp.x + sp.w - q.x))).toBeLessThan(2); // full width
    const hb = await page.$eval('header.top', (h) => h.getBoundingClientRect().bottom);
    expect(hb).toBeLessThanOrEqual(q.y + 1);
  });

  // R: FR-673
  it('at 390px it is the same page in one column: the cards stack, the page links move to the bottom bar, nothing scrolls sideways, and there is no second phone page', async () => {
    await page.setViewportSize({ width: 390, height: 900 });
    await page.waitForFunction(() => getComputedStyle(document.querySelector('nav.tabbar')).display !== 'none');
    expect(await page.$('#mroot')).toBeNull();
    expect(await page.$eval('nav.tabbar', (n) => { const r = n.getBoundingClientRect(); return { pos: getComputedStyle(n).position, bottom: r.bottom, h: r.height }; })).toMatchObject({ pos: 'fixed', bottom: 900 });
    expect(await page.$eval('nav.nav', (n) => getComputedStyle(n).display)).toBe('none');
    const [q, sp, g] = await boxes();
    expect(Math.abs(q.x - sp.x)).toBeLessThan(2);
    expect(Math.abs(q.x - g.x)).toBeLessThan(2);
    expect(sp.y).toBeGreaterThanOrEqual(q.y + q.h - 1);
    expect(g.y).toBeGreaterThanOrEqual(sp.y + sp.h - 1);
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
    await page.setViewportSize({ width: 1600, height: 1100 });
    await page.waitForFunction(() => getComputedStyle(document.querySelector('nav.tabbar')).display === 'none');
  });
});

describe('answering and animation', () => {
  // T-1607: the fade is driven by performance.now() and requestAnimationFrame in converge.js, so the test drives that clock (Playwright's
  // clock API) instead of racing the wall clock. Each step is exactly 50 ms of page time, however loaded the machine is.
  const STEP = 50; const HORIZON = 3000;
  const runConverge = async (reducedMotion) => {
    writeFileSync(`${repo.dir}/arch.json`, JSON.stringify(ARCH1)); // each run starts from the one-box graph, so the answer adds exactly one new box
    const ctx = await browser.newContext({ viewport: { width: 1600, height: 1100 }, reducedMotion });
    const p = await ctx.newPage();
    await p.clock.install();
    await p.goto(d.url);
    await p.waitForSelector('button[data-option]');
    await p.clock.pauseAt(new Date(Date.now() + 60000)); // from here page time moves only when the test says so
    await p.click('button[data-option][data-recommended="true"]');
    await p.click('[data-action="answer"]');
    await p.waitForSelector('[data-card="voice"][data-new="true"]'); // the answer reached the page (real network); page time has not moved
    const out = [];
    for (let t = 0; t <= HORIZON; t += STEP) {
      out.push({ t, ...(await p.evaluate(() => {
        const c = document.querySelector('canvas[data-converge]'); const n = document.querySelector('[data-card="voice"][data-new="true"]');
        return { canvas: !!c && getComputedStyle(c).display !== 'none', op: n ? parseFloat(getComputedStyle(n).opacity) : null };
      })) });
      await p.clock.runFor(STEP);
    }
    return { ctx, p, out };
  };
  // R: FR-674
  it('after an answer runs the convergence: a canvas, the new card fading 0 to 1 over about 1.5 s', async () => {
    const { ctx, p, out } = await runConverge('no-preference');
    expect(out.some((s) => s.canvas)).toBe(true);
    expect(out.every((s) => s.op !== null)).toBe(true);
    const first = out[0]; const last = out[out.length - 1];
    expect(first.op).toBeLessThan(0.2);
    expect(last.op).toBe(1);
    const start = out.find((s) => s.op < 0.05)?.t ?? first.t;
    const full = out.find((s) => s.op >= 0.99).t;
    expect(full - start).toBeGreaterThan(900);
    expect(full - start).toBeLessThan(2400);
    expect(out.find((s) => s.t >= 1600).canvas).toBe(false); // the 1.5 s run is over and the canvas is hidden again
    expect(await p.$eval('canvas[data-converge]', (c) => c.width > 0 && c.height > 0)).toBe(true);
    expect(await p.$eval('[data-card="voice"]', (e) => e.dataset.new)).toBe('true'); // T-764: new is the green state now, no +new tag
    expect(await p.$eval('[data-card="queue"]', (e) => e.dataset.new)).toBe('false');
    await ctx.close();
  });

  // R: FR-674
  it('under reduced motion nothing animates: no canvas, the new card is fully there on the first frame and stays there', async () => {
    const { ctx, out } = await runConverge('reduce');
    expect(out.some((s) => s.canvas)).toBe(false);
    expect(out.every((s) => s.op === 1)).toBe(true);
    await ctx.close();
  }, 30000);

  // R: FR-675
  it('decodes new spec text from glyphs into the real words', async () => {
    await page.reload();
    await page.waitForSelector('[data-card]');
    await page.click('button[data-option][data-recommended="true"]');
    const real = await page.$eval('button[data-option][data-recommended="true"]', (b) => b.textContent);
    const mid = page.evaluate(() => new Promise((resolve) => {
      const seen = new Set(); const t0 = performance.now();
      const tick = () => {
        document.querySelectorAll('[data-decode]').forEach((e) => seen.add(e.textContent));
        if (performance.now() - t0 < 2600) requestAnimationFrame(tick); else resolve([...seen]);
      };
      requestAnimationFrame(tick);
    }));
    await page.click('[data-action="answer"]');
    const seen = await mid;
    expect(seen.length).toBeGreaterThan(3);
    expect(seen.some((s) => /[01<>\/{}\[\]#*+=~]{3}/.test(s))).toBe(true);
    const finalText = await page.$$eval('[data-decode]', (els) => els.map((e) => e.textContent).join(' '));
    expect(finalText).not.toMatch(/[<>{}~]{2}/);
    const st = (await import('../src/discover/store.mjs')).loadState(repo.dir);
    const answered = Object.values(st.answers).find((a) => String(a).length > 5);
    expect(await page.content()).toContain(String(answered).slice(0, 20));
    expect(real.length).toBeGreaterThan(0);
  });
});

describe('quiet answer log (FR-734)', () => {
  // R: FR-734
  it('shows one closed line per round, with the full answer only after a tap', async () => {
    const rounds = await page.$$eval('[data-role="log"] details[data-round]', (ds) => ds.map((d) => ({ open: d.open, summary: d.querySelector('summary').textContent })));
    expect(rounds.length).toBeGreaterThan(0);
    expect(rounds.every((r) => !r.open && /^Round \d+ answered/.test(r.summary))).toBe(true);
    const first = page.locator('[data-role="log"] details[data-round]').first();
    expect(await first.locator('p').first().isVisible()).toBe(false);
    await first.locator('summary').click();
    expect(await first.locator('p').first().isVisible()).toBe(true);
    await first.locator('summary').click();
  });
});

describe('contract cards on the graph (FR-738)', () => {
  // R: FR-738
  it('tapping a box opens its card panel, tapping again closes it', async () => {
    const box = page.locator('[data-card]').first();
    const id = await box.getAttribute('data-card');
    await box.click();
    await page.waitForSelector(`[data-role="piece-card"][data-piece="${id}"]`);
    await page.locator(`[data-card="${id}"]`).click();
    expect(await page.locator('[data-role="piece-card"]').count()).toBe(0);
  });
});

// The reference page (spec 017): the same page at every width, checked in the DOM at 1440x900 and 390x844, never in a screenshot. Red first.
describe('the reference page (spec 017)', () => {
  const vis = (sel) => page.$eval(sel, (e) => { const r = e.getBoundingClientRect(); return r.width > 0 && r.height > 0 && e.checkVisibility({ contentVisibilityAuto: true, visibilityProperty: true }); });
  // R: FR-1010
  it('shows the answer, the written spec and the shape graph together on one page at 1440x900, under the top bar and the Answer / Spec / Graph switch', async () => {
    await page.setViewportSize({ width: 1440, height: 900 });
    for (const t of ['card-answer', 'card-spec', 'card-graph']) expect(await vis(`[data-testid="${t}"]`), t).toBe(true);
    expect(await page.$$eval('.seg [data-testid^="dtab-"]', (bs) => bs.map((b) => b.textContent))).toEqual(['Answer', 'Spec', 'Graph']);
    expect(await page.$$eval('nav.nav a', (as) => as.map((a) => [a.textContent, a.getAttribute('href')]))).toEqual([['Library', '/library'], ['Spec', expect.stringMatching(/^\/(s\/.+)?$/)], ['Connections', '/connections']]);
    expect(await page.$eval('[data-testid="brand"]', (a) => a.textContent)).toBe('Speckter');
    expect(await page.$eval('nav.tabbar', (n) => getComputedStyle(n).display)).toBe('none'); // the phone bar is not drawn
    expect(await page.$('#mroot')).toBeNull();
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  });
  // R: FR-1016
  it('puts the answer card top left, right under the page head', async () => {
    await page.setViewportSize({ width: 1440, height: 900 });
    const b = await page.evaluate(() => { const r = (sel) => { const e = document.querySelector(sel).getBoundingClientRect(); return { x: e.x, y: e.y, w: e.width, h: e.height }; }; return { card: r('[data-testid="card-answer"]'), spec: r('[data-testid="card-spec"]'), top: r('header.top'), head: r('.pagehead'), bar: r('[data-testid="progress-bar"]') }; });
    expect(b.card.y).toBeGreaterThan(b.head.y + b.head.h - 1);
    expect(b.card.y - (b.top.y + b.top.h)).toBeLessThan(260);
    expect(b.card.x).toBeLessThan(b.spec.x);
    expect(b.card.h).toBeGreaterThanOrEqual(200);
    expect(b.bar.y).toBeLessThan(b.card.y);
  });
  // R: FR-1011
  it('puts the name and the state in the page head, and the progress and the cost beside them: the progress bar, Close spec and Approve', async () => {
    expect(await page.$eval('[data-role="meter-progress"]', (e) => e.textContent)).toMatch(/\d+ of \d+ answered/);
    expect(await page.$eval('[data-role="meter-cost"]', (e) => e.textContent)).toMatch(/Model spend \$\d+\.\d\d of \$\d+\.\d\d/);
    expect(await page.$eval('h1[data-testid="spec-title"]', (e) => e.textContent.length)).toBeGreaterThan(0);
    const pb = await page.$eval('[role="progressbar"]', (e) => ({ now: Number(e.getAttribute('aria-valuenow')), max: Number(e.getAttribute('aria-valuemax')), w: e.querySelector('i').style.width }));
    expect(pb.max).toBeGreaterThan(0);
    expect(pb.now).toBeLessThanOrEqual(pb.max);
    expect(pb.w).toBe(`${Math.round((100 * pb.now) / pb.max)}%`);
    expect(await page.$eval('[data-testid="approve-spec"]', (e) => e.textContent)).toMatch(/^Approve/);
    expect(await page.$eval('[data-testid="close-spec"]', (e) => [e.textContent, e.getAttribute('aria-disabled')])).toEqual(['Close spec', 'true']);
    expect(await page.$eval('[data-role="stakes-select"]', (e) => e.getAttribute('aria-label'))).toBe('what is at stake');
    expect(await page.$eval('[data-role="live"]', (e) => e.textContent)).toMatch(/live/);
  });
  // R: FR-1012
  it('has the reviews as a card of their own: suggested ones with a Run button, and one button per review in the menu', async () => {
    expect(await vis('[data-testid="card-reviews"]')).toBe(true);
    expect(await page.$$eval('[data-role="review-menu"] button[data-review]', (bs) => bs.length)).toBeGreaterThanOrEqual(4);
    expect(await page.$eval('[data-role="reviews"] .eyebrow', (e) => e.textContent)).toBe('Reviews and cuts');
  });
  // R: FR-1013
  it('has the session chat as a card of its own, and every section of the written spec as a heading with its paragraphs', async () => {
    expect(await vis('#chat')).toBe(true);
    expect(await vis('[data-action="chat"]')).toBe(true);
    expect(await page.$eval('#chat', (e) => e.getAttribute('placeholder'))).toMatch(/message the spec model/);
    const heads = await page.$$eval('[data-testid="card-spec"] h3[data-role="spec-section"]', (hs) => hs.map((h) => h.dataset.heading));
    expect(heads.length).toBeGreaterThan(0);
    expect(await page.$$eval('[data-testid="card-spec"] .doc p', (ps) => ps.length)).toBeGreaterThan(0);
  });
  // R: FR-1014
  it('the Answer / Spec / Graph switch takes you to its card and marks it; the log and the stack are cards on the same page', async () => {
    for (const [id, card] of [['graph', 'card-graph'], ['spec', 'card-spec'], ['answer', 'card-answer']]) {
      await page.$eval(`[data-testid="dtab-${id}"]`, (b) => b.click()); // the sticky top bar covers the switch once the page has scrolled
      expect(await page.$eval(`[data-testid="dtab-${id}"]`, (a) => a.getAttribute('aria-pressed'))).toBe('true');
      expect(await page.$$eval('.seg [aria-pressed="true"]', (a) => a.length)).toBe(1);
      await page.waitForFunction((t) => { const r = document.querySelector(`[data-testid="${t}"]`).getBoundingClientRect(); return r.top > -2 && r.top < 400; }, card, { timeout: 5000 });
    }
    expect(await vis('[data-role="stack-table"]')).toBe(true);
    expect(await vis('[data-role="log"]')).toBe(true);
  });
  // R: FR-1015
  it('at 900px the cards still sit side by side, at 390px they stack, and at 1440px they sit side by side again', async () => {
    const two = () => page.evaluate(() => { const a = document.querySelector('[data-testid="card-answer"]').getBoundingClientRect(); const b = document.querySelector('[data-testid="card-spec"]').getBoundingClientRect(); return Math.abs(a.y - b.y) < 2 && a.x < b.x; });
    await page.setViewportSize({ width: 900, height: 900 });
    expect(await two()).toBe(true);
    await page.setViewportSize({ width: 390, height: 900 });
    expect(await two()).toBe(false);
    await page.setViewportSize({ width: 1440, height: 900 });
    expect(await two()).toBe(true);
  });
});
