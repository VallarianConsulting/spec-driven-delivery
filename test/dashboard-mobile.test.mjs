import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { writeFileSync } from 'node:fs';
import { chromium } from 'playwright';
import { startDashboard } from '../src/dashboard/server.mjs';
import { stagesOf } from '../src/dashboard/view.mjs';
import { startSpec } from '../src/discover/v2.mjs';
import { saveState, loadState } from '../src/discover/store.mjs';
import { syncShapes } from '../src/discover/shapes.mjs';
import { makeRepo, req, authed } from './helpers/dash-fixture.mjs';

// T-750..T-753: the phone layout (Eric approved the mock 2026-12-16). Under 760px the page is four bottom tabs
// built from the same /api/view as the desktop; above it nothing changes. Proven by reading the DOM, never a screenshot. Red first.
const IDS = ['intake', 'queue', 'voice', 'render', 'review', 'post', 'canary', 'health'];
const COMPONENTS = IDS.map((id, i) => ({ id, label: `${id} box`, kind: i === 0 ? 'agent' : i === 3 ? 'database' : 'service', new: i === 1, external: i === 6 }));
const EDGES = [['intake', 'queue'], ['queue', 'voice'], ['voice', 'render'], ['render', 'review'], ['review', 'post'], ['canary', 'queue'], ['post', 'health']];
const CARDS = { byId: { queue: { id: 'queue', does: 'Holds every job until the voice step is free.', inputs: ['jobs from intake'], outputs: ['jobs to voice'], calledBy: ['intake box'], keeps: 'the job list', choices: ['one at a time'] } } };

let browser; let d; let repo; let page;
beforeAll(async () => {
  repo = makeRepo();
  let st = { ...startSpec({ idea: 'demo video pipeline', answerMode: 'human', askStakes: true }) };
  st = syncShapes(st, COMPONENTS);
  st = { ...st, cards: { ...CARDS, at: 'x' }, proportionality: { cuts: [{ id: 'cut-1', what: 'Drop the second database.', why: 'One person uses this.' }] }, reviews: { suggested: [{ kind: 'cost', reason: 'The graph changed after the last cost review.' }], run: [{ kind: 'security', questions: ['a', 'b'] }] } };
  saveState(repo.dir, st);
  writeFileSync(`${repo.dir}/arch.json`, JSON.stringify({ components: COMPONENTS, edges: EDGES }));
  d = await startDashboard({ root: repo.root, specDir: repo.dir, as: 'Eric', config: {}, env: {}, model: null });
  browser = await chromium.launch();
  page = await (await browser.newContext({ viewport: { width: 390, height: 844 }, hasTouch: true })).newPage();
  await page.goto(d.url);
  await page.waitForSelector('#mroot [data-testid="tab-bar"]');
}, 60000);
afterAll(async () => { await browser?.close(); await d?.close(); });

const post = async (path, body) => (await req(d.port, { method: 'POST', path, headers: authed(d), body })).json();
const mode = async (m) => { await tab('graph'); await page.click(`#mroot [data-testid="seg-${m}"]`); await page.waitForSelector(m === 'list' ? '#mroot [data-testid^="lane-"]' : '#mroot [data-testid="graph-diagram"]'); };
const tab = async (id) => { await page.click(`#mroot [data-testid="tab-${id}"]`); await page.waitForSelector(`#mroot main[data-testid="${id}-main"]`); };

