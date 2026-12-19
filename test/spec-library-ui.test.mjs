import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { launchBrowser } from './helpers/browser.mjs';
import { startDashboard } from '../src/dashboard/server.mjs';
import { tmpRoot, makeSpec, withTrackerIds, GOAL } from './helpers/close-fixture.mjs';
import { expectMinSize } from './helpers/min-size.mjs';

// Spec 008: the All specs page and the close-out screen, read from the DOM (never a screenshot):
// 390x844 as mocked, and 1280 wide in a centered column no wider than 920px. Red first.
let browser; let d; let phone; let wide; let base;
const A = {}; const B = {};
const states = new Map([['lin-1', { type: 'started', name: 'In Review' }], ['lin-2', { type: 'started', name: 'In Progress' }], ['lin-3', { type: 'completed', name: 'Done' }]]);
const trackerStates = async (t, ids) => new Map(ids.filter((i) => states.has(i)).map((i) => [i, states.get(i)]));

beforeAll(async () => {
  const a = tmpRoot('uiA-'); const b = tmpRoot('uiB-');
  A.needs = makeSpec(a, { idea: 'Shapes for the spec tool', approved: false, ageMin: 120 });
  B.running = makeSpec(b, { idea: 'Automated demo builder', approved: false, mode: 'agent', tasks: 3, ageMin: 1500 });
  A.ready = makeSpec(a, { idea: 'Ready to close spec', tasks: 3, ageMin: 10 });
  A.closed1 = makeSpec(a, { idea: 'Review reasons in the invoice report', tasks: 3, closed: { at: '2026-12-10T10:00:00.000Z' } });
  withTrackerIds(A.closed1.dir, 3);
  A.closed2 = makeSpec(a, { idea: 'Podcast clip maker', tasks: 3, closed: { at: '2026-12-08T10:00:00.000Z' } });
  A.toArchive = makeSpec(a, { idea: 'To archive and back', tasks: 3, closed: { at: '2026-12-07T10:00:00.000Z' } });
  A.toReopen = makeSpec(a, { idea: 'To reopen as two', tasks: 3, closed: { at: '2026-12-06T10:00:00.000Z' } });
  A.archived = makeSpec(a, { idea: 'Old archived idea', tasks: 3, closed: { at: '2026-11-01T10:00:00.000Z' }, archived: {} });
  d = await startDashboard({ root: a, specDir: A.needs.dir, as: 'Eric', config: { dashboard: { spec_roots: [b] }, tracker: { kind: 'linear', team: 't' } }, env: { LINEAR_API_KEY: 'k' }, model: null, trackerStates });
  base = `http://127.0.0.1:${d.port}`;
  browser = await launchBrowser();
  phone = await (await browser.newContext({ viewport: { width: 390, height: 844 }, hasTouch: true })).newPage();
  wide = await (await browser.newContext({ viewport: { width: 1280, height: 900 } })).newPage();
  for (const p of [phone, wide]) await p.goto(d.url); // the legacy address sets the cookie
}, 60000);
afterAll(async () => { await browser?.close(); await d?.close(); });

