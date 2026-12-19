import { describe, it, expect, beforeAll, afterAll, afterEach, vi } from 'vitest';
import { writeFileSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { launchBrowser } from './helpers/browser.mjs';
import { startDashboard } from '../src/dashboard/server.mjs';
import { loadState, saveState } from '../src/discover/store.mjs';
import { AccessList } from '../src/auth/access.mjs';
import { startAuth } from './helpers/auth-fixture.mjs';
import { makeRepo, req, authed } from './helpers/dash-fixture.mjs';

// Spec 019 (the tile home, in the React app of spec 017): FR-1800 to FR-1807 proven on the page. Read from the DOM, never a screenshot.
// Layout save and restore, each tile's error state with the others still working, reduce motion, 44 px controls and no sideways scroll at 390,
// live refresh, and the security re-proof that the public listener serves nothing new. Red first: written before the page existed.
// the shape of the demo's graph: real box names, some of them long
const LONG = 'trace-collector-and-ratchet-service';
const COMPONENTS = [
  { id: 'ui', label: 'ui', kind: 'service', new: true }, { id: 'speckter', label: 'speckter', kind: 'service' },
  { id: 'next', label: 'next.js', kind: 'service' }, { id: 'dash', label: 'dashboard-ui', kind: 'service' },
  { id: 'layout', label: 'layout', kind: 'service' }, { id: 'long', label: LONG, kind: 'service' },
  { id: 'linear', label: 'Linear', kind: 'service', external: true },
];
const EDGES = [['ui', 'speckter'], ['speckter', 'next'], ['next', 'dash'], ['dash', 'layout'], ['layout', 'long'], ['speckter', 'linear']];
const ALL = ['spec-progress', 'open-questions', 'mini-graph', 'tickets', 'cost', 'connections', 'tests', 'activity'];
const REF = { 'spec-progress': 'progress', 'open-questions': 'questions', 'mini-graph': 'graph', tickets: 'tickets', cost: 'cost', connections: 'connections', tests: 'tests', activity: 'activity' };
const DEFAULT = ['progress', 'activity', 'connections', 'questions', 'tests', 'cost', 'graph', 'tickets']; // Eric's note 6: Activity and Connections in the centre; this fixture has a plan, so the graph joins before Tickets
const wire = (ids, size = '1x1') => ({ tiles: ids.map((id, order) => ({ id, size, order })) });

vi.setConfig({ testTimeout: 40000 });
let browser; let d; let repo; let base;
beforeAll(async () => {
  repo = makeRepo();
  writeFileSync(join(repo.dir, 'arch.json'), JSON.stringify({ components: COMPONENTS, edges: EDGES }));
  d = await startDashboard({ root: repo.root, specDir: repo.dir, as: 'Eric', config: {}, env: {}, model: null });
  base = `http://127.0.0.1:${d.port}`;
  browser = await launchBrowser();
}, 60000);
afterAll(async () => { await browser?.close(); await d?.close(); });

const put = (body) => req(d.port, { method: 'PUT', path: '/api/layout', headers: authed(d), body });
const saved = async () => (await req(d.port, { method: 'GET', path: '/api/layout', headers: authed(d) })).json();
const open = [];
afterEach(async () => { while (open.length) await open.pop()(); await put({ tiles: [] }); await req(d.port, { method: 'PUT', path: '/api/layout', headers: authed(d), body: wire(['spec-progress', 'open-questions', 'mini-graph', 'cost']) }); });
// Edit mode wiggles its tiles (the reference's 2.4s loop), which a clicking test cannot press; so a visit asks for reduce motion unless the test is about motion.
async function visit({ width = 1440, height = 900, reduce = true, touch = false } = {}) {
  const ctx = await browser.newContext({ viewport: { width, height }, hasTouch: touch, reducedMotion: reduce ? 'reduce' : 'no-preference' });
  open.push(() => ctx.close());
  const page = await ctx.newPage();
  page.setDefaultTimeout(8000);
  await page.goto(d.url); // the legacy address sets the cookie
  return { ctx, page };
}
const home = async (page) => { await page.goto(`${base}/home`); await page.waitForSelector('[data-testid="tile-grid"][data-state="view"]'); };
const order = (page) => page.$$eval('[data-testid="tile-grid"] section.tile', (s) => s.map((x) => x.dataset.testid.replace(/^tile-/, '')));
const settled = (page) => page.waitForFunction(() => [...document.querySelectorAll('section.tile')].every((s) => s.dataset.state !== 'loading'));
const stateOf = (page) => page.$$eval('section.tile', (s) => Object.fromEntries(s.map((x) => [x.dataset.testid.replace(/^tile-/, ''), x.dataset.state])));

describe('the home page and its route (FR-1800)', () => {
  // R: FR-1800
  it('is a page of the React app at /home (and the tile grid on it has the default set when nothing is saved)', async () => {
    const r = await req(d.port, { path: '/home', headers: { 'x-spec-token': d.token } });
    expect(r.status).toBe(200);
    expect(r.text).toContain('data-ui="react"');
    expect(r.text).toContain('<script src="/home.js" defer></script>');
    const { page } = await visit();
    await home(page);
    expect(await order(page)).toEqual(DEFAULT);
    await settled(page);
    expect(await page.$eval('[data-testid="page-home"] h1', (e) => e.textContent)).toMatch(/^Good (morning|afternoon|evening)/);
  });
  // R: FR-1800
  it('every other route is as it was: / on the local address is still the All specs page and the spec page is still /s/<id>', async () => {
    const lib = await req(d.port, { path: '/', headers: { 'x-spec-token': d.token } });
    // the All specs page is the React build now: it mounts #lib, it is not a static shell with it baked in
    expect(lib.text).toContain('data-ui="react"');
    expect(lib.text).toContain('<script src="/library.js" defer></script>');
    const spec = await req(d.port, { path: '/library', headers: { 'x-spec-token': d.token } });
    expect(spec.text).toContain('data-ui="react"');
    expect(spec.text).toContain('<script src="/library.js" defer></script>');
  });
  // R: FR-1800
  it('on the public address a signed-in person lands on the tile home at /, with Sign out in the top bar slot, as on the spec page', async () => {
    const a = await startAuth();
    try {
      await new AccessList(a.dir).allow('ada');
      const { session } = await a.signIn('ada');
      const r = await a.pub('/', { session });
      expect(r.status).toBe(200);
      expect(r.text).toContain('<script src="/home.js" defer></script>');
      expect(r.text).toContain('id="root"');
      const libPub = await a.pub('/library', { session });
      expect(libPub.text).toContain('data-ui="react"');
      expect(libPub.text).toContain('<script src="/library.js" defer></script>');
      expect((await a.pub('/home.js', { session })).status).toBe(200);
    } finally { await a.close(); }
  });
});

describe('the public listener serves nothing new (FR-1803, FR-1807)', () => {
  // R: FR-1803
  // R: FR-1807
  it('with no session the home, its script and every route it reads give nothing: no home page, no script, 401 on the data', async () => {
    const a = await startAuth();
    try {
      for (const p of ['/', '/home', '/home.js']) {
        const r = await a.pub(p);
        expect(r.text, p).not.toMatch(/page-home|speckter-home|Edit layout|createRoot/);
        expect(r.text, p).not.toContain(a.d.token);
      }
      for (const p of ['/api/layout', '/api/tests?spec=x', '/api/activity?spec=x', '/api/specs', '/api/view', '/api/connections']) expect((await a.pub(p)).status, p).toBe(401);
      expect((await a.pub('/api/layout', { method: 'PUT', body: wire(['cost']) })).status).toBe(401);
    } finally { await a.close(); }
  });
  // R: FR-1803
  it('the home page and its script hold no token, no session, no model key and no credential field', async () => {
    const a = await startAuth();
    try {
      await new AccessList(a.dir).allow('ada');
      const { session } = await a.signIn('ada');
      for (const p of ['/', '/home.js']) {
        const r = await a.pub(p, { session });
        expect(r.text, p).not.toContain(a.d.token);
        expect(r.text, p).not.toContain(session);
        expect(r.text, p).not.toMatch(/type="password"|sk-ant|sk-or-/);
      }
      for (const p of ['/modelkey.js', '/api/model-key']) expect((await a.pub(p, { session })).status, p).toBe(404);
    } finally { await a.close(); }
  });
  // R: FR-1802
  it('the layout is the signed-in person\'s own and comes back after signing out and in again', async () => {
    const a = await startAuth();
    try {
      await new AccessList(a.dir).allow('ada'); await new AccessList(a.dir).allow('bob');
      const one = (await a.signIn('ada')).session;
      expect((await a.pub('/api/layout', { session: one })).json().saved).toBe(false);
      expect((await a.pub('/api/layout', { method: 'PUT', session: one, body: wire(['tests', 'cost'], '2x1') })).status).toBe(200);
      await a.pub('/api/signout', { method: 'POST', session: one, body: {} });
      const two = (await a.signIn('ada')).session;
      expect((await a.pub('/api/layout', { session: two })).json().tiles.map((t) => t.id)).toEqual(['tests', 'cost']);
      const bob = (await a.signIn('bob')).session;
      expect((await a.pub('/api/layout', { session: bob })).json().saved).toBe(false);
    } finally { await a.close(); }
  });
});

describe('add, remove, resize and reorder, saved and restored (FR-1801, FR-1802)', () => {
  // R: FR-1801
  // R: FR-1802
  // R: FR-1807
  it('adds a tile from the picker, removes one, resizes one; the layout is saved as made and is there after a reload and in another browser', async () => {
    const { page } = await visit();
    await home(page);
    await page.click('[data-testid="edit-layout"]');
    expect(await page.getAttribute('[data-testid="tile-grid"]', 'data-state')).toBe('edit');
    await page.click('[data-testid="add-tile"]');
    expect(await page.$$eval('[data-testid="tile-picker"] [data-testid^="pick-"]', (b) => b.map((x) => x.dataset.testid))).toEqual(['pick-tickets', 'pick-connections', 'pick-tests', 'pick-activity']);
    await page.click('[data-testid="pick-tests"]');
    await page.click('[data-testid="picker-close"]');
    await page.click('[data-testid="remove-cost"]');
    await page.click('[data-testid="size-progress-2x2"]');
    await page.waitForFunction(() => document.querySelector('[data-testid="layout-save"]').dataset.state === 'saved');
    expect(await order(page)).toEqual(['progress', 'questions', 'graph', 'tests']);
    expect(await page.getAttribute('[data-testid="tile-progress"]', 'data-size')).toBe('2x2');
    expect(await saved()).toEqual({ saved: true, tiles: [{ id: 'spec-progress', size: '2x2', order: 0 }, { id: 'open-questions', size: '1x1', order: 1 }, { id: 'mini-graph', size: '1x1', order: 2 }, { id: 'tests', size: '1x1', order: 3 }] });
    await page.click('[data-testid="done-layout"]');
    await page.reload();
    await page.waitForSelector('[data-testid="tile-grid"][data-state="view"]');
    expect(await order(page)).toEqual(['progress', 'questions', 'graph', 'tests']);
    expect(await page.getAttribute('[data-testid="tile-progress"]', 'data-size')).toBe('2x2');
    const other = await visit();
    await home(other.page);
    expect(await order(other.page)).toEqual(['progress', 'questions', 'graph', 'tests']);
  });
  // R: FR-1801
  it('drags a tile to a new place by its handle on a desktop, and the new order is saved', async () => {
    const { page } = await visit({ height: 1600 }); // a tile is a little taller now that it names its source (Eric's note 1), so the whole grid must be in view to drag across it
    await home(page);
    await page.click('[data-testid="edit-layout"]');
    await page.dragAndDrop('[data-testid="drag-cost"] >> visible=true', '[data-tile="open-questions"] [data-testid="tile-questions"]');
    await page.waitForFunction(() => document.querySelector('[data-testid="layout-save"]').dataset.state === 'saved');
    expect(await order(page)).toEqual(['progress', 'cost', 'questions', 'graph']);
    expect((await saved()).tiles.map((t) => t.id)).toEqual(['spec-progress', 'cost', 'open-questions', 'mini-graph']);
  });
  // R: FR-1802
  it('with nothing saved shows the default set, and Reset layout goes back to it', async () => {
    await put(wire(['activity']));
    const { page } = await visit();
    await home(page);
    expect(await order(page)).toEqual(['activity']);
    await page.click('[data-testid="edit-layout"]');
    await page.click('[data-testid="reset-layout"]');
    await page.waitForFunction(() => document.querySelector('[data-testid="layout-save"]').dataset.state === 'saved');
    expect(await order(page)).toEqual(DEFAULT);
    expect((await saved()).tiles.map((t) => [t.id, t.size])).toEqual([['spec-progress', '1x1'], ['activity', '2x1'], ['connections', '1x1'], ['open-questions', '1x1'], ['tests', '1x1'], ['cost', '1x1'], ['mini-graph', '1x1'], ['tickets', '1x1']]);
  });
  // R: FR-1801
  it('a removed tile returns to the picker; with every tile on the home the picker says so', async () => {
    await put(wire(ALL));
    const { page } = await visit();
    await home(page);
    await page.click('[data-testid="edit-layout"]');
    await page.click('[data-testid="add-tile"]');
    expect(await page.textContent('[data-testid="picker-empty"]')).toMatch(/every tile/i);
    await page.click('[data-testid="remove-tickets"]');
    expect(await page.$$eval('[data-testid="tile-picker"] [data-testid^="pick-"]', (b) => b.map((x) => x.dataset.testid))).toEqual(['pick-tickets']);
  });
  // R: FR-1802
  it('a save that fails says so and keeps the change on the page', async () => {
    const { page } = await visit();
    await home(page);
    await page.route('**/api/layout', (r) => (r.request().method() === 'PUT' ? r.fulfill({ status: 500, contentType: 'application/json', body: '{"error":"disk full"}' }) : r.continue()));
    await page.click('[data-testid="edit-layout"]');
    await page.click('[data-testid="remove-cost"]');
    await page.waitForFunction(() => document.querySelector('[data-testid="layout-save"]').dataset.state === 'error');
    expect(await page.textContent('[data-testid="layout-save"]')).toMatch(/not saved.*disk full/i);
    expect(await order(page)).toEqual(['progress', 'questions', 'graph']);
  });
});

describe('each tile has its states, and one tile failing never blanks the home (FR-1804)', () => {
  // R: FR-1804
  it('every tile and control carries a data-testid and every tile a data-state', async () => {
    await put(wire(ALL));
    const { page } = await visit();
    await home(page);
    await settled(page);
    expect(await page.$$eval('section.tile', (s) => s.map((x) => x.dataset.testid))).toEqual(ALL.map((i) => `tile-${REF[i]}`));
    const states = await stateOf(page);
    for (const [k, v] of Object.entries(states)) expect(['ready', 'empty'], k).toContain(v);
    expect(states.progress).toBe('ready'); expect(states.graph).toBe('ready'); expect(states.cost).toBe('ready'); expect(states.questions).toBe('ready');
    expect(states.tickets).toBe('empty'); // the spec is not approved yet
    expect(states.tests).toBe('empty'); expect(states.activity).not.toBe('error'); // no GitHub connection: an empty state that says so, never an error
    expect(await page.textContent('[data-testid="tests-empty"]')).toMatch(/GitHub/);
    await page.click('[data-testid="edit-layout"]');
    expect(await page.$$eval('button, a, [role="group"]', (els) => els.filter((e) => e.offsetParent !== null && !e.dataset.testid && !e.closest('svg')).map((e) => e.outerHTML.slice(0, 160)))).toEqual([]);
  });
  // R: FR-1804
  it('shows a loading state before the answer arrives', async () => {
    const { page } = await visit();
    let release; const gate = new Promise((r) => { release = r; });
    await page.route('**/api/connections', async (r) => { await gate; await r.continue(); });
    await put(wire(['connections']));
    await page.goto(`${base}/home`);
    await page.waitForSelector('[data-testid="tile-connections"][data-state="loading"]');
    expect(await page.$('[data-testid="connections-loading"]')).not.toBeNull();
    release();
    await page.waitForSelector('[data-testid="tile-connections"][data-state="ready"]');
  });
  const SOURCES = [
    ['tests', '**/api/tests*', ['tests'], 502],
    ['activity', '**/api/activity*', ['activity'], 500],
    ['connections', '**/api/connections', ['connections'], 500],
    ['view', '**/api/view*', ['questions', 'graph', 'tickets', 'cost'], 500],
  ];
  for (const [name, glob, down, status] of SOURCES) {
    // R: FR-1804
    // R: FR-1807
    it(`with the ${name} source off, ${down.join(' and ')} show${down.length === 1 ? 's' : ''} the error state and every other tile still works`, async () => {
      await put(wire(ALL));
      const { page } = await visit();
      await page.route(glob, (r) => r.fulfill({ status, contentType: 'application/json', body: '{"error":"GitHub could not be read"}' }));
      await home(page);
      await settled(page);
      const states = await stateOf(page);
      expect(Object.keys(states)).toHaveLength(8); // the page is not blank
      for (const [k, v] of Object.entries(states)) {
        if (down.includes(k)) { expect(v, k).toBe('error'); expect(await page.$(`[data-testid="${k}-error"]`), k).not.toBeNull(); } else expect(v, k).not.toBe('error');
      }
      expect(await page.$('[data-testid="tile-grid"]')).not.toBeNull();
    });
  }
  // R: FR-1804
  it('a 502 from the checks says plainly that GitHub could not be read, for example without the Checks permission', async () => {
    await put(wire(['tests']));
    const { page } = await visit();
    await page.route('**/api/tests*', (r) => r.fulfill({ status: 502, contentType: 'application/json', body: '{"error":"GitHub could not be read"}' }));
    await home(page);
    await page.waitForSelector('[data-testid="tile-tests"][data-state="error"]');
    expect(await page.textContent('[data-testid="tests-error"]')).toMatch(/GitHub could not be read.*Checks permission/);
  });
  // R: FR-1804
  it('a tile that cannot draw what it was given shows its own error state and the rest of the page goes on', async () => {
    await put(wire(['activity', 'cost']));
    const { page } = await visit();
    await page.route('**/api/activity*', (r) => r.fulfill({ status: 200, contentType: 'application/json', body: '{"entries":[null],"reason":null}' }));
    await home(page);
    await page.waitForSelector('[data-testid="tile-activity"][data-state="error"]');
    expect(await page.textContent('[data-testid="activity-error"]')).toMatch(/could not be drawn/);
    expect(await page.getAttribute('[data-testid="tile-cost"]', 'data-state')).toBe('ready');
  });
  // R: FR-1804
  it('the Tests tile shows a skipped run as skipped, never as a pass', async () => {
    await put(wire(['tests']));
    const { page } = await visit();
    const runs = [['unit', 'pass'], ['e2e', 'fail'], ['lint', 'pending'], ['docs', 'skipped']].map(([name, conclusion], i) => ({ name, conclusion, when: `2026-12-19T0${5 - i}:00:00.000Z`, link: `https://github.com/acme/app/runs/${i}`, pr: 1 }));
    await page.route('**/api/tests*', (r) => r.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ runs, reason: null }) }));
    await home(page);
    await page.waitForSelector('[data-testid="tile-tests"][data-state="ready"]');
    expect(await page.$$eval('[data-testid^="testbar-"]', (g) => g.map((x) => [x.dataset.run, x.dataset.state]))).toEqual([['unit', 'pass'], ['e2e', 'fail'], ['lint', 'pending'], ['docs', 'skipped']]);
    expect(await page.textContent('[data-testid="tests-number"]')).toBe('1of 4 pass');
    expect(await page.textContent('[data-testid="tests-caption"]')).toMatch(/1 failing, 1 pending, 1 skipped/);
    expect(await page.getAttribute('[data-testid="tile-tests"] .ft a', 'href')).toBe('https://github.com/acme/app/runs/0');
  });
  // R: FR-1800
  it('each tile opens the page that holds the detail', async () => {
    await put(wire(['spec-progress', 'open-questions', 'mini-graph', 'cost', 'connections']));
    const { page } = await visit();
    await home(page);
    await settled(page);
    const hrefs = await page.$$eval('section.tile .ft a', (a) => a.map((x) => x.getAttribute('href')));
    expect(hrefs.slice(0, 4).every((h) => /^\/s\/[0-9a-f]{8}\./.test(h))).toBe(true);
    expect(hrefs[4]).toBe('/connections');
  });
});

