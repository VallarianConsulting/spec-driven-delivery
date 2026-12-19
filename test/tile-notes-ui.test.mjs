import { describe, it, expect, afterAll, vi } from 'vitest';
import { writeFileSync, renameSync } from 'node:fs';
import { join } from 'node:path';
import { launchBrowser } from './helpers/browser.mjs';
import { startDashboard } from '../src/dashboard/server.mjs';
import { loadState, saveState } from '../src/discover/store.mjs';
import { makeRepo, req, authed } from './helpers/dash-fixture.mjs';

// Task: T-1820. Eric's notes on the home tiles (2026-12-19), proven on the page: every tile names what it points at (1), the mini graph draws the
// spec's real boxes or says there is no plan (2), open questions read spec · question (3), cost is real math for the connected model (4),
// and the default order puts Activity and Connections in the centre (6). Read from the DOM, never a screenshot.
vi.setConfig({ testTimeout: 60000 });
const COMPONENTS = [{ id: 'ui', label: 'ui', kind: 'service', new: true }, { id: 'speckter', label: 'speckter', kind: 'service' }, { id: 'linear', label: 'Linear', kind: 'service', external: true }];
const EDGES = [['ui', 'speckter'], ['speckter', 'linear']];
const MITHRA = { provider: 'openai-compatible', base_url: 'http://mithra:8000/v1', name: 'deepseek-v4-flash-0731' };
const USAGE = { calls: 14, usd: 0.42, maxCall: 0.01, inTok: 120000, outTok: 30000 };

let browser; const closers = [];
afterAll(async () => { for (const c of closers.reverse()) await c(); await browser?.close(); });

async function boot({ config = {}, arch = true, usage = null, layout = null } = {}) {
  browser = browser || await launchBrowser();
  const made = makeRepo({ idea: 'per-spec repository' });
  const dir = join(made.root, 'specs', '020-per-spec-repository'); // a numbered spec, as the real library has them
  renameSync(made.dir, dir);
  const repo = { root: made.root, dir };
  if (arch) writeFileSync(join(repo.dir, 'arch.json'), JSON.stringify({ components: COMPONENTS, edges: EDGES }));
  if (usage) saveState(repo.dir, { ...loadState(repo.dir), usage });
  const d = await startDashboard({ root: repo.root, specDir: repo.dir, as: 'Eric', config: { evidence_repos: ['acme/app'], ...config }, env: {}, model: null });
  closers.push(() => d.close());
  if (layout) await req(d.port, { method: 'PUT', path: '/api/layout', headers: authed(d), body: { tiles: layout.map((id, order) => ({ id, size: '1x1', order })) } });
  return { d, repo };
}
async function visit(d, width = 1440) {
  const ctx = await browser.newContext({ viewport: { width, height: 900 }, reducedMotion: 'reduce' });
  closers.push(() => ctx.close());
  const page = await ctx.newPage();
  page.setDefaultTimeout(10000);
  await page.goto(d.url);
  await page.goto(`http://127.0.0.1:${d.port}/home`);
  await page.waitForSelector('[data-testid="tile-grid"][data-state="view"]');
  await page.waitForFunction(() => [...document.querySelectorAll('section.tile')].every((s) => s.dataset.state !== 'loading'));
  return page;
}
const text = (page, sel) => page.textContent(sel);
const ALL = ['spec-progress', 'open-questions', 'mini-graph', 'tickets', 'cost', 'connections', 'tests', 'activity'];

