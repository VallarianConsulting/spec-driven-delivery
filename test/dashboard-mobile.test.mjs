import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { writeFileSync } from 'node:fs';
import { launchBrowser } from './helpers/browser.mjs';
import { startDashboard } from '../src/dashboard/server.mjs';
import { stagesOf } from '../src/dashboard/view.mjs';
import { startSpec } from '../src/discover/v2.mjs';
import { saveState, loadState } from '../src/discover/store.mjs';
import { syncShapes } from '../src/discover/shapes.mjs';
import { makeRepo, req, authed } from './helpers/dash-fixture.mjs';
import { expectMinSize } from './helpers/min-size.mjs';

// T-750..T-753, spec 017: the phone layout of the reference page. At 390x844 it is the same page as the desktop in one column, with the page links in a
// bottom bar and the Answer / Spec / Graph switch taking you to each card. Proven by reading the DOM, never a screenshot. Red first.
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
  browser = await launchBrowser();
  page = await (await browser.newContext({ viewport: { width: 390, height: 844 }, hasTouch: true })).newPage();
  await page.goto(d.url);
  await page.waitForSelector('[data-testid="card-graph"]');
}, 60000);
afterAll(async () => { await browser?.close(); await d?.close(); });

const post = async (path, body) => (await req(d.port, { method: 'POST', path, headers: authed(d), body })).json();
const show = (sel) => page.$eval(sel, (e) => e.scrollIntoView({ block: 'center' }));
const CARD = { ask: 'card-answer', graph: 'card-graph', spec: 'card-spec', wrap: 'card-reviews' };
const tab = async (id) => { // the switch takes you to a card; Wrap-up is the reviews card
  if (id !== 'wrap') await page.$eval(`[data-testid="dtab-${{ ask: 'answer', graph: 'graph', spec: 'spec' }[id]}"]`, (b) => b.click());
  else await show('[data-testid="card-reviews"]');
  await page.waitForFunction((t) => { const r = document.querySelector(`[data-testid="${t}"]`).getBoundingClientRect(); return r.bottom > 0 && r.top < innerHeight; }, CARD[id]);
};
const mode = async (m) => { // 'list' opens the boxes-by-stage list; 'diagram' is the picture, always there
  await tab('graph');
  const open = await page.$eval('[data-testid="graph-stages"]', (d) => d.open);
  if ((m === 'list') !== open) await page.$eval('[data-testid="graph-stages"] summary', (x) => x.click());
  await page.waitForFunction(() => { const c = document.querySelector('canvas[data-converge]'); return !c || getComputedStyle(c).display === 'none'; }); // the boxes settle after an answer changed the graph
  await page.waitForSelector(m === 'list' ? '[data-testid^="lane-"]' : '[data-testid="graph-diagram"]');
  await show(m === 'list' ? '[data-testid^="lane-"]' : '[data-testid="diagram-frame"]');
};