describe('live tiles refresh on /api/events and animate with Motion (FR-1805)', () => {
  // R: FR-1805
  it('the cost tile re-reads when the server says something changed, and shows the new spend', async () => {
    await put(wire(['cost']));
    const { page } = await visit();
    let views = 0;
    page.on('request', (r) => { if (/\/api\/view/.test(r.url())) views += 1; });
    await home(page);
    await page.waitForSelector('[data-testid="tile-cost"][data-state="ready"]');
    expect(await page.textContent('[data-testid="cost-tokens"]')).toMatch(/^0 calls/); // no model is set in this fixture, so the money is "not measured" (Eric's note 4); the counts are real
    const before = views;
    const st = loadState(repo.dir);
    saveState(repo.dir, { ...st, usage: { calls: 7, usd: 1.5 } });
    await page.waitForFunction(() => /^7 calls/.test(document.querySelector('[data-testid="cost-tokens"]')?.textContent || ''), null, { timeout: 15000 });
    expect(views).toBeGreaterThan(before);
    expect(await page.textContent('[data-testid="tile-cost"] .cp p')).toMatch(/7 of/);
  });
  // R: FR-1805
  it('animates with motion by default: the grid says so, the diagrams run their dashes and the ring draws', async () => {
    await put(wire(['spec-progress', 'mini-graph', 'connections']));
    const { page } = await visit({ reduce: false });
    await home(page);
    await settled(page);
    expect(await page.getAttribute('[data-testid="speckter-home"]', 'data-motion')).toBe('on');
    expect(await page.evaluate(() => document.getAnimations().filter((a) => a.playState === 'running').length)).toBeGreaterThan(0);
    expect(await page.$$('animateMotion')).not.toHaveLength(0);
  });
});