describe('phone layout at 390x844', () => {
  // R: FR-764
  it('has four bottom tabs, Ask, Graph, Spec and Wrap-up, and each one switches the view', async () => {
    expect(await page.$$eval('#mroot nav.tabs a', (as) => as.map((a) => a.textContent.replace(/\d+$/, '')))).toEqual(['Ask', 'Graph', 'Spec', 'Wrap-up']);
    const nav = await page.$eval('#mroot nav.tabs', (n) => { const r = n.getBoundingClientRect(); return { bottom: r.bottom, h: r.height, pos: getComputedStyle(n).position }; });
    expect(nav).toMatchObject({ pos: 'fixed', bottom: 844 });
    expect(await page.$eval('#mroot', (e) => e.offsetParent !== undefined && getComputedStyle(e.parentElement).display)).not.toBe('none');
    expect(await page.$eval('#root', (e) => getComputedStyle(e).display)).toBe('none');
    for (const id of ['graph', 'spec', 'wrap', 'ask']) {
      await tab(id);
      expect(await page.$eval(`#mroot [data-testid="tab-${id}"]`, (a) => a.getAttribute('aria-selected'))).toBe('true');
      expect(await page.$$('#mroot main')).toHaveLength(1);
    }
  });

  // R: FR-770
  it('Ask shows the stakes question first, with its options, and the stakes selector sits in the header', async () => {
    await tab('ask');
    expect(await page.$eval('#mroot [data-testid="question-text"]', (e) => e.textContent)).toMatch(/at stake/i);
    expect(await page.$$eval('#mroot [data-option]', (os) => os.map((o) => o.dataset.option))).toEqual(expect.arrayContaining(['A', 'B', 'C']));
    expect(await page.$eval('#mroot [data-option][data-recommended="true"]', (o) => getComputedStyle(o).borderTopColor)).toBe('rgb(111, 211, 174)');
    expect(await page.$$eval('#mroot header [data-role="stakes-select"] option', (os) => os.map((o) => o.value))).toEqual(expect.arrayContaining(['internal', 'customer', 'sensitive']));
    expect(await page.$('#mroot [data-testid="chat-input"]')).not.toBeNull();
    await page.selectOption('#mroot header [data-role="stakes-select"]', 'customer');
    await page.waitForFunction(() => document.querySelector('#mroot header [data-role="stakes-select"]').value === 'customer');
    const v = (await req(d.port, { path: '/api/view', headers: authed(d) })).json();
    expect(v.header.stakes).toBe('customer');
    // the answer button sends the highlighted option
    expect(await page.$eval('#mroot [data-testid="answer-send"]', (b) => b.textContent)).toMatch(/^Send [A-C]/);
  });

  // R: FR-764
  it('Graph groups boxes into stages derived from the links, one card per box with in/out, kind and open count', async () => {
    await mode('list');
    const lanes = await page.$$eval('#mroot [data-testid^="lane-"]', (ls) => ls.map((l) => [...l.querySelectorAll('[data-id]')].map((n) => n.dataset.id)));
    expect(lanes).toEqual(stagesOf(COMPONENTS, EDGES).map((s) => s.ids));
    expect(lanes.length).toBeGreaterThan(3);
    const q = await page.$eval('#mroot [data-testid="node-queue"]', (n) => n.textContent);
    expect(q).toContain('← 2 in');
    expect(q).toContain('→ 1 out');
    expect(q).toContain('service');
    expect(await page.$eval('#mroot [data-testid="node-intake"] [data-role="open-count"]', (e) => e.dataset.open)).toBe('1');
    expect(await page.$eval('#mroot [data-testid="node-queue"]', (n) => getComputedStyle(n).backgroundColor)).toBe('rgb(18, 37, 31)');
  });

  // R: FR-764
  it('tapping a card opens its contract card as a bottom sheet, with the kind picker', async () => {
    await mode('list');
    expect(await page.$('#mroot [data-testid="contract-sheet"]')).toBeNull();
    await page.tap('#mroot [data-testid="node-queue"]');
    await page.waitForSelector('#mroot [data-testid="contract-sheet"]');
    await page.waitForFunction(() => { const r = document.querySelector('#mroot [data-testid="contract-sheet"]').getBoundingClientRect(); return r.bottom <= innerHeight + 1; });
    const box = await page.$eval('#mroot [data-testid="contract-sheet"]', (s) => { const r = s.getBoundingClientRect(); return { top: r.top, bottom: r.bottom, h: r.height }; });
    expect(box.bottom).toBeGreaterThan(843);
    expect(box.h).toBeLessThanOrEqual(844 * 0.8 + 1);
    const txt = await page.$eval('#mroot [data-testid="contract-sheet"]', (s) => s.textContent);
    expect(txt).toContain('Holds every job until the voice step is free.');
    expect(txt).toContain('jobs from intake');
    expect(await page.$eval('#mroot [data-testid="sheet-close"]', (b) => b.getBoundingClientRect().height)).toBeGreaterThanOrEqual(44);
    await page.selectOption('#mroot [data-role="kind-select"]', 'agent');
    await page.waitForFunction(() => document.querySelector('#mroot [data-testid="node-queue"] [data-role="kind-label"]')?.textContent === 'agent');
    const v = (await req(d.port, { path: '/api/view', headers: authed(d) })).json();
    expect(v.arch.components.find((c) => c.id === 'queue').kind).toBe('agent');
    await page.click('#mroot [data-testid="sheet-close"]');
    expect(await page.$('#mroot [data-testid="contract-sheet"]')).toBeNull();
  });

  // R: FR-764 (T-755..T-758) the Graph tab opens on the same architecture picture the desktop draws, with a Diagram | List switch
  it('Graph opens on Diagram by default: the same boxes and links as the view, each with its kind and open-question badge', async () => {
    const fresh = await (await browser.newContext({ viewport: { width: 390, height: 844 }, hasTouch: true })).newPage();
    await fresh.goto(d.url);
    await fresh.waitForSelector('#mroot [data-testid="tab-bar"]');
    await fresh.click('#mroot [data-testid="tab-graph"]');
    await fresh.waitForSelector('#mroot [data-testid="graph-diagram"]');
    expect(await fresh.$eval('#mroot [data-testid="seg-diagram"]', (a) => a.getAttribute('aria-pressed'))).toBe('true');
    expect(await fresh.$eval('#mroot [data-testid="seg-list"]', (a) => a.getAttribute('aria-pressed'))).toBe('false');
    expect(await fresh.$$('#mroot [data-testid^="lane-"]')).toHaveLength(0);
    const v = (await req(d.port, { path: '/api/view', headers: authed(d) })).json();
    expect(await fresh.$$eval('#mroot [data-testid="graph-diagram"] [data-card]', (cs) => cs.map((c) => c.dataset.card).sort())).toEqual(v.arch.components.map((c) => c.id).sort());
    expect(await fresh.$$eval('#mroot [data-testid="graph-diagram"] svg[data-edge]', (e) => e.length)).toBe(EDGES.length);
    for (const c of v.arch.components) {
      const t = await fresh.$eval(`#mroot [data-testid="graph-diagram"] [data-card="${c.id}"]`, (e) => ({ kind: e.querySelector('[data-role="kind-label"]')?.textContent, open: e.querySelector('[data-role="open-count"]')?.textContent }));
      expect(t.kind).toBe(c.kindLabel || c.kind);
      expect(t.open).toBe(String(c.open || 0));
    }
    await fresh.close();
  });

  // R: FR-764
  it('Diagram fits the phone width on open, scrolls nothing sideways, and keeps every box inside its own frame', async () => {
    await mode('diagram');
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth && document.body.scrollWidth <= innerWidth)).toBe(true);
    const r = await page.evaluate(() => {
      const f = document.querySelector('#mroot [data-testid="diagram-frame"]').getBoundingClientRect();
      const cs = [...document.querySelectorAll('#mroot [data-testid="graph-diagram"] [data-card]')].map((c) => c.getBoundingClientRect());
      return { f: { l: f.left, r: f.right, t: f.top, b: f.bottom }, inside: cs.every((c) => c.left >= f.left - 1 && c.right <= f.right + 1 && c.top >= f.top - 1 && c.bottom <= f.bottom + 1), vp: document.querySelector('#mroot [data-testid="diagram-frame"]').dataset };
    });
    expect(r.f.l).toBeGreaterThanOrEqual(0);
    expect(r.f.r).toBeLessThanOrEqual(390);
    expect(r.inside).toBe(true);
    expect(Number(r.vp.scale)).toBeGreaterThan(0);
    expect(Number(r.vp.scale)).toBeLessThanOrEqual(1);
  });

  // R: FR-764
  it('every box has a tap target of at least 44px at the default fit, and the Fit and zoom buttons are 44px', async () => {
    await mode('diagram');
    const small = await page.$$eval('#mroot [data-testid="graph-diagram"] [data-card]', (cs) => cs.map((c) => { const r = (c.querySelector('[data-role="hit"]') || c).getBoundingClientRect(); return { id: c.dataset.card, w: r.width, h: r.height }; }).filter((x) => x.h < 43.5 || x.w < 43.5));
    expect(small).toEqual([]);
    const btns = await page.$$eval('#mroot [data-testid="diagram-fit"], #mroot [data-testid="diagram-zoom-in"], #mroot [data-testid="diagram-zoom-out"]', (bs) => bs.map((b) => b.getBoundingClientRect().height));
    expect(btns).toHaveLength(3);
    for (const h of btns) expect(h).toBeGreaterThanOrEqual(43.5);
  });

  // R: FR-764
  it('tapping a box in the diagram opens the contract-card bottom sheet', async () => {
    await mode('diagram');
    expect(await page.$('#mroot [data-testid="contract-sheet"]')).toBeNull();
    await page.tap('#mroot [data-card="queue"]');
    await page.waitForSelector('#mroot [data-testid="contract-sheet"]');
    expect(await page.$eval('#mroot [data-testid="contract-sheet"]', (s) => s.dataset.piece)).toBe('queue');
    expect(await page.$eval('#mroot [data-testid="contract-sheet"]', (s) => s.textContent)).toContain('Holds every job until the voice step is free.');
    await page.click('#mroot [data-testid="sheet-close"]');
    expect(await page.$('#mroot [data-testid="contract-sheet"]')).toBeNull();
  });

  // R: FR-764
  it('pinch zooms, drag pans without opening a sheet, a tap still works afterwards, and Fit resets', async () => {
    await mode('diagram');
    const cdp = await page.context().newCDPSession(page);
    const touch = (type, pts) => cdp.send('Input.dispatchTouchEvent', { type, touchPoints: pts.map(([x, y], id) => ({ x, y, id })) });
    const st = () => page.$eval('#mroot [data-testid="diagram-frame"]', (f) => ({ s: Number(f.dataset.scale), x: Number(f.dataset.tx), y: Number(f.dataset.ty) }));
    const fr = await page.$eval('#mroot [data-testid="diagram-frame"]', (f) => { const r = f.getBoundingClientRect(); return { cx: r.left + r.width / 2, cy: r.top + r.height / 2 }; });
    const s0 = await st();
    // pinch out
    await touch('touchStart', [[fr.cx - 30, fr.cy], [fr.cx + 30, fr.cy]]);
    for (let i = 1; i <= 6; i++) await touch('touchMove', [[fr.cx - 30 - i * 15, fr.cy], [fr.cx + 30 + i * 15, fr.cy]]);
    await touch('touchEnd', []);
    const s1 = await st();
    expect(s1.s).toBeGreaterThan(s0.s * 1.5);
    // boxes are bigger now, so the text is bigger on screen
    expect(await page.$eval('#mroot [data-card="queue"]', (c) => c.getBoundingClientRect().width)).toBeGreaterThan(200);
    // drag pans and never counts as a tap
    await touch('touchStart', [[fr.cx, fr.cy]]);
    for (let i = 1; i <= 6; i++) await touch('touchMove', [[fr.cx - i * 10, fr.cy - i * 14]]);
    await touch('touchEnd', []);
    const s2 = await st();
    expect(s2.s).toBeCloseTo(s1.s, 5);
    expect(Math.abs(s2.x - s1.x) + Math.abs(s2.y - s1.y)).toBeGreaterThan(40);
    expect(await page.$('#mroot [data-testid="contract-sheet"]')).toBeNull();
    // a drag that starts on a box does not open it either
    const q = await page.$eval('#mroot [data-card="queue"]', (c) => { const r = c.getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + r.height / 2 }; });
    await touch('touchStart', [[q.x, q.y]]);
    for (let i = 1; i <= 5; i++) await touch('touchMove', [[q.x + i * 8, q.y]]);
    await touch('touchEnd', []);
    expect(await page.$('#mroot [data-testid="contract-sheet"]')).toBeNull();
    // a tap on whichever box is visible now still opens its sheet
    const vis = await page.evaluate(() => { const f = document.querySelector('#mroot [data-testid="diagram-frame"]').getBoundingClientRect(); const c = [...document.querySelectorAll('#mroot [data-card]')].map((e) => ({ id: e.dataset.card, r: e.getBoundingClientRect() })).find((x) => { const cx = x.r.left + x.r.width / 2; const cy = x.r.top + x.r.height / 2; return cx > f.left + 10 && cx < f.right - 10 && cy > f.top + 10 && cy < f.bottom - 10; }); return c ? { id: c.id, x: c.r.left + c.r.width / 2, y: c.r.top + c.r.height / 2 } : null; });
    expect(vis).not.toBeNull();
    await page.touchscreen.tap(vis.x, vis.y);
    await page.waitForSelector('#mroot [data-testid="contract-sheet"]');
    expect(await page.$eval('#mroot [data-testid="contract-sheet"]', (s) => s.dataset.piece)).toBe(vis.id);
    await page.click('#mroot [data-testid="sheet-close"]');
    // the zoom survived the sheet opening and closing
    expect((await st()).s).toBeCloseTo(s1.s, 5);
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
    await page.click('#mroot [data-testid="diagram-fit"]');
    const s3 = await st();
    expect(s3.s).toBeCloseTo(s0.s, 5);
    expect(s3.x).toBeCloseTo(s0.x, 3);
    expect(s3.y).toBeCloseTo(s0.y, 3);
    await page.click('#mroot [data-testid="diagram-zoom-in"]');
    expect((await st()).s).toBeGreaterThan(s0.s);
  });

  // R: FR-764
  it('the switch to List shows the stages, is remembered across a reload, and switching back shows the diagram', async () => {
    await mode('list');
    expect(await page.$$('#mroot [data-testid^="lane-"]')).not.toHaveLength(0);
    expect(await page.$('#mroot [data-testid="graph-diagram"]')).toBeNull();
    expect(await page.$eval('#mroot [data-testid="seg-list"]', (a) => a.getAttribute('aria-pressed'))).toBe('true');
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
    await page.reload();
    await page.waitForSelector('#mroot [data-testid="tab-bar"]');
    await tab('graph');
    expect(await page.$$('#mroot [data-testid^="lane-"]')).not.toHaveLength(0);
    await mode('diagram');
    await page.reload();
    await page.waitForSelector('#mroot [data-testid="tab-bar"]');
    await tab('graph');
    await page.waitForSelector('#mroot [data-testid="graph-diagram"]');
  });

  // R: FR-764
  it('the last graph card is not covered by the tab bar', async () => {
    await mode('list');
    await page.evaluate(() => window.scrollTo(0, document.documentElement.scrollHeight));
    const { card, nav } = await page.evaluate(() => { const cs = [...document.querySelectorAll('#mroot [data-id]')]; return { card: cs[cs.length - 1].getBoundingClientRect().bottom, nav: document.querySelector('#mroot nav.tabs').getBoundingClientRect().top }; });
    expect(card).toBeLessThanOrEqual(nav);
  });

  // R: FR-764
  it('Spec lists collapsed sections and marks the empty ones amber and blocking', async () => {
    await tab('spec');
    const secs = await page.$$eval('#mroot details[data-testid^="spec-sec-"]', (ds) => ds.map((x) => ({ waiting: x.dataset.waiting === 'true', badge: x.querySelector('[data-role="blocking"]')?.textContent || '', color: getComputedStyle(x.querySelector('summary span')).color })));
    expect(secs.length).toBeGreaterThan(2);
    expect(secs.some((s) => s.waiting)).toBe(true);
    for (const s of secs.filter((x) => x.waiting)) { expect(s.badge).toBe('blocking'); expect(s.color).toBe('rgb(227, 167, 59)'); }
    await page.click('#mroot [data-testid="spec-expand"]');
    expect(await page.$$eval('#mroot main details', (ds) => ds.every((x) => x.open))).toBe(true);
    await page.click('#mroot [data-testid="spec-collapse"]');
    expect(await page.$$eval('#mroot main details', (ds) => ds.some((x) => x.open))).toBe(false);
  });

  // R: FR-776
  it('Wrap-up shows reviews, a run-a-review sheet, cuts to accept or reject, and Done refused with its reasons', async () => {
    await tab('wrap');
    expect(await page.$eval('#mroot [data-testid="review-security"]', (e) => e.textContent)).toMatch(/security/i);
    expect(await page.$eval('#mroot [data-testid="suggested"]', (e) => e.textContent)).toContain('The graph changed after the last cost review.');
    await page.click('#mroot [data-testid="review-menu-open"]');
    await page.waitForSelector('#mroot [data-testid="review-menu"]');
    expect(await page.$$eval('#mroot [data-testid="review-menu"] a[data-review]', (as) => as.length)).toBeGreaterThanOrEqual(4);
    await page.click('#mroot [data-testid="review-menu"] [data-testid="review-menu-close"]');
    expect(await page.$('#mroot [data-testid="review-menu"]')).toBeNull();
    expect(await page.$eval('#mroot [data-cut="cut-1"]', (e) => e.textContent)).toContain('Drop the second database.');
    await page.click('#mroot [data-cut="cut-1"] [data-cut-action="accept"]');
    await page.waitForFunction(() => document.querySelector('#mroot [data-cut="cut-1"] [data-role="cut-decision"]'));
    expect(loadState(repo.dir).proportionality.cuts[0].decision).toBe('accept');
    await page.click('#mroot [data-testid="done-button"]');
    await page.waitForSelector('#mroot [data-done-refused]');
    expect(await page.$eval('#mroot [data-done-refused]', (e) => e.textContent)).toMatch(/Not done yet/);
  });

  // R: FR-764
  it('every button, link and field in the main column and bars is at least 44px tall, on every tab', async () => {
    const small = [];
    for (const id of ['ask', 'graph', 'spec', 'wrap']) {
      await tab(id);
      small.push(...await page.$$eval('#mroot main button, #mroot main a, #mroot main input, #mroot main textarea, #mroot main select, #mroot .stick button, #mroot nav.tabs a', (els, t) => els.filter((e) => e.getBoundingClientRect().height < 43.5).map((e) => `${t}: ${e.tagName} ${(e.textContent || e.getAttribute('aria-label') || '').slice(0, 24)} ${Math.round(e.getBoundingClientRect().height)}`), id));
    }
    await tab('ask');
    await page.click('#mroot [data-testid="seg-rounds"]');
    small.push(...await page.$$eval('#mroot main button, #mroot main a, #mroot main summary', (els) => els.filter((e) => e.getBoundingClientRect().height < 43.5).map((e) => `rounds: ${e.tagName} ${Math.round(e.getBoundingClientRect().height)}`)));
    await page.click('#mroot [data-testid="seg-now"]');
    expect(small).toEqual([]);
  });

  // R: FR-764
  it('has no sideways scroll on any tab, and one page scroll with no inner scroller in the main column', async () => {
    for (const id of ['ask', 'graph', 'spec', 'wrap']) {
      await tab(id);
      expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth && document.body.scrollWidth <= innerWidth), id).toBe(true);
      expect(await page.$$eval('#mroot main *', (els) => els.filter((e) => ['auto', 'scroll'].includes(getComputedStyle(e).overflowY) && e.scrollHeight > e.clientHeight + 1).length), id).toBe(0);
    }
  });

  // R: FR-764
  it('stages come from the links: a loop does not hide a box and an unlinked box is still shown', () => {
    expect(stagesOf([{ id: 'a' }, { id: 'b' }, { id: 'c' }, { id: 'z' }], [['a', 'b'], ['b', 'c'], ['c', 'a']]).map((s) => s.ids)).toEqual([['a', 'z'], ['b'], ['c']]);
    expect(stagesOf([], [])).toEqual([]);
  });
});

