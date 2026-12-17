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
    await tab('graph');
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

  // R: FR-764
  it('the last graph card is not covered by the tab bar', async () => {
    await tab('graph');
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