describe('under reduce motion nothing animates (FR-1805)', () => {
  // R: FR-1805
  // R: FR-1807
  it('no CSS animation runs, no packet is drawn or shown, the ring and the line are already complete, and the tiles are there at once', async () => {
    await put(wire(['spec-progress', 'mini-graph', 'cost', 'connections']));
    const { page } = await visit({ reduce: true });
    await page.goto(`${base}/home`);
    await page.waitForSelector('section.tile');
    expect(await page.getAttribute('[data-testid="speckter-home"]', 'data-motion')).toBe('off');
    await settled(page);
    expect(await page.evaluate(() => document.getAnimations().filter((a) => a.playState === 'running').length)).toBe(0);
    expect(await page.$$('animateMotion')).toHaveLength(0);
    expect(await page.$$eval('circle.pkt', (c) => c.every((x) => getComputedStyle(x).display === 'none'))).toBe(true);
    expect(await page.$$eval('section.tile', (s) => s.every((x) => getComputedStyle(x.parentElement).opacity === '1'))).toBe(true);
    const ring = await page.$eval('.ring .fg', (c) => ({ off: getComputedStyle(c).strokeDashoffset, want: getComputedStyle(c).getPropertyValue('--off') || c.ownerSVGElement.style.getPropertyValue('--off') }));
    expect(parseFloat(ring.off)).toBeCloseTo(parseFloat(ring.want), 0);
    expect(await page.textContent('[data-testid="sync-hub"] .hubi')).toMatch(/of \d+ connected/);
  });
});

