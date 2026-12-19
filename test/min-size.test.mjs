import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { launchBrowser } from './helpers/browser.mjs';
import { meetsMin, expectMinSize } from './helpers/min-size.mjs';

// T-1607: the 44 px check tolerates sub-pixel layout (43.99997) but a control that is really 43 px still fails.
describe('the 44 px helper', () => {
  it('passes 44, 43.99997 and 43.5, and fails 43, 43.49 and 40', () => {
    for (const ok of [44, 43.99997, 43.5, 48]) expect(meetsMin(ok), String(ok)).toBe(true);
    for (const bad of [43, 43.49, 40, 0]) expect(meetsMin(bad), String(bad)).toBe(false);
    expect(() => expectMinSize(43)).toThrow(/43px is under the 44px minimum/);
    expect(() => expectMinSize(43.99997)).not.toThrow();
  });
});

describe('the 44 px helper against real layout', () => {
  let browser; let page;
  beforeAll(async () => { browser = await launchBrowser(); page = await (await browser.newContext()).newPage(); }, 60000);
  afterAll(async () => { await browser?.close(); });
  const heightOf = async (css) => { await page.setContent(`<button id="b" style="display:block;padding:0;border:0;height:${css}">x</button>`); return page.$eval('#b', (e) => e.getBoundingClientRect().height); };
  it('is red for a 43px button and green for a 43.99997px one', async () => {
    const h43 = await heightOf('43px');
    const hSub = await heightOf('43.99997px');
    expect(h43).toBe(43);
    expect(hSub).toBeLessThan(44); // the exact reading that broke the strict >= 44 check
    expect(hSub).toBeGreaterThan(43.9);
    expect(() => expectMinSize(h43)).toThrow();
    expect(() => expectMinSize(hSub)).not.toThrow();
    expect(hSub >= 44).toBe(false); // the old strict check, red on this same reading
  });
});
