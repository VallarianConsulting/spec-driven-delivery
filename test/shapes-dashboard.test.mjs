import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { writeFileSync } from 'node:fs';
import { chromium } from 'playwright';
import { startDashboard } from '../src/dashboard/server.mjs';
import { saveState, loadState } from '../src/discover/store.mjs';
import { syncShapes } from '../src/discover/shapes.mjs';
import { makeRepo, req, authed } from './helpers/dash-fixture.mjs';

// T-736 (FR-764): each box on the dashboard graph shows its kind as a shape and a text label, and an open-question count;
// changing the kind re-opens the checklist. Proven by reading the DOM and the JSON, never a screenshot. Red first.
const COMPONENTS = [{ id: 'triage', label: 'triage agent', kind: 'agent', new: true }, { id: 'db', label: 'orders db', kind: 'database' }];
let browser; let d; let repo; let page;
beforeAll(async () => {
  repo = makeRepo();
  writeFileSync(`${repo.dir}/arch.json`, JSON.stringify({ components: COMPONENTS, edges: [['triage', 'db']] }));
  saveState(repo.dir, syncShapes(loadState(repo.dir), COMPONENTS));
  d = await startDashboard({ root: repo.root, specDir: repo.dir, as: 'Eric', config: {}, env: {}, model: null });
  browser = await chromium.launch();
  page = await (await browser.newContext({ viewport: { width: 1600, height: 1100 } })).newPage();
  await page.goto(d.url);
  await page.waitForSelector('[data-card]');
}, 60000);
afterAll(async () => { await browser?.close(); await d?.close(); });

const view = async () => (await req(d.port, { path: '/api/view', headers: authed(d) })).json();
const post = async (path, body) => (await req(d.port, { method: 'POST', path, headers: authed(d), body })).json();
const count = (id) => page.$eval(`[data-card="${id}"] [data-role="open-count"]`, (e) => e.textContent);

describe('kind and open count on each box (FR-764)', () => {
  // R: FR-764
  it('the view carries each box\'s kind, shape and open-question count', async () => {
    const v = await view();
    const t = v.arch.components.find((c) => c.id === 'triage');
    expect(t).toMatchObject({ kind: 'agent', kindLabel: 'agent', shape: 'leaf', open: 1 });
    expect(v.arch.components.find((c) => c.id === 'db')).toMatchObject({ kind: 'database', shape: 'cylinder', open: 6 });
    expect(v.kinds.map((k) => k.kind)).toEqual(expect.arrayContaining(['agent', 'service', 'unknown']));
  });

  // R: FR-764
  it('draws each kind as its own svg outline and the open count on the box (FR-764, Eric 2026-12-17: shapes, not kind labels)', async () => {
    expect(await page.$eval('[data-card="triage"] svg[data-role="shape"]', (e) => e.dataset.kind)).toBe('agent');
    expect(await page.$eval('[data-card="db"] svg[data-role="shape"]', (e) => e.dataset.kind)).toBe('database');
    expect(await count('triage')).toBe('1');
    expect(await count('db')).toBe('6');
    const outline = (id) => page.$eval(`[data-card="${id}"] svg`, (e) => [...e.children].map((c) => c.tagName + (c.getAttribute('d') || '')).join('|'));
    expect(await outline('triage')).not.toBe(await outline('db'));
    expect(await page.$eval('[data-card="triage"]', (e) => e.dataset.shape)).toBe('leaf');
  });

  // R: FR-764
  it('changing the kind in the picker re-opens the checklist for the new kind', async () => {
    await post('/api/answer', { qid: 'shape:triage:agent:source', input: 'A' });
    await page.waitForFunction(() => document.querySelector('[data-card="triage"] [data-role="open-count"]')?.textContent === '8');
    expect(await count('triage')).toBe('8');
    await page.click('[data-card="triage"]');
    await page.selectOption('[data-role="kind-select"]', 'service');
    await page.waitForFunction(() => document.querySelector('[data-card="triage"] [data-role="open-count"]')?.textContent === '4');
    const v = await view();
    expect(v.arch.components.find((c) => c.id === 'triage')).toMatchObject({ kind: 'service', open: 4 });
    expect(Object.keys(loadState(repo.dir).answers).filter((k) => k.startsWith('shape:triage:'))).toEqual([]);
  });

  // R: FR-764
  it('POST /api/kind refuses an unknown kind and an unknown box', async () => {
    expect((await req(d.port, { method: 'POST', path: '/api/kind', headers: authed(d), body: { id: 'triage', kind: 'robot' } })).status).toBe(400);
    expect((await req(d.port, { method: 'POST', path: '/api/kind', headers: authed(d), body: { id: 'nope', kind: 'agent' } })).status).toBe(400);
  });
});