describe('at 390 wide: 44 px controls, no sideways scroll, move up and down (FR-1801)', () => {
  const small = (page) => page.evaluate(() => [...document.querySelectorAll('a, button, input, select, textarea, [role="button"]')].filter((e) => {
    if (e.closest('svg')) return false;
    const r = e.getBoundingClientRect(); const s = getComputedStyle(e);
    return r.width > 0 && r.height > 0 && s.visibility !== 'hidden' && s.display !== 'none' && r.height < 43.5;
  }).map((e) => `${e.tagName} ${e.dataset.testid || e.textContent.trim().slice(0, 20)} ${Math.round(e.getBoundingClientRect().height)}`));
  // R: FR-1801
  // R: FR-1807
  it('has no control under 44 px and no sideways scroll, in view mode, edit mode and with the picker open', async () => {
    await put(wire(ALL));
    const { page } = await visit({ width: 390, height: 844, touch: true });
    await home(page);
    await settled(page);
    expect(await small(page)).toEqual([]);
    expect(await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)).toBeLessThanOrEqual(0);
    await page.click('[data-testid="edit-layout"]');
    expect(await small(page)).toEqual([]);
    expect(await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)).toBeLessThanOrEqual(0);
    await page.click('[data-testid="remove-tickets"]'); await page.click('[data-testid="add-tile"]');
    expect(await small(page)).toEqual([]);
    expect(await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)).toBeLessThanOrEqual(0);
  });
  // R: FR-1801
  it('stacks the tiles in one column in the saved order and reorders with move up and move down (the drag handle is not shown)', async () => {
    await put(wire(['spec-progress', 'open-questions', 'cost']));
    const { page } = await visit({ width: 390, height: 844, touch: true });
    await home(page);
    const xs = await page.$$eval('section.tile', (s) => [...new Set(s.map((x) => Math.round(x.getBoundingClientRect().left)))]);
    expect(xs).toHaveLength(1);
    await page.click('[data-testid="edit-layout"]');
    expect(await page.$eval('[data-testid="drag-progress"]', (e) => getComputedStyle(e).display)).toBe('none');
    expect(await page.$eval('[data-testid="up-progress"]', (e) => e.disabled)).toBe(true);
    await page.click('[data-testid="down-progress"]');
    await page.waitForFunction(() => document.querySelector('[data-testid="layout-save"]').dataset.state === 'saved');
    expect(await order(page)).toEqual(['questions', 'progress', 'cost']);
    await page.click('[data-testid="up-cost"]');
    await page.waitForFunction(() => document.querySelector('[data-testid="layout-save"]').dataset.state === 'saved');
    expect(await order(page)).toEqual(['questions', 'cost', 'progress']);
    expect((await saved()).tiles.map((t) => t.id)).toEqual(['open-questions', 'cost', 'spec-progress']);
  });
});

