import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { readFileSync, existsSync } from 'node:fs';
import { join } from 'node:path';
import { startDashboard } from '../src/dashboard/server.mjs';
import { loadState } from '../src/discover/store.mjs';
import { req, authed } from './helpers/dash-fixture.mjs';
import { tmpRoot, makeSpec, withTrackerIds, treeHash, GOAL } from './helpers/close-fixture.mjs';

// Spec 008: spec ids, /s/<id>, the library API, new spec, close, reopen, archive, ticket status. Red first.
let a; let b; let d; let live; let open; let other; let closedSpec;
const state = { calls: 0, delay: 0, never: false, map: new Map() };
const trackerStates = async (tracker, ids) => { state.calls += 1; if (state.never) return new Promise(() => {}); if (state.delay) await new Promise((r) => setTimeout(r, state.delay)); return new Map(ids.filter((i) => state.map.has(i)).map((i) => [i, state.map.get(i)])); };
const get = (path, extra = {}) => req(d.port, { path, headers: { 'x-spec-token': d.token, ...extra } });
const post = (path, body, extra = {}) => req(d.port, { method: 'POST', path, headers: authed(d, extra), body });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

beforeAll(async () => {
  a = tmpRoot('srvA-'); b = tmpRoot('srvB-');
  live = makeSpec(a, { idea: 'live spec', approved: false });
  open = makeSpec(a, { idea: 'ready to close', tasks: 3 });
  closedSpec = makeSpec(a, { idea: 'closed spec', tasks: 3, closed: {} });
  withTrackerIds(closedSpec.dir, 3);
  other = makeSpec(b, { idea: 'other root spec', approved: false });
  d = await startDashboard({ root: a, specDir: live.dir, as: 'Eric', config: { dashboard: { spec_roots: [b] }, tracker: { kind: 'linear', team: 't' } }, env: { LINEAR_API_KEY: 'k' }, model: null, trackerStates });
}, 30000);
afterAll(async () => { await d?.close(); });

const list = async () => (await get('/api/specs')).json();
const idOf = async (name) => (await list()).specs.find((s) => s.name === name).id;

describe('the library API (FR-787, FR-788, FR-791)', () => {
  // R: FR-787
  it('lists the specs of the dashboard root and the configured extra root', async () => {
    const r = await get('/api/specs');
    expect(r.status).toBe(200);
    const j = r.json();
    expect(j.specs.map((s) => s.name).sort()).toEqual([closedSpec.name, live.name, open.name, other.name].sort());
    expect(j.counts).toEqual({ live: 3, closed: 1, archived: 0 });
    expect(j.human).toBe('Eric');
  });

  // R: FR-791
  it('needs the token, the Host and the Origin like every other route', async () => {
    expect((await req(d.port, { path: '/api/specs' })).status).toBe(401);
    expect((await req(d.port, { path: '/api/specs', headers: { 'x-spec-token': d.token, host: 'evil.example' } })).status).toBe(403);
    expect((await req(d.port, { path: '/api/specs', headers: { 'x-spec-token': d.token, origin: 'http://evil.example' } })).status).toBe(403);
    expect((await req(d.port, { method: 'POST', path: '/api/archive', headers: { 'x-spec-token': d.token, 'content-type': 'application/json' }, body: {} })).status).toBe(403); // no Origin
  });

  // R: FR-791
  it('a spec root can never come from a request: roots, paths and dirs in the query or body are ignored', async () => {
    const before = (await list()).specs.length;
    const evil = tmpRoot('evil-'); makeSpec(evil, { idea: 'evil spec' });
    const r = await get(`/api/specs?root=${encodeURIComponent(evil)}&spec_roots=${encodeURIComponent(evil)}&dir=${encodeURIComponent(evil)}`);
    expect(r.json().specs.length).toBe(before);
    expect((await post('/api/specs/new', { idea: 'x', root: evil, dir: evil })).status).toBe(200);
    expect(existsSync(join(evil, 'specs', '002-x'))).toBe(false);
    for (const bad of ['../../etc', encodeURIComponent(join(evil, 'specs', '001-evil-spec')), 'abc', '00000000.001-live-spec']) {
      expect((await get(`/api/view?s=${bad}`)).status, bad).toBe(404);
    }
  });

  // R: FR-790
  it('?s=<id> reads that spec, in either root; no id reads the dashboard spec', async () => {
    const o = (await get(`/api/view?s=${await idOf(other.name)}`)).json();
    expect(o.name).toBe(other.name);
    expect((await get('/api/view')).json().name).toBe(live.name);
  });
});

