import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { chromium } from 'playwright';
import { startDashboard } from '../src/dashboard/server.mjs';
import { FakeModel } from '../src/discover/model.mjs';
import { saveState, loadState } from '../src/discover/store.mjs';
import { applyAnswer } from '../src/discover/v2.mjs';
import { makeRepo } from './helpers/dash-fixture.mjs';

// Spec 006 stage 3: the page, proven by reading the DOM and computed styles
// (never a screenshot). Red first.
const T = { bg: 'rgb(14, 17, 22)', header: 'rgb(11, 14, 18)', panel: 'rgb(21, 26, 33)', border: 'rgb(38, 45, 55)', cardBorder: 'rgb(47, 55, 67)', text: 'rgb(230, 234, 240)', muted: 'rgb(139, 149, 163)', body: 'rgb(182, 191, 203)', accent: 'rgb(111, 211, 174)', accentLight: 'rgb(155, 229, 200)', newBg: 'rgb(18, 37, 31)', amber: 'rgb(227, 167, 59)' };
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
  browser = await chromium.launch();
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
  it('uses the approved colors on body, header, panels and text', async () => {
    expect(await css('body', 'backgroundColor')).toBe(T.bg);
    expect(await css('header', 'backgroundColor')).toBe(T.header);
    expect(await css('header', 'borderBottomColor')).toBe(T.border);
    expect(await css('[data-card]', 'backgroundColor')).toBe(T.panel);
    expect(await css('[data-card]', 'borderTopColor')).toBe(T.cardBorder);
    expect(await css('h1', 'color')).toBe(T.text);
    expect(await css('section[aria-label="Written spec"] p', 'color')).toBe(T.body);
  });

  // R: FR-672
  it('uses JetBrains Mono for labels and code, Inter for body', async () => {
    expect(await css('header', 'fontFamily')).toMatch(/Inter/); // spec 010: sans for reading, mono only for ids and paths
    expect(await css('header span[style*="JetBrains"]', 'fontFamily')).toMatch(/JetBrains Mono/);
    expect(await css('[data-card]', 'fontFamily')).toMatch(/JetBrains Mono/);
    expect(await css('h1', 'fontFamily')).toMatch(/Inter/);
    expect(await css('section[aria-label="Written spec"] p', 'fontFamily')).toMatch(/Inter/);
    const loaded = await page.evaluate(async () => { await document.fonts.ready; return [...document.fonts].filter((f) => f.status === 'loaded').map((f) => f.family.replace(/"/g, '')); });
    expect(loaded).toEqual(expect.arrayContaining(['Inter', 'JetBrains Mono']));
  });

  // R: FR-672
  it('highlights the recommended option, the lit new card and the amber needs-you label', async () => {
    expect(await css('button[data-option][data-recommended="true"]', 'borderTopColor')).toBe(T.accent);
    expect(await css('button[data-option][data-recommended="true"]', 'backgroundColor')).toBe(T.newBg);
    expect(await css('button[data-option]:not([data-recommended="true"])', 'borderTopColor')).toBe(T.border);
    expect(await css('[data-card][data-new="true"]', 'borderTopColor')).toBe(T.accent);
    expect(await css('[data-card][data-new="true"]', 'backgroundColor')).toBe(T.newBg);
    expect(await css('[data-card][data-new="true"]', 'color')).toBe(T.accentLight);
    expect(await css('[data-card][data-new="true"]', 'boxShadow')).toMatch(/111, 211, 174/);
    expect(await page.$eval('[data-card][data-new="true"]', (e) => e.textContent)).toContain('+new');
    expect(await css('[data-needs-you]', 'color')).toBe(T.amber);
    expect(await page.$eval('[data-needs-you]', (e) => e.textContent)).toMatch(/needs you/i);
    expect(await css('[data-waiting]', 'color')).toBe(T.amber);
    expect(await page.$eval('[data-waiting]', (e) => e.textContent)).toMatch(/waiting on you/);
  });

  // R: FR-672
  it('draws an external service as the mock does: dashed #2F3743 border, #B6BFCB text, narrow card', async () => {
    const { writeFileSync } = await import('node:fs');
    writeFileSync(`${repo.dir}/arch.json`, JSON.stringify({ components: [{ id: 'intake', label: 'order intake' }, { id: 'copy-bot', label: 'copy bot', external: true }], edges: [['copy-bot', 'intake']] }));
    await page.reload();
    await page.waitForSelector('[data-card="copy-bot"]');
    expect(await css('[data-card="copy-bot"]', 'borderTopStyle')).toBe('dashed');
    expect(await css('[data-card="copy-bot"]', 'borderTopColor')).toBe(T.cardBorder);
    expect(await css('[data-card="copy-bot"]', 'color')).toBe(T.body);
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
  const boxes = () => page.evaluate(() => ['Questions', 'Written spec', 'Shape graph'].map((l) => { const r = document.querySelector(`section[aria-label="${l}"]`).getBoundingClientRect(); return { x: r.x, y: r.y + scrollY, w: r.width }; }));

  // R: FR-673
  it('is three columns (chat and question, written spec, shape graph) under a status bar and tabs at 1600px', async () => {
    await page.setViewportSize({ width: 1600, height: 1100 });
    const [q, s, a] = await boxes();
    expect(Math.abs(q.y - a.y)).toBeLessThan(2);
    expect(Math.abs(a.y - s.y)).toBeLessThan(2);
    expect(q.x).toBeLessThan(s.x);
    expect(s.x).toBeLessThan(a.x);
    expect(q.w).toBeGreaterThan(a.w); // spec 010: the chat and question column is the widest, the spec and graph are secondary
    expect(q.w).toBeGreaterThan(s.w);
    const hb = await page.$eval('header', (h) => h.getBoundingClientRect().bottom);
    expect(hb).toBeLessThanOrEqual(q.y + 1);
  });

  // R: FR-673
  it('at 390px the desktop columns give way to the phone page (four tabs) with no sideways page scroll', async () => {
    await page.setViewportSize({ width: 390, height: 900 });
    await page.waitForSelector('#mroot nav.tabs');
    expect(await page.$eval('#root', (e) => getComputedStyle(e).display)).toBe('none');
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
    await page.setViewportSize({ width: 1600, height: 1100 });
    await page.waitForFunction(() => !document.querySelector('#mroot'));
  });
});

describe('answering and animation', () => {
  // R: FR-674
  it('after an answer runs the convergence: a canvas, the new card fading 0 to 1 over about 1.5 s', async () => {
    await page.setViewportSize({ width: 1600, height: 1100 });
    await page.waitForSelector('button[data-option]');
    const samples = page.evaluate(() => new Promise((resolve) => {
      const out = []; const t0 = performance.now(); let seenCanvas = false;
      const tick = () => {
        const c = document.querySelector('canvas[data-converge]');
        if (c && getComputedStyle(c).display !== 'none') seenCanvas = true;
        const n = document.querySelector('[data-card][data-new="true"]');
        if (n) out.push({ t: performance.now() - t0, op: parseFloat(getComputedStyle(n).opacity), id: n.dataset.card });
        if (performance.now() - t0 < 2600) requestAnimationFrame(tick); else resolve({ out, seenCanvas });
      };
      requestAnimationFrame(tick);
    }));
    await page.click('button[data-option][data-recommended="true"]');
    await page.click('[data-action="answer"]');
    const { out, seenCanvas } = await samples;
    expect(seenCanvas).toBe(true);
    const mine = out.filter((s) => s.id === 'voice');
    expect(mine.length).toBeGreaterThan(5);
    const first = mine[0]; const last = mine[mine.length - 1];
    expect(first.op).toBeLessThan(0.2);
    expect(last.op).toBe(1);
    const start = mine.find((s) => s.op < 0.05)?.t ?? first.t;
    const full = mine.find((s) => s.op >= 0.99).t;
    expect(full - start).toBeGreaterThan(900);
    expect(full - start).toBeLessThan(2400);
    expect(await page.$eval('canvas[data-converge]', (c) => c.width > 0 && c.height > 0)).toBe(true);
    expect(await page.$eval('[data-card="voice"]', (e) => e.dataset.new)).toBe('true'); // T-764: new is the green state now, no +new tag
    expect(await page.$eval('[data-card="queue"]', (e) => e.dataset.new)).toBe('false');
  });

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
    await page.click('[data-testid="dtab-log"]'); // spec 010: the full log lives in the Log tab
    const rounds = await page.$$eval('[data-role="log"] details[data-round]', (ds) => ds.map((d) => ({ open: d.open, summary: d.querySelector('summary').textContent })));
    expect(rounds.length).toBeGreaterThan(0);
    expect(rounds.every((r) => !r.open && /^Round \d+ answered/.test(r.summary))).toBe(true);
    const first = page.locator('[data-role="log"] details[data-round]').first();
    expect(await first.locator('div').first().isVisible()).toBe(false);
    await first.locator('summary').click();
    expect(await first.locator('div').first().isVisible()).toBe(true);
    await page.click('[data-testid="dtab-interview"]');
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

// T-952 (FR-1010..FR-1015): the calm desktop layout. Proven by reading the DOM at 1440x900, never a screenshot. Red first.
describe('calm desktop layout (spec 010)', () => {
  const vis = (sel) => page.$eval(sel, (e) => { const r = e.getBoundingClientRect(); return r.width > 0 && r.height > 0 && e.checkVisibility({ contentVisibilityAuto: true, visibilityProperty: true }); });
  const gone = async (sel) => !(await vis(sel));
  // R: FR-1010
  it('shows the answer, the written spec and the shape graph together on one page at 1440x900', async () => {
    await page.setViewportSize({ width: 1440, height: 900 });
    for (const l of ['Questions', 'Written spec', 'Shape graph']) expect(await vis(`section[aria-label="${l}"]`)).toBe(true);
    expect(await page.$$eval('nav[data-role="dtabs"] a[data-tab]', (as) => as.map((a) => a.textContent))).toEqual(['Interview', 'Log', 'Stack']);
    expect(await page.$eval('[data-testid="dtab-library"]', (a) => a.getAttribute('href'))).toBe('/library');
    expect(await page.$('nav.tabs')).toBeNull(); // the phone tab bar is not built
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  });
  // R: FR-1016
  it('anchors the chat top left and the question right under it, both bigger than the spec and the graph', async () => {
    await page.setViewportSize({ width: 1440, height: 900 });
    const b = await page.evaluate(() => { const r = (sel) => { const e = document.querySelector(sel).getBoundingClientRect(); return { x: e.x, y: e.y, w: e.width, h: e.height }; }; return { chat: r('details[data-role="chat-dropdown"]'), card: r('[data-role="question-card"]'), spec: r('section[aria-label="Written spec"]'), graph: r('section[aria-label="Shape graph"]'), header: r('header'), pane: r('section[aria-label="Questions"]') }; });
    expect(b.chat.y).toBeLessThan(b.card.y);
    expect(Math.abs(b.chat.x - b.card.x)).toBeLessThan(2);
    expect(b.chat.y - (b.header.y + b.header.h)).toBeLessThan(120);
    expect(b.chat.h).toBeGreaterThanOrEqual(200);
    expect(b.card.y + b.card.h).toBeLessThanOrEqual(b.pane.y + b.pane.h + 1); // the question card is never cut off
    expect(b.chat.w).toBeGreaterThan(b.spec.w);
    expect(b.chat.w).toBeGreaterThan(b.graph.w);
  });
  // R: FR-1011
  it('splits the header into name and status on the left and progress and cost meters on the right', async () => {
    expect(await page.$eval('header [data-role="meter-progress"]', (e) => e.textContent)).toMatch(/\d+ of \d+ answered/);
    expect(await page.$eval('header [data-role="meter-cost"]', (e) => e.textContent)).toMatch(/Model spend \$\d+\.\d\d of \$\d+\.\d\d/);
    expect(await page.$eval('header h1', (e) => e.textContent.length)).toBeGreaterThan(0);
  });
  // R: FR-1012
  it('folds the reviews into one Ask for a review menu that opens and closes', async () => {
    expect(await page.$$('header [data-role="review-dropdown"]')).toHaveLength(1);
    expect(await gone('[data-role="reviews"]')).toBe(true);
    await page.click('[data-role="review-summary"]');
    expect(await vis('[data-role="reviews"]')).toBe(true);
    await page.click('[data-role="review-summary"]');
    expect(await gone('[data-role="reviews"]')).toBe(true);
  });
  // R: FR-1013
  it('folds the session chat and each written-spec section into drop-downs that collapse and expand', async () => {
    const chat = page.locator('details[data-role="chat-dropdown"]');
    expect(await chat.evaluate((d) => d.open)).toBe(true);
    await chat.locator('summary').click();
    expect(await chat.evaluate((d) => d.open)).toBe(false);
    expect(await gone('#chat')).toBe(true);
    await chat.locator('summary').click();
    expect(await chat.evaluate((d) => d.open)).toBe(true);
    const secs = page.locator('section[aria-label="Written spec"] details[data-role="spec-section"]');
    expect(await secs.count()).toBeGreaterThan(0);
    const first = secs.first();
    const was = await first.evaluate((d) => d.open);
    await first.locator('summary').click();
    expect(await first.evaluate((d) => d.open)).toBe(!was);
    await first.locator('summary').click();
    expect(await first.evaluate((d) => d.open)).toBe(was);
  });
  // R: FR-1014
  it('keeps the tabs for the rest only: Log and Stack switch, and the three panes come back on Interview', async () => {
    await page.click('[data-testid="dtab-stack"]');
    expect(await vis('[data-role="stack-table"]')).toBe(true);
    expect(await gone('section[aria-label="Written spec"]')).toBe(true);
    expect(await page.$eval('[data-testid="dtab-stack"]', (a) => a.getAttribute('aria-selected'))).toBe('true');
    await page.click('[data-testid="dtab-log"]');
    expect(await vis('[data-role="log"]')).toBe(true);
    expect(await gone('[data-role="stack-table"]')).toBe(true);
    await page.click('[data-testid="dtab-interview"]');
    for (const l of ['Questions', 'Written spec', 'Shape graph']) expect(await vis(`section[aria-label="${l}"]`)).toBe(true);
  });
  // R: FR-1015
  it('under 1024px the page is the old layout again (no tabs, no drop-downs) and comes back at 1440', async () => {
    await page.setViewportSize({ width: 900, height: 900 });
    await page.waitForSelector('section[aria-label="Architecture and stack"]');
    expect(await page.$('nav[data-role="dtabs"]')).toBeNull();
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.waitForSelector('section[aria-label="Shape graph"]');
  });
});