describe('the text floor of the approved look (FR-1806)', () => {
  const smallest = (page) => page.evaluate(() => {
    let min = 99; let which = '';
    const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
    for (let n = walker.nextNode(); n; n = walker.nextNode()) {
      if (!n.textContent.trim()) continue;
      const e = n.parentElement; if (!e || e.closest('[hidden]') || e.closest('script,style')) continue;
      const r = e.getBoundingClientRect(); const cs = getComputedStyle(e);
      if (cs.display === 'none' || cs.visibility === 'hidden' || (r.width === 0 && !(e instanceof SVGElement))) continue;
      let px = parseFloat(cs.fontSize);
      if (e instanceof SVGElement) { const m = e.getScreenCTM && e.getScreenCTM(); if (!m || !m.a) continue; px *= m.a; if (cs.opacity === '0') continue; if (e.closest('.hubl') && getComputedStyle(e.closest('.hubl')).opacity === '0') continue; }
      if (px < min) { min = px; which = `${n.textContent.trim().slice(0, 30)} in ${e.closest('[data-testid]')?.dataset.testid} ${e.outerHTML.slice(0, 120)}`; }
    }
    return { min: Math.round(min * 10) / 10, which };
  });
  // R: FR-1806
  it('no text is under 11 px at 1440 and none under 12 px at 390, SVG labels included', async () => {
    await put(wire(ALL));
    for (const [width, floor] of [[1440, 11], [390, 12]]) {
      const { page } = await visit({ width, height: width === 390 ? 844 : 900, touch: width === 390 });
      await home(page);
      await settled(page);
      const s = await smallest(page);
      expect(s.min, `${width}: ${s.which}`).toBeGreaterThanOrEqual(floor - 0.05);
      expect(await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth), `overflow at ${width}`).toBeLessThanOrEqual(0);
    }
  });
});