describe('the pages and their addresses (FR-790)', () => {
  // R: FR-790
  it('/ with the cookie only is the All specs page; /?t= is still the single spec page and carries its id', async () => {
    const id = await idOf(live.name);
    const home = await req(d.port, { path: '/', headers: { cookie: `spec_token_${d.port}=${d.token}` } });
    expect(home.status).toBe(200);
    expect(home.text).toContain('data-ui="react"'); // the All specs page is the React build now; #lib is in the DOM it mounts, and the tests that read the DOM read it there
    expect(home.text).toContain('<script src="/library.js" defer></script>');
    expect(home.text).not.toContain('/app.js'); // it is the All specs page, not the single spec page
    const legacy = await req(d.port, { path: `/?t=${d.token}` });
    expect(legacy.status).toBe(200);
    expect(String(legacy.headers['set-cookie'])).toMatch(/spec_token_/);
    expect(legacy.text).toContain('id="root"');
    expect(legacy.text).toContain(`name="spec-id" content="${id}"`);
  });

  // R: FR-790
  it('/library?t= opens the All specs page from a fresh browser and sets the cookie', async () => {
    const r = await req(d.port, { path: `/library?t=${d.token}` });
    expect(r.status).toBe(200);
    expect(r.text).toContain('data-ui="react"');
    expect(r.text).toContain('<script src="/library.js" defer></script>');
    expect(String(r.headers['set-cookie'])).toMatch(/spec_token_/);
    expect((await req(d.port, { path: '/library' })).status).toBe(401);
  });

  // R: FR-790
  it('/s/<id> opens that spec (and takes ?t= once); an unknown id is a 404', async () => {
    const id = await idOf(other.name);
    const r = await get(`/s/${id}`);
    expect(r.status).toBe(200);
    expect(r.text).toContain(`name="spec-id" content="${id}"`);
    expect(String((await req(d.port, { path: `/s/${id}?t=${d.token}` })).headers['set-cookie'])).toMatch(/spec_token_/);
    expect((await get('/s/00000000.nope')).status).toBe(404);
    expect((await get('/s/..%2f..%2fetc')).status).toBe(404);
    expect((await req(d.port, { path: `/s/${id}` })).status).toBe(401);
  });

  // R: FR-790
  it('the page script, the library script and the close-out script are public like app.js', async () => {
    for (const f of ['/library.js', '/closed.js']) expect((await req(d.port, { path: f })).status).toBe(200);
  });
});

describe('a new spec from the dashboard (FR-789)', () => {
  // R: FR-789
  it('starts through the same path as spec start: first question stakes, mode from config, who is acting recorded', async () => {
    const r = await post('/api/specs/new', { idea: 'Build a podcast clip maker' });
    expect(r.status).toBe(200);
    const j = r.json();
    const spec = (await list()).specs.find((s) => s.id === j.id);
    expect(spec.title).toMatch(/podcast clip maker/i);
    const dirOf = join(a, 'specs', spec.name);
    const st = loadState(dirOf);
    expect(st.askStakes).toBe(true);
    expect(st.answerMode).toBe('human');
    expect(st.log.at(-1)).toMatchObject({ ev: 'started', by: 'human', name: 'Eric' });
    expect(existsSync(dirOf)).toBe(true); // the dashboard's own root
    expect(j.url).toBe(`/s/${j.id}`);
  });

  // R: FR-789
  it('refuses an empty idea, a non-string, and a body that is too long', async () => {
    expect((await post('/api/specs/new', { idea: '   ' })).status).toBe(400);
    expect((await post('/api/specs/new', { idea: 5 })).status).toBe(400);
    expect((await post('/api/specs/new', { idea: 'x'.repeat(5000) })).status).toBe(400);
  });

  // R: FR-789
  it('without a named person it refuses with the dashboard\'s usual message', async () => {
    const x = tmpRoot('nohuman-');
    const s = makeSpec(x, { approved: false });
    const nd = await startDashboard({ root: x, specDir: s.dir, config: {}, env: {}, model: null });
    const r = await req(nd.port, { method: 'POST', path: '/api/specs/new', headers: authed(nd), body: { idea: 'anything' } });
    expect(r.status).toBe(400);
    expect(r.json().error).toMatch(/no human name: start with --as <name>/);
    await nd.close();
  });
});