describe('desktop is unchanged at 1280px', () => {
  // R: FR-764
  it('builds no phone page: no tabs, the three columns are there', async () => {
    const wide = await (await browser.newContext({ viewport: { width: 1280, height: 900 } })).newPage();
    await wide.goto(d.url);
    await wide.waitForSelector('[data-card]');
    expect(await wide.$('#mroot')).toBeNull();
    expect(await wide.$('nav.tabs')).toBeNull();
    expect(await wide.$('[data-testid="tab-bar"]')).toBeNull();
    expect(await wide.$eval('#root', (e) => getComputedStyle(e).display)).not.toBe('none');
    const ys = await wide.evaluate(() => ['Questions', 'Architecture and stack', 'Written spec'].map((l) => document.querySelector(`section[aria-label="${l}"]`).getBoundingClientRect().y));
    expect(Math.abs(ys[0] - ys[1])).toBeLessThan(2);
    expect(ys[2]).toBeGreaterThan(0); // the third column wraps at 1280 on the desktop page exactly as it did before
    await wide.close();
  });

  // R: FR-764
  it('growing the phone window past the breakpoint removes the tabs, shrinking brings them back', async () => {
    await page.setViewportSize({ width: 1280, height: 900 });
    await page.waitForFunction(() => !document.querySelector('#mroot'));
    await page.setViewportSize({ width: 390, height: 844 });
    await page.waitForSelector('#mroot nav.tabs');
  });
});
