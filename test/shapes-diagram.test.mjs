import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { writeFileSync } from 'node:fs';
import { launchBrowser } from './helpers/browser.mjs';
import { startDashboard } from '../src/dashboard/server.mjs';
import { saveState, loadState } from '../src/discover/store.mjs';
import { syncShapes } from '../src/discover/shapes.mjs';
import { SYSTEM_PROMPTS } from '../src/discover/model.mjs';
import { validateArch } from '../src/dashboard/arch.mjs';
import { deriveShort, validShort } from '../src/discover/short.mjs';
import { makeRepo } from './helpers/dash-fixture.mjs';
import { expectMinSize } from './helpers/min-size.mjs';

// T-765..T-769 (FR-764, Eric 2026-12-17): each box is drawn as its kind's shape with a one or two word label;
// the full name, kind, why and tech stack open on tap. Proven by reading the DOM, never a screenshot. Red first.
const KINDS = ['agent', 'service', 'database', 'file_store', 'queue', 'outside_service', 'browser', 'schedule', 'person', 'screen', 'unknown'];
// T-764 (FR-764, Eric 2026-12-17 "Sounds good"): SHAPE = what it is (5 true geometric families), COLOUR = state (new green, existing grey, open>0 amber).
const FAMILY = { agent: 'circle', person: 'circle', service: 'square', screen: 'square', browser: 'square', database: 'hexagon', file_store: 'hexagon', outside_service: 'diamond', queue: 'triangle', schedule: 'triangle', unknown: 'square' };
const POINTS = { hexagon: 6, diamond: 4, triangle: 3 };
const OPEN_KINDS = ['agent', 'database', 'queue', 'service'];
const LONG = (k) => `the ${k.replace('_', ' ')} that handles the whole long pipeline service`;
const COMPONENTS = KINDS.map((k) => ({ id: `b-${k.replace('_', '-')}`, label: LONG(k), kind: k, why: `why ${k}`, new: k === 'agent' || k === 'person', external: k === 'outside_service' }));
const EDGES = COMPONENTS.slice(1).map((c, i) => [COMPONENTS[i].id, c.id]);
const words = (s) => s.trim().split(/\s+/).filter(Boolean);

let browser; let d; let repo;
beforeAll(async () => {
  repo = makeRepo();
  writeFileSync(`${repo.dir}/arch.json`, JSON.stringify({ components: COMPONENTS, edges: EDGES }));
  saveState(repo.dir, syncShapes(loadState(repo.dir), COMPONENTS.filter((c) => OPEN_KINDS.includes(c.kind))));
  d = await startDashboard({ root: repo.root, specDir: repo.dir, as: 'Eric', config: {}, env: {}, model: null });
  browser = await launchBrowser();
}, 60000);
afterAll(async () => { await browser?.close(); await d?.close(); });

describe('short labels (FR-764)', () => {
  // R: FR-764
  it('the arch-draft prompt asks for a short field of at most 2 words and about 16 characters, Title Case', () => {
    expect(SYSTEM_PROMPTS['arch-draft']).toMatch(/"short"/);
    expect(SYSTEM_PROMPTS['arch-draft']).toMatch(/2 words/);
    expect(SYSTEM_PROMPTS['arch-draft']).toMatch(/16/);
    expect(SYSTEM_PROMPTS['arch-draft']).toMatch(/Title Case/);
  });

  // R: FR-764
  it('validateArch keeps a valid short and drops an invalid one', () => {
    const mk = (short) => validateArch({ components: [{ id: 'a', label: 'recorder service', kind: 'service', short }], edges: [] }).components[0].short;
    expect(mk('Recorder')).toBe('Recorder');
    expect(mk('Job Queue')).toBe('Job Queue');
    expect(mk('the recorder service')).toBeNull();
    expect(mk('A very long label here')).toBeNull();
    expect(mk('Recorderrecorderrecorder')).toBeNull();
    expect(mk('recorder')).toBeNull();
    expect(mk(7)).toBeNull();
    expect(validShort('Review Page')).toBe(true);
    expect(validShort('review page')).toBe(false);
  });

  // R: FR-764
  it('derives a 1-2 word short from a long label by dropping filler words', () => {
    expect(deriveShort('demo-builder service')).toBe('Demo-Builder');
    expect(deriveShort('headed browser host')).toBe('Headed Browser');
    expect(deriveShort('google workspace (gmail/docs)')).toBe('Google Workspace');
    expect(deriveShort('lorne posting queue')).toBe('Posting Queue');
    expect(deriveShort('the recorder service')).toBe('Recorder');
    for (const l of ['github demo recipe repo', 'a really very long component name indeed', 'x'.repeat(40), 'service']) {
      const s = deriveShort(l);
      expect(words(s).length).toBeGreaterThan(0);
      expect(words(s).length).toBeLessThanOrEqual(2);
      expect(s.length).toBeLessThanOrEqual(16);
    }
  });
});

const open = async (w, h, touch) => {
  const page = await (await browser.newContext({ viewport: { width: w, height: h }, hasTouch: !!touch })).newPage();
  await page.goto(d.url);
  await page.waitForSelector('[data-card]');
  return page;
};