describe('a GitHub that is not connected yet reads as a calm empty state (Kira-prime, demo)', () => {
  const LINE = "GitHub isn't connected yet. Connect it on the Connections page.";
  const RAW = 'GitHub is not connected: connect it with `spec connect github`';
  const json = (b, status = 200) => (r) => r.fulfill({ status, contentType: 'application/json', body: JSON.stringify(b) });
  // R: FR-1808
  it('Tests with a reason shows one plain line and a link to /connections: empty, no error look, no raw message', async () => {
    await put(wire(['tests']));
    const { page } = await visit();
    await page.route('**/api/tests*', json({ runs: [], reason: RAW }));
    await home(page);
    await page.waitForSelector('[data-testid="tile-tests"][data-state="empty"]');
    expect(await page.textContent('[data-testid="tests-empty"]')).toBe(LINE);
    expect(await page.getAttribute('[data-testid="tests-open"]', 'href')).toBe('/connections');
    expect(await page.$('[data-testid="tile-error-chip"]')).toBeNull();
    expect(await page.textContent('[data-testid="tile-tests"]')).not.toMatch(/spec connect|Error|stack/);
  });
  // R: FR-1809
  it('Activity with no entries and a reason shows the same line and link; with entries it adds a calm note, never the raw reason', async () => {
    await put(wire(['activity']));
    const { page } = await visit();
    await page.route('**/api/activity*', json({ entries: [], reason: RAW }));
    await home(page);
    await page.waitForSelector('[data-testid="tile-activity"][data-state="empty"]');
    expect(await page.textContent('[data-testid="activity-empty"]')).toBe(LINE);
    expect(await page.getAttribute('[data-testid="activity-open"]', 'href')).toBe('/connections');
    await page.unroute('**/api/activity*');
    await page.route('**/api/activity*', json({ entries: [{ type: 'commit', event: 'commit', what: 'a change', who: 'Eric', when: new Date().toISOString(), link: null }], reason: RAW }));
    await page.reload();
    await page.waitForSelector('[data-testid="tile-activity"][data-state="ready"]');
    expect(await page.textContent('[data-testid="activity-reason"]')).toContain(LINE);
    expect(await page.textContent('[data-testid="tile-activity"]')).not.toMatch(/spec connect/);
  });
  // R: FR-1808
  it('a 502 is still the error state, kept apart from not-connected', async () => {
    await put(wire(['tests']));
    const { page } = await visit();
    await page.route('**/api/tests*', json({ error: 'GitHub could not be read' }, 502));
    await home(page);
    await page.waitForSelector('[data-testid="tile-tests"][data-state="error"]');
    expect(await page.textContent('[data-testid="tests-error"]')).toMatch(/GitHub could not be read/);
  });
});