describe('note 1: every tile says what it is pointing at', () => {
  it('each tile has a caption naming its source: the spec, the repository, the connections, the model', async () => {
    const { d } = await boot({ config: { model: MITHRA }, usage: USAGE, layout: ALL });
    const page = await visit(d);
    const cap = async (ref) => (await text(page, `[data-testid="tile-${ref}"] [data-testid="source-${ref}"]`)).trim();
    for (const ref of ['progress', 'questions', 'graph', 'tickets']) expect(await cap(ref)).toMatch(/^Spec \d+ · \S/);
    expect(await cap('tests')).toMatch(/^acme\/app · PRs of spec \d+$/);
    expect(await cap('activity')).toMatch(/^acme\/app · PRs of spec \d+$/);
    const conns = (await (await req(d.port, { path: '/api/connections', headers: authed(d) })).json()).connections;
    expect(await cap('connections')).toBe(conns.map((c) => c.label || c.service).join(' · '));
    expect(await cap('cost')).toBe('deepseek-v4-flash-0731 · runs on mithra');
  });
  it('the caption is there in the empty state too (no GitHub connected)', async () => {
    const { d } = await boot({ layout: ['tests'] });
    const page = await visit(d);
    expect(await page.getAttribute('[data-testid="tile-tests"]', 'data-state')).toBe('empty');
    expect(await text(page, '[data-testid="source-tests"]')).toMatch(/^acme\/app · PRs of spec \d+$/);
  });
  it('the Tests tile says in plain words what the bars are', async () => {
    const { d } = await boot({ layout: ['tests'] });
    const page = await visit(d);
    expect(await text(page, '[data-testid="tile-tests"]')).toMatch(/Checks on this spec’s PRs|Checks on this spec's PRs/);
    expect(await text(page, '[data-testid="tile-tests"]')).not.toMatch(/per requirement/i);
  });
});

describe('note 2: the mini graph is the spec’s real plan or an empty state', () => {
  it('draws the real box names from the spec’s arch graph and says how many boxes and links', async () => {
    const { d } = await boot({ layout: ['mini-graph'] });
    const page = await visit(d);
    const names = await page.$$eval('[data-testid^="graph-node-"]', (n) => n.map((x) => x.textContent.trim()));
    expect(names.sort()).toEqual(['Linear', 'speckter', 'ui']);
    expect(await text(page, '[data-testid="tile-graph"]')).toMatch(/3 boxes, 2 links from spec \d+’s plan/);
    expect(await text(page, '[data-testid="source-graph"]')).toMatch(/^Spec \d+ · \S/);
  });
  it('with no plan it shows the empty state and draws nothing', async () => {
    const { d } = await boot({ arch: false, layout: ['mini-graph'] });
    const page = await visit(d);
    expect(await page.getAttribute('[data-testid="tile-graph"]', 'data-state')).toBe('empty');
    expect(await page.$$('[data-testid^="graph-node-"]')).toHaveLength(0);
    expect(await page.$$('svg.diagram')).toHaveLength(0);
    expect(await text(page, '[data-testid="graph-empty"]')).toMatch(/no plan yet/i);
  });
});

describe('note 3: open questions read spec · question', () => {
  it('each row names its spec, then the question', async () => {
    const { d } = await boot({ layout: ['open-questions'] });
    const page = await visit(d);
    const rows = await page.$$eval('[data-testid="questions-list"] [data-testid^="question-row-"]', (r) => r.map((x) => ({ spec: x.querySelector('[data-testid^="question-spec-"]')?.textContent.trim(), q: x.querySelector('[data-testid^="question-text-"]')?.textContent.trim() })));
    expect(rows.length).toBeGreaterThan(0);
    for (const r of rows) { expect(r.spec).toMatch(/^Spec \d+ · \S/); expect(r.q).toBeTruthy(); }
    expect(await text(page, '[data-testid="questions-list"]')).not.toMatch(/\d+ more (question|questions) in/);
  });
});

describe('note 4: the cost tile is real math for the connected model', () => {
  it('self-hosted: $0, the host, the token and call counts, and electricity not measured', async () => {
    const { d } = await boot({ config: { model: MITHRA }, usage: USAGE, layout: ['cost'] });
    const page = await visit(d);
    expect((await text(page, '[data-testid="cost-number"]')).replace(/\s+/g, ' ')).toMatch(/^\$0 self-hosted \(mithra\)/);
    const t = await text(page, '[data-testid="cost-tokens"]');
    expect(t).toMatch(/120,000 in/); expect(t).toMatch(/30,000 out/); expect(t).toMatch(/14 calls/);
    expect(await text(page, '[data-testid="cost-electricity"]')).toMatch(/electricity: not measured/);
  });
  it('a paid API with a configured price: the dollars are the tokens times the price', async () => {
    const api = { provider: 'openai-compatible', base_url: 'https://openrouter.ai/api/v1', name: 'vendor/model-x', price_in_per_mtok: 3, price_out_per_mtok: 15 };
    const { d } = await boot({ config: { model: api }, usage: USAGE, layout: ['cost'] });
    const page = await visit(d);
    expect(await text(page, '[data-testid="cost-number"]')).toMatch(/^\$0\.81/);
    expect(await text(page, '[data-testid="source-cost"]')).toBe('vendor/model-x · runs on openrouter.ai');
    expect(await text(page, '[data-testid="cost-tokens"]')).toMatch(/120,000 in/);
  });
  it('a paid API with no price says "not measured" and shows no dollar figure', async () => {
    const api = { provider: 'openai-compatible', base_url: 'https://openrouter.ai/api/v1', name: 'vendor/model-x' };
    const { d } = await boot({ config: { model: api }, usage: USAGE, layout: ['cost'] });
    const page = await visit(d);
    const n = (await text(page, '[data-testid="cost-number"]')).trim();
    expect(n).toMatch(/^cost: not measured/);
    expect(n).not.toMatch(/\$/);
  });
});

describe('note 6: the default layout', () => {
  it('with nothing saved the tiles come in the new order, and with a plan the mini graph joins before Tickets', async () => {
    const a = await boot({ arch: false });
    expect(await (await visit(a.d)).$$eval('section.tile', (s) => s.map((x) => x.dataset.testid.replace(/^tile-/, '')))).toEqual(['progress', 'activity', 'connections', 'questions', 'tests', 'cost', 'tickets']);
    const b = await boot({ arch: true });
    const page = await visit(b.d);
    expect(await page.$$eval('section.tile', (s) => s.map((x) => x.dataset.testid.replace(/^tile-/, '')))).toEqual(['progress', 'activity', 'connections', 'questions', 'tests', 'cost', 'graph', 'tickets']);
    expect(await page.getAttribute('[data-testid="tile-activity"]', 'data-size')).toBe('2x1');
  });
});

describe('look probes: the floor and the edge', () => {
  for (const [width, floor] of [[1440, 11], [390, 12]]) {
    it(`at ${width}: every source caption is at least ${floor}px, in muted ink, and nothing scrolls sideways`, async () => {
      const { d } = await boot({ config: { model: MITHRA }, usage: USAGE, layout: ALL });
      const page = await visit(d, width);
      const caps = await page.$$eval('[data-testid^="source-"]', (c) => c.map((x) => ({ id: x.dataset.testid, size: parseFloat(getComputedStyle(x).fontSize), color: getComputedStyle(x).color, fits: x.scrollWidth <= x.clientWidth + 1 })));
      expect(caps.length).toBe(8);
      for (const c of caps) { expect(c.size).toBeGreaterThanOrEqual(floor); expect(c.fits).toBe(true); }
      expect(new Set(caps.map((c) => c.color)).size).toBe(1);
      expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
    });
  }
});
