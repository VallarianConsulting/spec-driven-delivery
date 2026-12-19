// look probes: the approved reference vs the built page, at 1440 and 390
import { chromium } from 'playwright';
import { writeFileSync, mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { startDashboard } from '../src/dashboard/server.mjs';
import { makeRepo, req, authed } from '../test/helpers/dash-fixture.mjs';

const OUT = process.env.OUT; mkdirSync(OUT, { recursive: true });
const ALL = ['spec-progress', 'open-questions', 'mini-graph', 'tickets', 'tests', 'cost', 'activity', 'connections'];
const repo = makeRepo();
writeFileSync(join(repo.dir, 'arch.json'), JSON.stringify({ components: [{ id: 'ui', label: 'ui', kind: 'service', new: true }, { id: 'server', label: 'server', kind: 'service' }, { id: 'layout', label: 'layout', kind: 'service' }, { id: 'close', label: 'close', kind: 'service' }, { id: 'linear', label: 'Linear', kind: 'service' }], edges: [['ui', 'server'], ['server', 'layout'], ['server', 'close'], ['layout', 'linear'], ['close', 'linear']] }));
const d = await startDashboard({ root: repo.root, specDir: repo.dir, as: 'Eric', config: {}, env: {}, model: null });
await req(d.port, { method: 'PUT', path: '/api/layout', headers: authed(d), body: { tiles: ALL.map((id, order) => ({ id, size: id === 'activity' ? '2x1' : '1x1', order })) } });
const browser = await chromium.launch();
const probe = () => {
  const q = (s) => [...document.querySelectorAll(s)];
  const info = (e) => { const r = e.getBoundingClientRect(); const c = getComputedStyle(e); return { x: Math.round(r.x), y: Math.round(r.y + scrollY), w: Math.round(r.width), h: Math.round(r.height), fs: c.fontSize, ff: c.fontFamily.split(',')[0], fw: c.fontWeight, color: c.color, bg: c.backgroundColor, pad: c.padding, border: c.border.slice(0, 40), radius: c.borderRadius, gap: c.gap, ls: c.letterSpacing }; };
  const out = {};
  const one = (k, s) => { const e = document.querySelector(s); if (e) out[k] = info(e); };
  one('top', '.top'); one('brand', '.brand'); one('nav-a', '.nav a'); one('who', '.who'); one('signout', '[data-testid=sign-out]');
  one('wrap', '.wrap'); one('pagehead-eyebrow', '.pagehead .eyebrow'); one('h1', '.pagehead h1'); one('lead', '.pagehead p'); one('edit', '[data-testid=edit-layout]');
  one('grid', '.grid.tiles'); one('tabbar', '.tabbar'); one('tabbar-a', '.tabbar a');
  for (const id of ['progress', 'questions', 'graph', 'tickets', 'tests', 'cost', 'activity', 'connections']) {
    const t = document.querySelector(`[data-testid=tile-${id}]`); if (!t) continue;
    out[`tile-${id}`] = info(t);
    const e = t.querySelector('.eyebrow'); if (e) out[`tile-${id}.eyebrow`] = info(e);
    const n = t.querySelector('.num'); if (n) out[`tile-${id}.num`] = info(n);
    const c = t.querySelector('.cp h3'); if (c) out[`tile-${id}.cp-h3`] = info(c);
    const sv = t.querySelector('svg.diagram:not(.gv-v)'); if (sv) out[`tile-${id}.svg`] = info(sv);
    const r = t.querySelector('.row'); if (r) out[`tile-${id}.row`] = info(r);
    const f = t.querySelector('.ft'); if (f) out[`tile-${id}.ft`] = info(f);
  }
  out.overflow = document.documentElement.scrollWidth - innerWidth;
  out.docH = document.documentElement.scrollHeight;
  return out;
};
const res = {};
for (const [w, h] of [[1440, 900], [390, 844]]) {
  const ctx = await browser.newContext({ viewport: { width: w, height: h }, reducedMotion: 'reduce', hasTouch: w < 500 });
  const ref = await ctx.newPage();
  await ref.goto(`file://${process.env.REF}/home.html`); await ref.waitForTimeout(800);
  res[`ref-${w}`] = await ref.evaluate(probe);
  await ref.screenshot({ path: join(OUT, `ref-${w}.png`), fullPage: true });
  const mine = await ctx.newPage();
  await mine.route('**/api/view*', async (r) => { const j = await (await r.fetch()).json(); j.tickets = { epic: '1.0 epic', items: [{ id: 'VAL-1456', title: '1.0 epic' }, { id: 'VAL-1490', title: 'Dashboard look' }, { id: 'VAL-1471', title: 'Front-end level' }, { id: 'VAL-1483', title: 'QA hooks' }] }; j.header.usd = 4.12; j.header.maxUsd = 10; j.header.calls = 41; r.fulfill({ json: j }); });
  await mine.route('**/api/tests*', (r) => r.fulfill({ json: { reason: null, runs: ['unit:pass', 'lint:pass', 'e2e:fail', 'build:pass', 'docs:skipped', 'types:pending', 'a11y:pass', 'trace:pass'].map((x, i) => ({ name: x.split(':')[0], conclusion: x.split(':')[1], when: '2026-12-19T0' + (8 - i) + ':00:00Z', link: 'https://github.com/a/b/runs/' + i, pr: 1 })) } }));
  await mine.route('**/api/activity*', (r) => r.fulfill({ json: { reason: null, entries: [{ type: 'stage', event: 'answered', what: '1 question answered', who: 'Eric', when: new Date().toISOString(), link: null }, { type: 'commit', event: 'commit', what: 'spec 017: look first', who: 'Kira-2', when: new Date(Date.now() - 36e5).toISOString(), link: null }, { type: 'pr', event: 'opened', what: 'PR #336: look', who: 'kira', when: new Date(Date.now() - 72e5).toISOString(), link: 'https://github.com/a/b/pull/336' }, { type: 'pr', event: 'merged', what: 'PR #337', who: 'eric', when: new Date(Date.now() - 9e6).toISOString(), link: null }] } }));
  await mine.goto(d.url); await mine.goto(`http://127.0.0.1:${d.port}/home`); await mine.waitForSelector('[data-testid=tile-grid][data-state=view]');
  await mine.waitForFunction(() => [...document.querySelectorAll('section.tile')].every((s) => s.dataset.state !== 'loading')); await mine.waitForTimeout(800);
  res[`mine-${w}`] = await mine.evaluate(probe);
  await mine.screenshot({ path: join(OUT, `mine-${w}.png`), fullPage: true });
  await ctx.close();
}
writeFileSync(join(OUT, 'probe.json'), JSON.stringify(res, null, 1));
for (const w of [1440, 390]) {
  console.log(`==== ${w}`);
  const a = res[`ref-${w}`]; const b = res[`mine-${w}`];
  for (const k of Object.keys(a)) {
    if (typeof a[k] !== 'object') { console.log(k, a[k], b[k]); continue; }
    if (!b[k]) { console.log(`MISSING in mine: ${k}`); continue; }
    const diffs = [];
    for (const f of Object.keys(a[k])) if (String(a[k][f]) !== String(b[k][f])) diffs.push(`${f}: ${a[k][f]} -> ${b[k][f]}`);
    if (diffs.length) console.log(k, '|', diffs.join(' | '));
  }
  for (const k of Object.keys(b)) if (typeof b[k] === 'object' && !a[k]) console.log(`EXTRA in mine: ${k}`);
}
await browser.close(); await d.close();