describe('phone layout at 390x844', () => {
  // R: FR-764
  it('has the page links in a bottom bar and the Answer / Spec / Graph switch, and each button of the switch takes you to its card', async () => {
    expect(await page.$$eval('nav.tabbar a', (as) => as.map((a) => a.textContent))).toEqual(['Library', 'Spec', 'Connections']);
    const nav = await page.$eval('nav.tabbar', (n) => { const r = n.getBoundingClientRect(); return { bottom: r.bottom, h: r.height, pos: getComputedStyle(n).position }; });
    expect(nav).toMatchObject({ pos: 'fixed', bottom: 844 });
    expect(nav.h).toBeGreaterThanOrEqual(52);
    expect(await page.$('#mroot')).toBeNull(); // one page, not a second phone page
    expect(await page.$eval('#root', (e) => getComputedStyle(e).display)).not.toBe('none');
    for (const id of ['graph', 'spec', 'ask']) {
      await tab(id);
      expect(await page.$eval(`[data-testid="dtab-${{ ask: 'answer', graph: 'graph', spec: 'spec' }[id]}"]`, (a) => a.getAttribute('aria-pressed'))).toBe('true');
      expect(await page.$$('main')).toHaveLength(1);
    }
  });

  // R: FR-770
  it('the answer card shows the stakes question first, with its options, and the stakes selector sits in the page head', async () => {
    await tab('ask');
    expect(await page.$eval('[data-testid="question-text"]', (e) => e.textContent)).toMatch(/at stake/i);
    expect(await page.$$eval('[data-option]', (os) => os.map((o) => o.dataset.option))).toEqual(expect.arrayContaining(['A', 'B', 'C']));
    expect(await page.$eval('[data-option][data-recommended="true"]', (o) => getComputedStyle(o).borderTopColor)).toBe('rgb(255, 255, 255)'); // Graphite: the chosen option is white
    expect(await page.$eval('[data-option][data-recommended="true"]', (o) => o.getAttribute('aria-checked'))).toBe('true');
    expect(await page.$$eval('.pagehead [data-role="stakes-select"] option', (os) => os.map((o) => o.value))).toEqual(expect.arrayContaining(['internal', 'customer', 'sensitive']));
    expect(await page.$('[data-testid="chat-input"]')).not.toBeNull();
    await page.selectOption('.pagehead [data-role="stakes-select"]', 'customer');
    await page.waitForFunction(() => document.querySelector('.pagehead [data-role="stakes-select"]').value === 'customer');
    const v = (await req(d.port, { path: '/api/view', headers: authed(d) })).json();
    expect(v.header.stakes).toBe('customer');
    // choosing an option highlights it, and Save answer is a 44px button that sends the highlighted one
    await tab('ask');
    const other = await page.$eval('[data-option][data-recommended="false"]', (o) => o.dataset.option);
    await page.$eval(`[data-option="${other}"]`, (o) => o.click());
    expect(await page.$eval(`[data-option="${other}"]`, (o) => o.getAttribute('aria-checked'))).toBe('true');
    expect(await page.$eval('[data-option][data-recommended="true"]', (o) => o.getAttribute('aria-checked'))).toBe('false');
    expect(await page.$eval('[data-testid="save-answer"]', (b) => [b.textContent, b.getBoundingClientRect().height])).toEqual(['Save answer', expect.any(Number)]);
    expectMinSize(await page.$eval('[data-testid="save-answer"]', (b) => b.getBoundingClientRect().height));
    await page.$eval('[data-option][data-recommended="true"]', (o) => o.click());
  });

  // R: FR-764
  it('the graph card lists the boxes in stages derived from the links, one row per box with in/out, kind and open count', async () => {
    await mode('list');
    const lanes = await page.$$eval('[data-testid^="lane-"]', (ls) => ls.map((l) => [...l.querySelectorAll('[data-id]')].map((n) => n.dataset.id)));
    expect(lanes).toEqual(stagesOf(COMPONENTS, EDGES).map((s) => s.ids));
    expect(lanes.length).toBeGreaterThan(3);
    const q = await page.$eval('[data-testid="node-queue"]', (n) => n.textContent);
    expect(q).toContain('← 2 in');
    expect(q).toContain('→ 1 out');
    expect(q).toContain('service');
    expect(await page.$eval('[data-testid="node-intake"] [data-role="open-count"]', (e) => e.dataset.open)).toBe('1');
    // the new box carries the green state chip (Graphite: --grn-soft text, --grn-dim border), the others the neutral one
    expect(await page.$eval('[data-testid="node-queue"] .st.ok', (n) => [getComputedStyle(n).color, getComputedStyle(n).borderTopColor])).toEqual(['rgb(167, 243, 208)', 'rgb(30, 107, 80)']);
    expect(await page.$('[data-testid="node-intake"] .st.ok')).toBeNull();
  });

  // R: FR-764
  it('tapping a box in the list opens its contract card in the graph card, with the kind picker', async () => {
    await mode('list');
    expect(await page.$('[data-role="piece-card"]')).toBeNull();
    await show('[data-testid="node-queue"]');
    await page.tap('[data-testid="node-queue"]');
    await page.waitForSelector('[data-role="piece-card"]');
    const txt = await page.$eval('[data-role="piece-card"]', (s) => s.textContent);
    expect(txt).toContain('Holds every job until the voice step is free.');
    expect(txt).toContain('jobs from intake');
    expectMinSize(await page.$eval('[data-testid="sheet-close"]', (b) => b.getBoundingClientRect().height));
    await page.selectOption('[data-role="kind-select"]', 'agent');
    await page.waitForFunction(() => document.querySelector('[data-testid="node-queue"] [data-role="kind-label"]')?.textContent === 'agent');
    const v = (await req(d.port, { path: '/api/view', headers: authed(d) })).json();
    expect(v.arch.components.find((c) => c.id === 'queue').kind).toBe('agent');
    await page.$eval('[data-testid="sheet-close"]', (b) => b.click());
    expect(await page.$('[data-role="piece-card"]')).toBeNull();
  });

  // R: FR-764 (T-755..T-758) the graph card is the same architecture picture the desktop draws, with the boxes-by-stage list folded under it
  it('the graph card opens on the diagram: the same boxes and links as the view, each with its kind and open-question badge, and the stage list folded', async () => {
    const fresh = await (await browser.newContext({ viewport: { width: 390, height: 844 }, hasTouch: true })).newPage();
    await fresh.goto(d.url);
    await fresh.waitForSelector('[data-testid="graph-diagram"]');
    expect(await fresh.$eval('[data-testid="graph-stages"]', (e) => e.open)).toBe(false);
    expect(await fresh.$$eval('[data-testid^="lane-"]', (l) => l.filter((e) => e.checkVisibility()).length)).toBe(0);
    const v = (await req(d.port, { path: '/api/view', headers: authed(d) })).json();
    expect(await fresh.$$eval('[data-testid="graph-diagram"] [data-card]', (cs) => cs.map((c) => c.dataset.card).sort())).toEqual(v.arch.components.map((c) => c.id).sort());
    expect(await fresh.$$eval('[data-testid="graph-diagram"] svg[data-edge]', (e) => e.length)).toBe(EDGES.length);
    for (const c of v.arch.components) {
      const t = await fresh.$eval(`[data-testid="graph-diagram"] [data-card="${c.id}"]`, (e) => ({ kind: e.dataset.kind, open: e.querySelector('[data-role="open-count"]')?.textContent }));
      expect(t.kind).toBe(c.kind);
      expect(t.open).toBe(String(c.open || 0));
    }
    await fresh.close();
  });

  // R: FR-764
  it('Diagram fits the phone width on open, scrolls nothing sideways, and keeps every box inside its own frame', async () => {
    await mode('diagram');
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth && document.body.scrollWidth <= innerWidth)).toBe(true);
    const r = await page.evaluate(() => {
      const f = document.querySelector('[data-testid="diagram-frame"]').getBoundingClientRect();
      const cs = [...document.querySelectorAll('[data-testid="graph-diagram"] [data-card]')].map((c) => c.getBoundingClientRect());
      return { f: { l: f.left, r: f.right, t: f.top, b: f.bottom }, inside: cs.every((c) => c.left >= f.left - 1 && c.right <= f.right + 1 && c.top >= f.top - 1 && c.bottom <= f.bottom + 1), vp: document.querySelector('[data-testid="diagram-frame"]').dataset };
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
    const small = await page.$$eval('[data-testid="graph-diagram"] [data-card]', (cs) => cs.map((c) => { const r = (c.querySelector('[data-role="hit"]') || c).getBoundingClientRect(); return { id: c.dataset.card, w: r.width, h: r.height }; }).filter((x) => x.h < 43.5 || x.w < 43.5));
    expect(small).toEqual([]);
    const btns = await page.$$eval('[data-testid="graph-fit"], [data-testid="diagram-zoom-in"], [data-testid="diagram-zoom-out"]', (bs) => bs.map((b) => b.getBoundingClientRect().height));
    expect(btns).toHaveLength(3);
    for (const h of btns) expectMinSize(h);
  });

  // R: FR-764
  it('tapping a box in the diagram opens the contract-card bottom sheet', async () => {
    await mode('diagram');
    expect(await page.$('[data-role="piece-card"]')).toBeNull();
    await page.tap('[data-card="queue"]');
    await page.waitForSelector('[data-role="piece-card"]');
    expect(await page.$eval('[data-role="piece-card"]', (s) => s.dataset.piece)).toBe('queue');
    expect(await page.$eval('[data-role="piece-card"]', (s) => s.textContent)).toContain('Holds every job until the voice step is free.');
    await page.click('[data-testid="sheet-close"]');
    expect(await page.$('[data-role="piece-card"]')).toBeNull();
  });

  // R: FR-764
  it('pinch zooms, drag pans without opening a sheet, a tap still works afterwards, and Fit resets', async () => {
    await mode('diagram');
    const cdp = await page.context().newCDPSession(page);
    const touch = (type, pts) => cdp.send('Input.dispatchTouchEvent', { type, touchPoints: pts.map(([x, y], id) => ({ x, y, id })) });
    const st = () => page.$eval('[data-testid="diagram-frame"]', (f) => ({ s: Number(f.dataset.scale), x: Number(f.dataset.tx), y: Number(f.dataset.ty) }));
    const fr = await page.$eval('[data-testid="diagram-frame"]', (f) => { const r = f.getBoundingClientRect(); return { cx: r.left + r.width / 2, cy: r.top + r.height / 2 }; });
    const s0 = await st();
    // pinch out
    await touch('touchStart', [[fr.cx - 30, fr.cy], [fr.cx + 30, fr.cy]]);
    for (let i = 1; i <= 6; i++) await touch('touchMove', [[fr.cx - 30 - i * 15, fr.cy], [fr.cx + 30 + i * 15, fr.cy]]);
    await touch('touchEnd', []);
    const s1 = await st();
    expect(s1.s).toBeGreaterThan(s0.s * 1.5);
    // boxes are bigger now, so the text is bigger on screen
    expect(await page.$eval('[data-card="queue"]', (c) => c.getBoundingClientRect().width)).toBeGreaterThan(200);
    // drag pans and never counts as a tap
    await touch('touchStart', [[fr.cx, fr.cy]]);
    for (let i = 1; i <= 6; i++) await touch('touchMove', [[fr.cx - i * 10, fr.cy - i * 14]]);
    await touch('touchEnd', []);
    const s2 = await st();
    expect(s2.s).toBeCloseTo(s1.s, 5);
    expect(Math.abs(s2.x - s1.x) + Math.abs(s2.y - s1.y)).toBeGreaterThan(40);
    expect(await page.$('[data-role="piece-card"]')).toBeNull();
    // a drag that starts on a box does not open it either
    const q = await page.$eval('[data-card="queue"]', (c) => { const r = c.getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + r.height / 2 }; });
    await touch('touchStart', [[q.x, q.y]]);
    for (let i = 1; i <= 5; i++) await touch('touchMove', [[q.x + i * 8, q.y]]);
    await touch('touchEnd', []);
    expect(await page.$('[data-role="piece-card"]')).toBeNull();
    // a tap on whichever box is visible now still opens its sheet
    const vis = await page.evaluate(() => { const f = document.querySelector('[data-testid="diagram-frame"]').getBoundingClientRect(); const c = [...document.querySelectorAll('[data-card]')].map((e) => ({ id: e.dataset.card, r: e.getBoundingClientRect() })).find((x) => { const cx = x.r.left + x.r.width / 2; const cy = x.r.top + x.r.height / 2; return cx > f.left + 10 && cx < f.right - 10 && cy > f.top + 10 && cy < f.bottom - 10; }); return c ? { id: c.id, x: c.r.left + c.r.width / 2, y: c.r.top + c.r.height / 2 } : null; });
    expect(vis).not.toBeNull();
    await page.touchscreen.tap(vis.x, vis.y);
    await page.waitForSelector('[data-role="piece-card"]');
    expect(await page.$eval('[data-role="piece-card"]', (s) => s.dataset.piece)).toBe(vis.id);
    await page.click('[data-testid="sheet-close"]');
    // the zoom survived the sheet opening and closing
    expect((await st()).s).toBeCloseTo(s1.s, 5);
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
    await page.click('[data-testid="graph-fit"]');
    const s3 = await st();
    expect(s3.s).toBeCloseTo(s0.s, 5);
    expect(s3.x).toBeCloseTo(s0.x, 3);
    expect(s3.y).toBeCloseTo(s0.y, 3);
    await page.click('[data-testid="diagram-zoom-in"]');
    expect((await st()).s).toBeGreaterThan(s0.s);
  });

  // R: FR-764
  it('the stage list opens and folds under the diagram, and the diagram is there either way', async () => {
    await mode('list');
    expect(await page.$$('[data-testid^="lane-"]')).not.toHaveLength(0);
    expect(await page.$('[data-testid="graph-diagram"]')).not.toBeNull();
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
    await page.reload();
    await page.waitForSelector('[data-testid="card-graph"]');
    expect(await page.$eval('[data-testid="graph-stages"]', (e) => e.open)).toBe(false);
    await mode('diagram');
    expect(await page.$eval('[data-testid="graph-stages"]', (e) => e.open)).toBe(false);
  });

  // R: FR-764
  it('the last card is not covered by the bottom bar', async () => {
    await page.evaluate(() => window.scrollTo(0, document.documentElement.scrollHeight));
    const { card, nav } = await page.evaluate(() => { const cs = [...document.querySelectorAll('.grid > .card')]; return { card: cs[cs.length - 1].getBoundingClientRect().bottom, nav: document.querySelector('nav.tabbar').getBoundingClientRect().top }; });
    expect(card).toBeLessThanOrEqual(nav);
  });

  // R: FR-764
  it('the written spec lists its sections as headings, and marks the empty ones as waiting on you', async () => {
    await tab('spec');
    const secs = await page.$$eval('[data-testid="card-spec"] h3[data-role="spec-section"]', (hs) => hs.map((h) => h.dataset.heading));
    expect(secs.length).toBeGreaterThan(2);
    const waiting = await page.$$eval('[data-testid="card-spec"] p[data-waiting]', (ps) => ps.map((p) => [p.textContent, getComputedStyle(p).color]));
    expect(waiting.length).toBeGreaterThan(0);
    for (const [t, color] of waiting) { expect(t).toMatch(/· waiting on you$/); expect(color).toBe('rgb(146, 146, 146)'); }
    expect(await page.$eval('[data-testid="card-spec"] [data-role="words"]', (e) => e.textContent)).toMatch(/\d+ words/);
    expect(await page.$eval('[data-testid="open-full-spec"]', (a) => [a.getAttribute('href'), a.getBoundingClientRect().height])).toEqual([expect.stringContaining('/api/report/spec.md'), expect.any(Number)]);
    expectMinSize(await page.$eval('[data-testid="open-full-spec"]', (a) => a.getBoundingClientRect().height));
  });

  // R: FR-776
  it('the reviews card shows the reviews run, the suggested one, a button per review, cuts to accept or reject, and Approve refused with its reasons', async () => {
    await tab('wrap');
    expect(await page.$eval('[data-testid="review-security"]', (e) => e.textContent)).toMatch(/security/i);
    expect(await page.$eval('[data-testid="suggested"]', (e) => e.textContent)).toContain('The graph changed after the last cost review.');
    expect(await page.$$eval('[data-role="review-menu"] button[data-review]', (as) => as.length)).toBeGreaterThanOrEqual(4);
    expect(await page.$eval('[data-cut="cut-1"]', (e) => e.textContent)).toContain('Drop the second database.');
    await show('[data-cut="cut-1"]');
    await page.click('[data-cut="cut-1"] [data-cut-action="accept"]');
    await page.waitForFunction(() => document.querySelector('[data-cut="cut-1"] [data-role="cut-decision"]'));
    expect(loadState(repo.dir).proportionality.cuts[0].decision).toBe('accept');
    expect(await page.$eval('[data-testid="approve-spec"]', (b) => b.getAttribute('aria-disabled'))).toBe('true'); // open questions are left
    await page.$eval('[data-testid="approve-spec"]', (b) => b.click());
    await page.waitForSelector('[data-done-refused]');
    expect(await page.$eval('[data-done-refused]', (e) => e.textContent)).toMatch(/Not done yet/);
  });

  // R: FR-764
  it('every button, link and field on the page is at least 44px tall at 390px (the diagram art aside)', async () => {
    await page.$eval('[data-testid="graph-stages"] summary', (x) => { if (!x.parentElement.open) x.click(); });
    const small = await page.$$eval('button, a[href], input, textarea, select, summary', (els) => els.filter((e) => !e.closest('[data-role="diagram"]') && e.getBoundingClientRect().width && e.getBoundingClientRect().height < 43.5).map((e) => `${e.tagName} ${(e.textContent || e.getAttribute('aria-label') || '').slice(0, 24)} ${Math.round(e.getBoundingClientRect().height)}`));
    expect(small).toEqual([]);
  });

  // R: FR-764
  it('has no sideways scroll, and one page scroll with no inner scroller but the chat log', async () => {
    await page.reload(); await page.waitForSelector('[data-testid="card-graph"]');
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth && document.body.scrollWidth <= innerWidth)).toBe(true);
    expect(await page.$$eval('main *', (els) => els.filter((e) => ['auto', 'scroll'].includes(getComputedStyle(e).overflowY) && e.scrollHeight > e.clientHeight + 1 && !e.matches('[data-role="chat-log"]')).length)).toBe(0);
  });

  // R: FR-764
  it('stages come from the links: a loop does not hide a box and an unlinked box is still shown', () => {
    expect(stagesOf([{ id: 'a' }, { id: 'b' }, { id: 'c' }, { id: 'z' }], [['a', 'b'], ['b', 'c'], ['c', 'a']]).map((s) => s.ids)).toEqual([['a', 'z'], ['b'], ['c']]);
    expect(stagesOf([], [])).toEqual([]);
  });
});