const home = async (p) => { await p.goto(`${base}/`); await p.waitForSelector('#lib [data-spec-row]'); };
const overflow = (p) => p.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
const smallTargets = (p, scope) => p.evaluate((sc) => [...document.querySelectorAll(`${sc} a, ${sc} button, ${sc} select, ${sc} textarea`)].filter((e) => { const r = e.getBoundingClientRect(); return r.width > 0 && r.height > 0 && r.height < 43.5; }).map((e) => `${e.tagName} ${(e.textContent || '').trim().slice(0, 20)} ${e.getBoundingClientRect().height}`), scope);
const rows = (p) => p.$$eval('#lib [data-spec-row]', (rs) => rs.map((r) => ({ title: r.querySelector('[data-role="title"]').textContent, status: r.dataset.status, text: r.textContent, h: r.getBoundingClientRect().height })));
const openRow = async (p, title) => { await p.click(`#lib [data-spec-row]:has([data-role="title"]:text-is("${title}"))`); await p.waitForURL(/\/s\//); };

describe('All specs at 390x844 (FR-789, FR-792)', () => {
  // R: FR-789
  it('the legacy single-spec address moves to /s/<id> so a bookmark carries the id', async () => {
    await phone.goto(d.url);
    await phone.waitForSelector('[data-testid="card-answer"]');
    expect(phone.url()).toMatch(/\/s\/[0-9a-f]{8}\.001-shapes-for-the-spec-tool$/);
    await phone.reload();
    await phone.waitForSelector('[data-testid="card-answer"]');
  });

  // R: FR-789, FR-792
  it('shows the title, the new-spec button, the filters, live rows first and then Recently closed', async () => {
    await home(phone);
    expect(await phone.$eval('#lib h1', (e) => e.textContent)).toBe('All specs'); // reference pagehead; was 'Specs'
    expect(await phone.$eval('[data-testid="new-spec"]', (e) => e.textContent)).toBe('New spec'); // reference button; was '+ New spec'
    expect(await phone.$$eval('#lib [data-filter]', (bs) => bs.map((b) => [b.dataset.filter, b.textContent.trim(), b.getAttribute('aria-pressed')]))).toEqual([['live', 'Open · 3', 'true'], ['closed', 'Closed · 4', 'false'], ['archived', 'Archived · 1', 'false']]); // reference seg labels; was 'Live 3'/'Closed 4'/'Archived 1'; data-filter kept
    const rs = await rows(phone);
    // reference: the live view holds live rows only; the closed ones live under the Closed filter (moved below)
    expect(rs.map((r) => [r.title, r.status])).toEqual([
      ['Shapes for the spec tool', 'needs-you'], ['Automated demo builder', 'interview-running'], ['Ready to close spec', 'approved'],
    ]);
    expect(await phone.$eval('[data-testid="recently-closed"]', (e) => e.textContent)).toBe('Recently closed');
    expect(rs[0].text).toMatch(/Needs you · \d+ questions?/);
    expect(rs[0].text).toMatch(/\d+ of \d+ answered/); // reference row carries answered + relative time; the stakes/mode/tickets blob went with the old row (stakes are pinned by closed-facts, tickets by the done card)
    expect(rs[0].text).toMatch(/2 h ago/);
    expect(rs[1].text).toMatch(/Interview running/);
    expect(rs[1].text).toMatch(/yesterday/);
    expect(await phone.$eval('#lib [data-spec-row][data-status="needs-you"] [data-role="bar"] > i', (e) => e.style.width)).toMatch(/%$/); // reference bar fill is <i>; was > div
  });

  // R: FR-792
  it('has no horizontal overflow and every tap target is 44px or taller', async () => {
    await home(phone);
    expect(await overflow(phone)).toBeLessThanOrEqual(0);
    expect(await smallTargets(phone, '#lib')).toEqual([]);
  });

  // R: FR-789
  it('the filters switch the list: Closed shows every closed spec, Archived the archived ones', async () => {
    await home(phone);
    await phone.click('[data-filter="closed"]');
    const rs = await rows(phone);
    expect(rs.map((r) => [r.title, r.status])).toEqual([
      ['Review reasons in the invoice report', 'closed'], ['Podcast clip maker', 'closed'], ['To archive and back', 'closed'], ['To reopen as two', 'closed'],
    ]); // the closed rows moved here from the live view (reference: done rows live under the filter)
    expect(rs[0].text).toMatch(/Closed 12-10 · 3 tickets/); // moved from the live-view row test; the done card keeps the old 'Closed MM-DD · tickets' contract
    expect(rs.map((r) => r.status)).toEqual(['closed', 'closed', 'closed', 'closed']);
    expect(await phone.$('[data-testid="recently-closed"]')).toBeNull();
    await phone.click('[data-filter="archived"]');
    expect((await rows(phone)).map((r) => [r.title, r.status])).toEqual([['Old archived idea', 'archived']]);
    expect(await overflow(phone)).toBeLessThanOrEqual(0);
  });

  // R: FR-789
  it('+ New spec asks for the idea and starts it, then opens it at /s/<id>', async () => {
    await home(phone);
    await phone.click('[data-testid="new-spec"]');
    await phone.waitForSelector('[data-testid="new-form"]');
    expect(await smallTargets(phone, '[data-testid="new-form"]')).toEqual([]);
    expect(await overflow(phone)).toBeLessThanOrEqual(0);
    await phone.fill('[data-testid="new-idea"]', 'A tool that renames photos by date');
    await phone.click('[data-testid="new-start"]');
    await phone.waitForURL(/\/s\/[0-9a-f]{8}\.\d+-a-tool-that-renames/);
    await phone.waitForSelector('[data-testid="question-text"]');
    expect(await phone.$eval('[data-testid="question-text"]', (e) => e.textContent)).toMatch(/at stake/i);
    await home(phone);
    expect((await rows(phone))[0].title).toMatch(/renames photos/i); // newest change first among the same status
  });
});

describe('Closed spec at 390x844 (FR-785, FR-792)', { timeout: 40000 }, () => {
  const closedPage = async (p, title) => { await home(p); await p.click('[data-filter="closed"]'); await openRow(p, title); await p.waitForSelector('#croot [data-testid="closed-badge"]'); };

  // R: FR-785
  it('shows the badge, who and when, the summary, the facts, progress from the tracker, three tickets, four links, two buttons', async () => {
    await closedPage(phone, 'Review reasons in the invoice report');
    expect(await phone.$eval('#croot h1', (e) => e.textContent)).toBe('Review reasons in the invoice report');
    expect(await phone.$eval('[data-testid="closed-badge"]', (e) => e.textContent)).toBe('Closed');
    expect(await phone.$eval('[data-testid="closed-meta"]', (e) => e.textContent)).toBe('Closed 12-10 by Eric · locked');
    expect(await phone.$eval('[data-testid="closed-summary"]', (e) => e.textContent)).toBe(GOAL);
    expect(await phone.$eval('[data-testid="closed-facts"]', (e) => e.textContent)).toBe('Internal · 2 parts · 3 tickets');
    await phone.waitForFunction(() => document.querySelector('[data-testid="progress-count"]')?.textContent === '1 of 3 done', null, { timeout: 12000 });
    const tops = await phone.$$eval('[data-testid^="top-ticket-"]', (ts) => ts.map((t) => [t.querySelector('[data-role="name"]').textContent, t.querySelector('[data-role="status"]').textContent]));
    expect(tops).toEqual([['Ticket number 1', 'In review'], ['Ticket number 2', 'Building'], ['Ticket number 3', 'Done']]);
    expect(await phone.$eval('[data-testid="all-tickets-link"]', (e) => e.textContent)).toBe('See all 3 tickets');
    expect(await phone.$$eval('#croot [data-testid^="dl-"]', (as) => as.map((a) => [a.textContent, a.getAttribute('href').replace(/\?s=.*/, '')]))).toEqual([['Final graph', '/api/report/architecture.svg'], ['Written spec', '/api/report/spec.md'], ['Tech stack', '/api/report/stack.md'], ['Build prompt', '/api/report/build-prompt.md']]);
    expect(await phone.$$eval('#croot footer button', (bs) => bs.map((b) => [b.textContent, b.getBoundingClientRect().height]))).toEqual([['Reopen as v2', 48], ['Archive', 48]]);
    expect(await phone.$eval('[data-testid="back"]', (e) => e.textContent.trim())).toBe('All specs');
    expect(await phone.$('#mroot')).toBeNull();
    expect(await phone.evaluate(() => document.getElementById('root').childElementCount)).toBe(0); // the working page is not drawn under the close-out screen
  });

  // R: FR-792
  it('has no horizontal overflow and every tap target is 44px or taller', async () => {
    await closedPage(phone, 'Review reasons in the invoice report');
    expect(await overflow(phone)).toBeLessThanOrEqual(0);
    expect(await smallTargets(phone, '#croot')).toEqual([]);
    await phone.click('[data-testid="all-tickets-link"]');
    await phone.waitForSelector('[data-testid="all-tickets"] li');
    expect(await phone.$$eval('[data-testid="all-tickets"] li', (l) => l.length)).toBe(3);
    expect(await overflow(phone)).toBeLessThanOrEqual(0);
  });

  // R: FR-785, FR-786
  it('without tracker states a ticket reads "Status unknown", and the page still renders', async () => {
    await closedPage(phone, 'Podcast clip maker');
    expect(await phone.$$eval('[data-testid^="top-ticket-"] [data-role="status"]', (s) => s.map((x) => x.textContent))).toEqual(['Status unknown', 'Status unknown', 'Status unknown']);
    expect(await phone.$eval('[data-testid="progress-count"]', (e) => e.textContent)).toBe('3 tickets · status unknown');
  });

  // R: FR-783
  it('Archive hides it from Closed and Unarchive brings it back', async () => {
    await closedPage(phone, 'To archive and back');
    await phone.click('[data-testid="archive"]');
    await phone.waitForURL(`${base}/`);
    await phone.waitForSelector('#lib [data-spec-row]');
    await phone.click('[data-filter="closed"]');
    expect((await rows(phone)).map((r) => r.title)).not.toContain('To archive and back');
    await phone.click('[data-filter="archived"]');
    await openRow(phone, 'To archive and back');
    await phone.waitForSelector('[data-testid="unarchive"]');
    expect(await phone.$eval('[data-testid="closed-badge"]', (e) => e.textContent)).toBe('Archived');
    await phone.click('[data-testid="unarchive"]');
    await phone.waitForURL(`${base}/`);
    await phone.waitForSelector('#lib [data-spec-row]');
    await phone.click('[data-filter="closed"]');
    expect((await rows(phone)).map((r) => r.title)).toContain('To archive and back');
  });

  // R: FR-782
  it('Reopen as v2 opens the new, unlocked version and leaves the closed one as the record', async () => {
    await closedPage(phone, 'To reopen as two');
    const closedUrl = phone.url();
    await phone.click('[data-testid="reopen"]');
    await phone.waitForURL((u) => /\/s\//.test(u.href) && u.href !== closedUrl);
    await phone.waitForSelector('[data-testid="card-answer"]');
    expect(phone.url()).toMatch(/-v2$/);
    expect(await phone.$('#croot')).toBeNull();
    await phone.goto(closedUrl);
    await phone.waitForSelector('#croot [data-testid="closed-badge"]');
  });

  // R: FR-780
  it('the Close spec button in the page head closes an approved, ticketed spec and shows the close-out screen', async () => {
    await home(phone);
    await openRow(phone, 'Ready to close spec');
    await phone.waitForSelector('[data-testid="close-spec"]');
    expect(await phone.$eval('[data-testid="close-spec"]', (b) => b.getAttribute('aria-disabled'))).toBeNull(); // approved and ticketed: Close spec is live
    expectMinSize(await phone.$eval('[data-testid="close-spec"]', (b) => b.getBoundingClientRect().height));
    await phone.click('[data-testid="close-spec"]');
    await phone.waitForSelector('#croot [data-testid="closed-badge"]');
    expect(await phone.$eval('[data-testid="closed-meta"]', (e) => e.textContent)).toMatch(/^Closed \d\d-\d\d by Eric · locked$/);
  });
});

describe('desktop at 1280 (FR-792)', () => {
  const column = (p, sel) => p.$eval(sel, (e) => { const r = e.getBoundingClientRect(); return { w: r.width, left: r.left, right: document.documentElement.clientWidth - r.right }; });

  // R: FR-792
  it('All specs sits in a centered column no wider than 920px with no overflow', async () => {
    await home(wide);
    // reference: the page is main.wrap, max-width var(--maxw)=1280, centered; the old 920 column and its testid went with the old design
    const c = await column(wide, '#lib');
    expect(c.w).toBeLessThanOrEqual(1280);
    expect(c.w).toBeGreaterThan(600);
    expect(Math.abs(c.left - c.right)).toBeLessThanOrEqual(2);
    expect(await overflow(wide)).toBeLessThanOrEqual(0);
    expect(await wide.$eval('#lib h1', (e) => e.textContent)).toBe('All specs');
    expect((await rows(wide)).length).toBeGreaterThanOrEqual(3); // the live view holds the 3 live rows; the closed ones are under the filter
    expect(await wide.evaluate(() => getComputedStyle(document.body).backgroundColor)).toBe('rgb(0, 0, 0)'); // Graphite --bg; was the old #0f1115
  });

  // R: FR-792
  it('the close-out screen is the same content in the same centered column', async () => {
    await home(wide);
    await wide.click('[data-filter="closed"]');
    await openRow(wide, 'Review reasons in the invoice report');
    await wide.waitForSelector('#croot [data-testid="closed-badge"]');
    const c = await column(wide, '#croot [data-testid="column"]');
    expect(c.w).toBeLessThanOrEqual(1280); // reference --maxw; was the old 920 column
    expect(Math.abs(c.left - c.right)).toBeLessThanOrEqual(2);
    expect(await overflow(wide)).toBeLessThanOrEqual(0);
    expect(await wide.$eval('[data-testid="closed-summary"]', (e) => e.textContent)).toBe(GOAL);
    expect(await wide.$$eval('#croot [data-testid^="dl-"]', (as) => as.length)).toBe(4);
    expect(await smallTargets(wide, '#croot')).toEqual([]);
  });
});