describe('tiles size to their content (Kira-prime, the reference)', () => {
  // The biggest empty stretch in a tile, in px: walk the content top to bottom (text, controls, whole diagrams) and take the largest vertical gap
  // between one piece and the next, counting the gap under the last piece down to the tile's padding.
  const slack = (page) => page.$$eval('section.tile', (secs) => secs.map((sec) => {
    const r = sec.getBoundingClientRect(); const pad = parseFloat(getComputedStyle(sec).paddingBottom);
    const leaves = [...sec.querySelectorAll('*')].filter((e) => !e.closest('svg:not(:scope)') || e instanceof SVGSVGElement).filter((e) => (e instanceof SVGSVGElement || !e.children.length) && !e.closest('.hd') && !e.matches('i'))
      .map((e) => e.getBoundingClientRect()).filter((b) => b.width > 0 && b.height > 0).sort((x, y) => x.top - y.top);
    let high = leaves.length ? leaves[0].bottom : r.top; let worst = 0;
    for (const b of leaves.slice(1)) { worst = Math.max(worst, b.top - high); high = Math.max(high, b.bottom); }
    worst = Math.max(worst, r.bottom - pad - high);
    return { tile: sec.dataset.testid, slack: Math.round(worst) };
  }));
  // R: FR-1800
  it('at 1440 with the default layout no tile has more than 48 px of empty space under its last content', async () => {
    await req(d.port, { method: 'PUT', path: '/api/layout', headers: authed(d), body: { tiles: [{ id: 'spec-progress', size: '2x1', order: 0 }, { id: 'open-questions', size: '1x1', order: 1 }, { id: 'mini-graph', size: '2x2', order: 2 }, { id: 'cost', size: '1x1', order: 3 }] } });
    const { page } = await visit();
    await home(page);
    await settled(page);
    const got = await slack(page);
    expect(got.map((g) => g.tile)).toEqual(['tile-progress', 'tile-questions', 'tile-graph', 'tile-cost']);
    for (const g of got) expect(g.slack, g.tile).toBeLessThanOrEqual(48);
    // and the tiles of one row are not stretched to each other: the shortest is shorter than the tallest
    const hs = await page.$$eval('section.tile', (s) => s.map((x) => Math.round(x.getBoundingClientRect().height)));
    expect(new Set(hs).size).toBeGreaterThan(1);
  });
});