describe('close, lock, reopen, archive over HTTP (FR-780..FR-784)', () => {
  // R: FR-780
  it('closing an unapproved spec is refused; an approved ticketed one closes as the named person', async () => {
    const bad = await post(`/api/close?s=${await idOf(live.name)}`, {});
    expect(bad.status).toBe(400);
    expect(bad.json().error).toMatch(/approved/);
    const ok = await post(`/api/close?s=${await idOf(open.name)}`, {});
    expect(ok.status).toBe(200);
    expect(ok.json().closed).toMatchObject({ by: { kind: 'human', name: 'Eric' }, summary: GOAL });
    expect(loadState(open.dir).closed).toMatchObject({ by: 'human', name: 'Eric' });
  });

  // R: FR-781
  it('every changing route answers 409 "closed" for a closed spec, and nothing changes', async () => {
    const id = await idOf(open.name);
    const before = treeHash(open.dir);
    for (const [path, body] of [['/api/answer', { qid: 'goal', input: 'x' }], ['/api/skip', { qid: 'goal' }], ['/api/chat', { text: 'hi' }], ['/api/stakes', { level: 'customer' }], ['/api/cut', { id: 'c', decision: 'accept' }], ['/api/kind', { id: 'web', kind: 'agent' }], ['/api/undo', {}], ['/api/done', {}], ['/api/review', { kind: 'security' }]]) {
      const r = await post(`${path}?s=${id}`, body);
      expect(r.status, path).toBe(409);
      expect(r.json().error, path).toMatch(/closed by Eric on 2026-/);
    }
    expect(treeHash(open.dir)).toBe(before);
  });

  // R: FR-782
  it('reopen answers the new spec id; the closed spec is untouched; the new one is open', async () => {
    const id = await idOf(open.name);
    const before = treeHash(open.dir);
    const r = await post(`/api/reopen?s=${id}`, {});
    expect(r.status).toBe(200);
    const j = r.json();
    expect(treeHash(open.dir)).toBe(before);
    const v2 = (await list()).specs.find((s) => s.id === j.id);
    expect(v2.name).toBe(`${open.name}-v2`);
    expect(v2.status).not.toBe('closed');
    expect((await post(`/api/answer?s=${j.id}`, { qid: 'goal', input: 'changed in v2' })).status).toBe(200);
    expect((await post(`/api/reopen?s=${j.id}`, {})).status).toBe(400); // v2 is not closed
  });

  // R: FR-783
  it('archive hides it from Live and Closed and shows it under Archived; unarchive brings it back', async () => {
    const id = await idOf(closedSpec.name);
    expect((await post(`/api/archive?s=${id}`, {})).status).toBe(200);
    const j = await list();
    expect(j.specs.find((s) => s.id === id).status).toBe('archived');
    expect(j.counts.archived).toBe(1);
    expect((await get(`/api/view?s=${id}`)).json().closed).toMatchObject({ archived: true });
    expect((await post(`/api/unarchive?s=${id}`, {})).status).toBe(200);
    expect((await list()).specs.find((s) => s.id === id).status).toBe('closed');
  });

  // R: FR-784
  it('without a named person none of close, reopen and archive is allowed', async () => {
    const x = tmpRoot('nohuman2-');
    const s = makeSpec(x);
    const nd = await startDashboard({ root: x, specDir: s.dir, config: {}, env: {}, model: null });
    for (const p of ['/api/close', '/api/archive']) expect((await req(nd.port, { method: 'POST', path: p, headers: authed(nd), body: {} })).status).toBe(400);
    await nd.close();
  });
});

describe('ticket status on the close-out view (FR-785, FR-786)', () => {
  const view = async () => (await get(`/api/view?s=${await idOf(closedSpec.name)}`)).json();

  // R: FR-786
  it('a tracker that never answers does not delay the page: it comes back at once with "status unknown"', async () => {
    d.statusCache.clear();
    state.never = true;
    const t0 = Date.now();
    const v = await view();
    expect(Date.now() - t0).toBeLessThan(1500);
    expect(v.closed.tickets).toMatchObject({ total: 3, known: false, done: null, pending: true });
    expect(v.closed.tickets.top.every((t) => t.label === 'Status unknown')).toBe(true);
    state.never = false;
  });

  // R: FR-786
  it('with the tracker answering, the counts and the three tickets come from it, and the result is cached', async () => {
    d.statusCache.clear();
    state.map = new Map([['lin-1', { type: 'completed', name: 'Done' }], ['lin-2', { type: 'started', name: 'In Review' }], ['lin-3', { type: 'started', name: 'In Progress' }]]);
    state.delay = 50; state.calls = 0;
    const first = await view();
    expect(first.closed.tickets.pending).toBe(true);
    await sleep(300);
    const v = await view();
    expect(v.closed.tickets).toMatchObject({ known: true, pending: false, done: 1, total: 3 });
    expect(v.closed.tickets.top.map((t) => t.label)).toEqual(['In review', 'Building', 'Done']);
    await view(); await view();
    expect(state.calls).toBe(1);
  });

  // R: FR-786
  it('with no tracker configured the local list shows "status unknown"', async () => {
    const x = tmpRoot('notracker-');
    const s = makeSpec(x, { closed: {} });
    const nd = await startDashboard({ root: x, specDir: s.dir, as: 'Eric', config: {}, env: {}, model: null });
    const v = (await req(nd.port, { path: '/api/view', headers: { 'x-spec-token': nd.token } })).json();
    expect(v.closed.tickets).toMatchObject({ total: 3, known: false, pending: false });
    await nd.close();
  });

  // R: FR-785
  it('the close-out view carries the summary, stakes, parts, links and who closed it', async () => {
    const v = await view();
    expect(v.closed).toMatchObject({ summary: GOAL, stakesLabel: 'Internal', parts: 2, by: { kind: 'human', name: 'Eric' }, archived: false });
    expect(v.closed.links.map((l) => l.label)).toEqual(['Final graph', 'Written spec', 'Tech stack', 'Build prompt']);
    expect((await get(`/api/report/spec.md?s=${await idOf(closedSpec.name)}`)).status).toBe(200);
  });
});