for (const [w, h, touch, scope] of [[1280, 900, false, ''], [390, 844, true, '']]) {
  describe(`diagram shapes at ${w}`, () => {
    // R: FR-764
    it('draws each kind as its family geometry (circle, rect, 6/4/3-point polygon) with a short label of at most 2 words', async () => {
      const page = await open(w, h, touch);
      const got = await page.$$eval(`${scope}[data-card]`, (cs) => cs.map((c) => {
        const s = c.querySelector('svg[data-role="shape"]');
        const g = s && s.querySelector('[data-part="geometry"]');
        const r = (c.querySelector('[data-role="hit"]') || s)?.getBoundingClientRect(); // phone: the pannable diagram is scaled to fit, so the tap target is the 44px hit area
        return { kind: c.dataset.kind, family: s?.dataset.family, tag: g?.tagName, pts: g?.tagName === 'polygon' ? g.getAttribute('points').trim().split(/\s+/).length : 0, dashed: !!g?.getAttribute('stroke-dasharray'),
          label: c.querySelector('[data-role="short-label"]')?.textContent, text: c.textContent, open: c.querySelector('[data-role="open-count"]')?.textContent, side: Math.min(r?.width || 0, r?.height || 0) };
      }));
      expect(got.map((g) => g.kind).sort()).toEqual([...KINDS].sort());
      for (const g of got) {
        const fam = FAMILY[g.kind];
        expect(g.family).toBe(fam);
        if (fam === 'circle') expect(g.tag).toBe('circle');
        else if (fam === 'square') expect(g.tag).toBe('rect');
        else { expect(g.tag).toBe('polygon'); expect(g.pts).toBe(POINTS[fam]); }
        expect(g.dashed).toBe(g.kind === 'unknown');
        expectMinSize(g.side);
        expect(words(g.label).length).toBeGreaterThan(0);
        expect(words(g.label).length).toBeLessThanOrEqual(2);
        expect(g.label.length).toBeLessThanOrEqual(16);
        expect(g.text).not.toContain('whole long');
        expect(g.open).toBeDefined();
      }
      expect(await page.$$(`${scope}[data-card] [data-role="kind-label"]`)).toHaveLength(0);
      await page.context().close();
    });

    // R: FR-764
    it('colours by state: new is green, existing is grey, and any open question makes it white (Graphite: state is the stroke, never a hue but green)', async () => {
      const page = await open(w, h, touch);
      const got = await page.$$eval(`${scope}[data-card]`, (cs) => cs.map((c) => {
        const g = c.querySelector('svg[data-role="shape"] [data-part="geometry"]');
        return { kind: c.dataset.kind, isNew: c.dataset.new === 'true', open: Number(c.dataset.open), state: c.dataset.state, stroke: g ? getComputedStyle(g).stroke : '', fill: g ? getComputedStyle(g).fill : '' };
      }));
      const COLOUR = { new: 'rgb(52, 211, 153)', existing: 'rgb(111, 111, 111)', open: 'rgb(255, 255, 255)' }; // Graphite: --grn, --rule4, --fg
      const FILL = { new: 'rgba(52, 211, 153, 0.18)', existing: 'rgb(14, 14, 14)', open: 'rgba(255, 255, 255, 0.07)' }; // --grn-a18, --panel, --cy-a07
      for (const g of got) {
        const want = g.open > 0 ? 'open' : (g.isNew ? 'new' : 'existing');
        expect(g.state).toBe(want);
        expect(g.stroke).toBe(COLOUR[want]);
        expect(g.fill).toBe(FILL[want]);
      }
      expect(new Set(got.map((g) => g.state))).toEqual(new Set(['new', 'existing', 'open']));
      expect(got.find((g) => g.kind === 'agent')).toMatchObject({ isNew: true, state: 'open' });
      await page.context().close();
    });

    // R: FR-764
    it('shows a legend under the graph with exactly 5 shapes and 3 colours', async () => {
      const page = await open(w, h, touch);
      const lg = await page.$eval(`${scope}[data-role="legend"]`, (e) => ({
        shapes: [...e.querySelectorAll('[data-role="legend-shape"]')].map((x) => [x.dataset.family, x.textContent.trim().length > 0]),
        colours: [...e.querySelectorAll('[data-role="legend-colour"]')].map((x) => [x.dataset.state, x.textContent.trim().length > 0]) }));
      expect(lg.shapes.map((x) => x[0])).toEqual(['circle', 'square', 'hexagon', 'diamond', 'triangle']);
      expect(lg.colours.map((x) => x[0])).toEqual(['new', 'existing', 'open']);
      expect([...lg.shapes, ...lg.colours].every((x) => x[1])).toBe(true);
      await page.context().close();
    });

    // R: FR-764
    it('uses the derived short label for an arch.json that has no short field', async () => {
      const page = await open(w, h, touch);
      expect(await page.$eval(`${scope}[data-card="b-queue"] [data-role="short-label"]`, (e) => e.textContent)).toBe('Long Pipeline');
      await page.context().close();
    });

    // R: FR-764
    it('tapping a box opens the sheet titled with the full name', async () => {
      const page = await open(w, h, touch);
      const id = 'b-database';
      if (touch) await page.tap(`${scope}[data-card="${id}"]`); else await page.click(`[data-card="${id}"]`);
      const sel = '[data-role="piece-card"] [data-role="sheet-title"]';
      await page.waitForSelector(sel);
      expect(await page.$eval(sel, (e) => e.textContent)).toBe(LONG('database'));
      expect(await page.$eval('[data-role="piece-card"]', (e) => e.textContent)).toContain('why database');
      await page.context().close();
    });
  });
}