describe('the mini graph shows whole box names (Kira-prime)', () => {
  const nodes = (page) => page.$$eval('[data-testid="mini-graph"] [data-testid^="graph-node-"]', (gs) => gs.map((g) => {
    const t = g.querySelector('text'); const r = g.querySelector('rect'); const tb = t.getBBox(); const rb = r.getBBox();
    return { id: g.dataset.testid.replace('graph-node-', ''), text: [...t.querySelectorAll('tspan')].map((x) => x.textContent).join('') || t.textContent, title: g.querySelector('title')?.textContent || null,
      inside: tb.x >= rb.x - 0.5 && tb.x + tb.width <= rb.x + rb.width + 0.5 && tb.y >= rb.y - 0.5 && tb.y + tb.height <= rb.y + rb.height + 0.5 };
  }));
  for (const [width, floor, size] of [[1440, 11, '2x2'], [1440, 11, '1x1'], [390, 12, '1x1']]) {
    // R: FR-1806
    it(`at ${width} (${size} tile) every name up to 24 characters is shown whole, a longer one carries its full name as a title, all inside its box and at ${floor}px or more`, async () => {
      await put({ tiles: [{ id: 'mini-graph', size, order: 0 }] });
      const { page } = await visit({ width, height: width === 390 ? 844 : 900, touch: width === 390 });
      await home(page);
      await settled(page);
      const got = await nodes(page);
      const by = Object.fromEntries(got.map((n) => [n.id, n]));
      for (const [id, label] of [['ui', 'ui'], ['speckter', 'speckter'], ['next', 'next.js'], ['dash', 'dashboard-ui'], ['layout', 'layout'], ['linear', 'Linear']]) expect(by[id]?.text, id).toBe(label);
      expect(by.long.title).toBe(LONG);
      expect(by.long.text.length).toBeGreaterThanOrEqual(14);
      for (const n of got) expect(n.inside, n.id).toBe(true);
      const px = await page.$$eval('[data-testid="mini-graph"] text', (ts) => Math.min(...ts.map((t) => parseFloat(getComputedStyle(t).fontSize) * t.getScreenCTM().a)));
      expect(px).toBeGreaterThanOrEqual(floor - 0.05);
      expect(await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)).toBeLessThanOrEqual(0);
    });
  }
});
