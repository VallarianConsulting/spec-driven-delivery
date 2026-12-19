import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { launchBrowser } from './helpers/browser.mjs';
import { mkdtempSync, rmSync, realpathSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { startDashboard } from '../src/dashboard/server.mjs';
import { makeRepo } from './helpers/dash-fixture.mjs';
import { startAuth } from './helpers/auth-fixture.mjs';
import { AccessList } from '../src/auth/access.mjs';
import { Sessions } from '../src/auth/sessions.mjs';

// Spec 014: the field, proven in a real browser from the DOM and the computed styles (no screenshot).
const KEY = ['mk', 'page', 'key', 'eight', 'c33e'].join('-');
const KEY2 = ['mk', 'page', 'key', 'nine', 'd44f'].join('-');
let browser; let d; let repo; let state;
beforeAll(async () => {
  browser = await launchBrowser();
  repo = makeRepo(); state = realpathSync(mkdtempSync(join(tmpdir(), 'mkp-state-')));
  d = await startDashboard({ root: repo.root, specDir: repo.dir, as: 'Eric', config: {}, env: { XDG_STATE_HOME: state }, model: null });
}, 60000);
afterAll(async () => { await browser?.close(); await d?.close(); rmSync(repo.root, { recursive: true, force: true }); rmSync(state, { recursive: true, force: true }); });
const open = async (viewport) => { const ctx = await browser.newContext(viewport ? { viewport } : {}); const page = await ctx.newPage(); await page.goto(`http://127.0.0.1:${d.port}/connections?t=${d.token}`); await page.waitForSelector('[data-model-key] .state'); return { ctx, page }; };
const state_ = (page) => page.textContent('[data-model-key] .state');

describe('the field on the Connections view of the local dashboard (spec 014 FR-1303)', () => {
  // R: FR-1303
  it('starts empty, saves a key, then shows only "Model key saved (ends …xxxx)" with Replace and Remove, and the key is nowhere in the page', async () => {
    const { ctx, page } = await open();
    expect(await state_(page)).toBe('No model key saved');
    await page.selectOption('[data-model-key] select', 'openrouter');
    await page.fill('[data-model-key] input[type=text]', 'vendor/some-model');
    expect(await page.getAttribute('[data-model-key] input[type=password]', 'autocomplete')).toBe('off');
    await page.fill('[data-model-key] input[type=password]', KEY);
    await page.click('[data-model-key] button:has-text("Save")');
    await page.waitForFunction(() => /Model key saved/.test(document.querySelector('[data-model-key] .state').textContent));
    expect(await state_(page)).toBe(`Model key saved (ends …${KEY.slice(-4)})`);
    expect(await page.isVisible('[data-model-key] button:has-text("Replace")')).toBe(true);
    expect(await page.isVisible('[data-model-key] button:has-text("Remove")')).toBe(true);
    const everything = await page.evaluate(() => `${document.documentElement.outerHTML}\n${[...document.querySelectorAll('input,select,textarea')].map((e) => e.value).join('\n')}\n${JSON.stringify([localStorage, sessionStorage])}`);
    expect(everything).not.toContain(KEY);
    expect(everything).not.toContain(KEY.slice(0, -4));
    await page.reload(); await page.waitForSelector('[data-model-key] .state');
    expect(await state_(page)).toBe(`Model key saved (ends …${KEY.slice(-4)})`);
    await ctx.close();
  });
  // R: FR-1303
  it('Replace shows the form again and a new key changes the last four; Remove goes back to empty, and a wrong key is refused with the reason and not shown', async () => {
    const { ctx, page } = await open();
    await page.click('[data-model-key] button:has-text("Replace")');
    await page.fill('[data-model-key] input[type=password]', 'short');
    await page.click('[data-model-key] button:has-text("Save")');
    await page.waitForFunction(() => /at least 12/.test(document.querySelector('[data-model-key] [role=status]').textContent));
    await page.fill('[data-model-key] input[type=password]', KEY2);
    await page.click('[data-model-key] button:has-text("Save")');
    await page.waitForFunction((t) => document.querySelector('[data-model-key] .state').textContent.includes(t), `…${KEY2.slice(-4)}`);
    await page.click('[data-model-key] button:has-text("Remove")');
    await page.waitForFunction(() => /No model key saved/.test(document.querySelector('[data-model-key] .state').textContent));
    expect(await page.content()).not.toContain(KEY2);
    await ctx.close();
  });
  // R: FR-1303
  it('a key shorter than twenty characters is saved but shows no last four: "Model key saved" and the provider only', async () => {
    const { ctx, page } = await open();
    await page.selectOption('[data-model-key] select', 'anthropic');
    await page.fill('[data-model-key] input[type=password]', 'q'.repeat(15));
    await page.click('[data-model-key] button:has-text("Save")');
    await page.waitForFunction(() => /^Model key saved/.test(document.querySelector('[data-model-key] .state').textContent));
    expect(await state_(page)).toBe('Model key saved');
    expect(await page.textContent('[data-model-key] dl')).toContain('Anthropic');
    expect(await page.content()).not.toContain('qqqqqqqqqqqqqqq');
    await page.click('[data-model-key] button:has-text("Remove")');
    await ctx.close();
  });
  // R: FR-1304
  it('choosing Anthropic hides the model name (Fable is the default); choosing OpenRouter asks for it', async () => {
    const { ctx, page } = await open();
    await page.selectOption('[data-model-key] select', 'anthropic');
    expect(await page.isHidden('[data-model-key] input[type=text]')).toBe(true);
    await page.selectOption('[data-model-key] select', 'openrouter');
    expect(await page.isVisible('[data-model-key] input[type=text]')).toBe(true);
    expect(await page.getAttribute('[data-model-key] input[type=text]', 'placeholder')).toMatch(/OpenRouter lists it/);
    await ctx.close();
  });
});

describe('it looks like the rest of the Connections view and works on a phone (spec 014 FR-1308)', () => {
  // R: FR-1308
  it('uses the view\'s own card, tokens and fonts: the same card styles as a connection card, no new style sheet', async () => {
    const { ctx, page } = await open();
    const css = (sel) => page.$eval(sel, (e) => { const c = getComputedStyle(e); return { bg: c.backgroundColor, bd: c.borderTopColor, radius: c.borderTopLeftRadius, pad: c.paddingTop, font: c.fontFamily }; });
    await page.waitForSelector('#list .card');
    expect(await css('[data-model-key]')).toEqual(await css('#list .card'));
    expect(await page.$$eval('style', (s) => s.length)).toBe(1); // only the page's own
    expect(await page.$$eval('link[rel=stylesheet]', (s) => s.length)).toBe(0);
    expect(await page.$eval('[data-model-key] .name', (e) => getComputedStyle(e).fontWeight)).toBe(await page.$eval('#list .name', (e) => getComputedStyle(e).fontWeight));
    expect(await page.$eval('[data-model-key] button', (e) => getComputedStyle(e).fontFamily)).toMatch(/Inter/);
    await ctx.close();
  });
  // R: FR-1308
  it('at phone width there is no sideways scroll and every control is at least 44px tall', async () => {
    const { ctx, page } = await open({ width: 390, height: 844 });
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth)).toBe(true);
    const small = await page.$$eval('[data-model-key] button, [data-model-key] input, [data-model-key] select', (els) => els.filter((e) => !e.hidden).map((e) => [e.tagName, Math.round(e.getBoundingClientRect().height)]).filter(([, h]) => h < 44));
    expect(small).toEqual([]);
    await ctx.close();
  });
});

describe('it is on the local page only (spec 014 FR-1300)', () => {
  // R: FR-1300
  it('the local Connections page loads the script; the public page, signed in, does not, and the script is a 404 there', async () => {
    const a = await startAuth(); 
    try {
      await new AccessList(a.dir, { now: () => a.clock.t }).allow('ada');
      const ada = (await new Sessions(a.dir, { now: () => a.clock.t }).create({ login: 'ada', id: 1 })).value;
      expect((await a.local('/connections')).text).toContain('/modelkey.js');
      const pubPage = await a.pub('/connections', { session: ada });
      expect(pubPage.status).toBe(200);
      expect(pubPage.text).toContain('connections.js');
      expect(pubPage.text).not.toContain('modelkey.js');
      expect((await a.pub('/modelkey.js', { session: ada })).status).toBe(404);
    } finally { await a.close(); }
  });
});