describe('desktop builds no phone bar at 1280px', () => {
  // R: FR-764
  it('is the same page: no bottom bar, the answer beside the written spec, and the graph below', async () => {
    const wide = await (await browser.newContext({ viewport: { width: 1280, height: 900 } })).newPage();
    await wide.goto(d.url);
    await wide.waitForSelector('[data-card]');
    expect(await wide.$('#mroot')).toBeNull();
    expect(await wide.$eval('nav.tabbar', (n) => getComputedStyle(n).display)).toBe('none');
    expect(await wide.$eval('#root', (e) => getComputedStyle(e).display)).not.toBe('none');
    const r = await wide.evaluate(() => ['card-answer', 'card-spec', 'card-graph'].map((t) => { const e = document.querySelector(`[data-testid="${t}"]`).getBoundingClientRect(); return { x: e.x, y: e.y, b: e.bottom }; }));
    expect(Math.abs(r[0].y - r[1].y)).toBeLessThan(2); // the reference grid: the answer beside the spec
    expect(r[0].x).toBeLessThan(r[1].x);
    expect(r[2].y).toBeGreaterThanOrEqual(Math.max(r[0].b, r[1].b) - 1);
    await wide.close();
  });

  // R: FR-764
  it('growing the phone window past the breakpoint takes the bottom bar away, shrinking brings it back', async () => {
    await page.setViewportSize({ width: 1280, height: 900 });
    await page.waitForFunction(() => getComputedStyle(document.querySelector('nav.tabbar')).display === 'none');
    await page.setViewportSize({ width: 390, height: 844 });
    await page.waitForFunction(() => getComputedStyle(document.querySelector('nav.tabbar')).display !== 'none');
  });
});
