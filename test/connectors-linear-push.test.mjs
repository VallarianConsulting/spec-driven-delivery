import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { mkdtempSync, rmSync, readFileSync, writeFileSync, realpathSync, readdirSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, basename } from 'node:path';
import { startLinear } from './helpers/linear-standin.mjs';
import { ConnectionStore } from '../src/connectors/store.mjs';
import { connectLinear } from '../src/connectors/linear-oauth.mjs';
import { main } from '../src/discover/spec-cli.mjs';
import { FakeModel } from '../src/discover/model.mjs';
import { startDashboard } from '../src/dashboard/server.mjs';
import { trackerClient } from '../src/discover/tickets.mjs';
import { markerFor, footerFor } from '../src/connectors/marker.mjs';
import { SCRIPT, IDEA } from './fixtures/v2-scenario.mjs';
import { makeSpec, tmpRoot, withTrackerIds } from './helpers/close-fixture.mjs';
import { req, authed } from './helpers/dash-fixture.mjs';

let S; let root; let state; let env; let store;
beforeEach(async () => {
  S = await startLinear();
  root = realpathSync(mkdtempSync(join(tmpdir(), 'lpush-root-')));
  state = realpathSync(mkdtempSync(join(tmpdir(), 'lpush-state-')));
  env = { XDG_STATE_HOME: state, SPEC_CONNECTOR_KEY: 'push-test-key' };
  store = new ConnectionStore({ root, env });
  await connectLinear({ store, config: {}, env, endpoints: S.endpoints, port: 0, openUrl: async (u) => { await fetch(S.authorize(u)); } });
});
afterEach(async () => { await S.close(); rmSync(root, { recursive: true, force: true }); rmSync(state, { recursive: true, force: true }); });

const PLAN = {
  components: [{ id: 'api', name: 'jobs api', tool: 'node' }, { id: 'web', name: 'review page', tool: 'html' }],
  connections: [{ from: 'web', to: 'api' }],
  buildOrder: ['api', 'web'],
  tasks: [
    { id: 'T-001', title: 'jobs api with schema check', fr: ['FR-001'], component: 'api', test: 'POST a bad job -> 422' },
    { id: 'T-002', title: 'review page', fr: ['FR-001'], component: 'web', test: 'unauthenticated GET -> 401' },
  ],
};
const putConfig = (tracker, extra = {}) => writeFileSync(join(root, 'spec.config.json'), JSON.stringify({ answer_mode: 'lead', tracker, ...extra }));
const run = async (args, extra = {}) => {
  const out = [];
  const code = await main(['--root', root, ...args], { cwd: root, env, model: new FakeModel({ ...SCRIPT }), out: (s) => out.push(String(s)), err: (s) => out.push(String(s)), forcedBy: 'agent', serverAnswerMode: 'lead', connect: { endpoints: S.endpoints }, ...extra });
  return { code, text: out.join('\n') };
};
const dir = () => join(root, 'specs', readdirSync(join(root, 'specs'))[0]);
const record = () => JSON.parse(readFileSync(join(dir(), 'report', 'tickets.json'), 'utf8'));
const seed = async (tracker, extra) => { putConfig(tracker, extra); await run(['start', IDEA]); writeFileSync(join(dir(), 'plan.json'), JSON.stringify(PLAN)); };
const T1 = { kind: 'linear', team: 'team-1' };

describe('push into an existing epic (FR-935)', () => {
  it('creates every ticket as a child of the epic, creates no new epic, and records the epic with existing: true', async () => {
    await seed({ ...T1, epic: 'ENG-12' });
    const r = await run(['tickets', '--push']);
    expect(r.code).toBe(0);
    const made = S.created();
    expect(made).toHaveLength(2);
    expect(made.every((i) => i.parent === 'epic-1')).toBe(true);
    expect(made.some((i) => /^Epic:/.test(i.title))).toBe(false);
    const rec = record();
    expect(rec.created.EPIC).toBe('epic-1');
    expect(rec.epic).toMatchObject({ existing: true, workspace: 'Acme Inc', key: 'ENG-12', kind: 'parent' });
    expect(r.text).toContain('Workspace: Acme Inc');
  });
  it('--epic <key> on the command line does the same without any tracker.epic in the file', async () => {
    await seed(T1);
    expect((await run(['tickets', '--push', '--epic', 'ENG-12'])).code).toBe(0);
    expect(S.created().every((i) => i.parent === 'epic-1')).toBe(true);
  });
  it('with no epic set it creates one, as it always did, then the children under it', async () => {
    await seed(T1);
    expect((await run(['tickets', '--push'])).code).toBe(0);
    const made = S.created();
    expect(made).toHaveLength(3);
    const epic = made.find((i) => /^Epic:/.test(i.title));
    expect(made.filter((i) => i.parent === epic.id)).toHaveLength(2);
    expect(record().epic).toMatchObject({ existing: false });
  });
  it('refuses an epic that does not exist, is archived, or is in another team, before anything is created', async () => {
    for (const [epic, want] of [['NOPE-1', /epic "NOPE-1" is not in the Linear workspace "Acme Inc"/], ['ENG-13', /ENG-13 is archived/], ['OPS-3', /OPS-3 is not in team ENG/]]) {
      await seed({ ...T1, epic });
      const r = await run(['tickets', '--push']);
      expect(r.code).toBe(2);
      expect(r.text).toMatch(want);
      expect(S.created()).toHaveLength(0);
      rmSync(join(root, 'specs'), { recursive: true, force: true });
    }
  });
});

describe('a team of another workspace creates nothing (FR-934)', () => {
  it('refuses before anything is created, naming the team and the workspace', async () => {
    await seed({ kind: 'linear', team: 'team-9' });
    const r = await run(['tickets', '--push']);
    expect(r.code).toBe(2);
    expect(r.text).toMatch(/tracker\.team "team-9" is not in the Linear workspace "Acme Inc".*connection is to workspace "Acme Inc"/s);
    expect(S.created()).toHaveLength(0);
    expect(S.requests.some((x) => x.op === 'IssueCreate')).toBe(false);
    expect(existsSync(join(dir(), 'report', 'tickets.json'))).toBe(false);
  });
});

describe('never twice (FR-936)', () => {
  it('puts the hidden marker (spec folder and T-id) in each ticket and records each id', async () => {
    await seed({ ...T1, epic: 'ENG-12' });
    await run(['tickets', '--push']);
    const folder = basename(dir());
    const made = S.created();
    for (const t of ['T-001', 'T-002']) expect(made.some((i) => i.description.includes(markerFor(folder, t)))).toBe(true);
    const rec = record();
    expect(Object.keys(rec.created).sort()).toEqual(['EPIC', 'T-001', 'T-002']);
  });
  it('a rerun creates nothing', async () => {
    await seed({ ...T1, epic: 'ENG-12' });
    await run(['tickets', '--push']);
    const n = S.createdCount;
    expect((await run(['tickets', '--push'])).code).toBe(0);
    expect(S.createdCount).toBe(n);
  });
  it('after the record is lost the marker among the epic\'s children stops a second copy, and the ids are recorded again', async () => {
    await seed({ ...T1, epic: 'ENG-12' });
    await run(['tickets', '--push']);
    const ids = record().created;
    rmSync(join(dir(), 'report', 'tickets.json'));
    const n = S.createdCount;
    expect((await run(['tickets', '--push'])).code).toBe(0);
    expect(S.createdCount).toBe(n);
    expect(record().created).toMatchObject({ 'T-001': ids['T-001'], 'T-002': ids['T-002'] });
  });
  it('finds a ticket by its title and footer when Linear has rewritten the hidden marker away', async () => {
    await seed({ ...T1, epic: 'ENG-12' });
    await run(['tickets', '--push']);
    for (const i of S.created()) i.description = i.description.replace(/<!--[^>]*-->\s*/g, '');
    rmSync(join(dir(), 'report', 'tickets.json'));
    const n = S.createdCount;
    await run(['tickets', '--push']);
    expect(S.createdCount).toBe(n);
  });
  it('records each created id straight after it is created: a failure on the second ticket keeps the first', async () => {
    await seed({ ...T1, epic: 'ENG-12' });
    S.failures.push({ match: (op) => op === 'IssueCreate' && S.createdCount === 1, status: 400, times: 1 });
    const r = await run(['tickets', '--push']);
    expect(r.code).not.toBe(0);
    const rec = record();
    expect(rec.created['T-001']).toBeTruthy();
    expect(rec.created['T-002']).toBeUndefined();
    await run(['tickets', '--push']);
    expect(S.created()).toHaveLength(2);
    expect(S.created().filter((i) => i.title.startsWith('T-001')).length).toBe(1);
  });
  it('pages: finds a marker beyond the first page of the epic\'s children', async () => {
    await seed({ ...T1, epic: 'ENG-12' });
    const folder = basename(dir());
    for (let i = 0; i < 5; i++) S.issues.set(`pad-${i}`, { id: `pad-${i}`, identifier: `ENG-9${i}`, title: `other ${i}`, description: 'x', team: 'team-1', parent: 'epic-1' });
    S.issues.set('old-1', { id: 'old-1', identifier: 'ENG-80', title: 'T-001: earlier', description: `body\n\n${markerFor(folder, 'T-001')}\n\n${footerFor(folder)}`, team: 'team-1', parent: 'epic-1' });
    await run(['tickets', '--push']);
    expect(record().created['T-001']).toBe('old-1');
    expect(S.created().filter((i) => i.title.startsWith('T-001'))).toHaveLength(0);
  });
});

describe('Bearer auth, the connected person, and the footer (FR-941, FR-943)', () => {
  it('sends Authorization: Bearer <token> on every call and never the raw token', async () => {
    await seed({ ...T1, epic: 'ENG-12' });
    await run(['tickets', '--push']);
    const tok = store.read('linear').accessToken;
    expect(S.requests.length).toBeGreaterThan(3);
    for (const q of S.requests) expect(q.auth).toBe(`Bearer ${tok}`);
  });
  it('creates each ticket as the person who connected, with only the two scopes, and ends the body with "via Spec tool" and the spec name', async () => {
    await seed({ ...T1, epic: 'ENG-12' });
    await run(['tickets', '--push']);
    const folder = basename(dir());
    for (const i of S.created()) {
      expect(i.creator).toBe('u-1');
      expect(i.viaScopes).toEqual(['read', 'issues:create']);
      expect(i.description.trimEnd().endsWith(`via Spec tool: ${folder}`)).toBe(true);
    }
  });
  it('asks for no label scope: no label field is sent', async () => {
    await seed({ ...T1, epic: 'ENG-12' });
    await run(['tickets', '--push']);
    expect(JSON.stringify(S.requests)).not.toMatch(/label/i);
  });
});

describe('epic_kind project (FR-942)', () => {
  it('puts the issues in the project with no parent and no new epic issue', async () => {
    await seed({ ...T1, project: 'proj-1', epic_kind: 'project' });
    const r = await run(['tickets', '--push']);
    expect(r.code).toBe(0);
    const made = S.created();
    expect(made).toHaveLength(2);
    expect(made.every((i) => i.project === 'proj-1' && i.parent === null)).toBe(true);
    expect(made.some((i) => /^Epic:/.test(i.title))).toBe(false);
    expect(record().created.EPIC).toBe('proj-1');
    expect(record().epic).toMatchObject({ existing: true, kind: 'project', project: 'Launch' });
    expect(S.requests.filter((x) => x.op === 'IssueCreate').every((x) => x.variables.input.parentId === undefined)).toBe(true);
  });
  it('--project <id> does the same from the command line, and a rerun finds the issues by marker in the project', async () => {
    await seed(T1);
    expect((await run(['tickets', '--push', '--project', 'proj-1'])).code).toBe(0);
    const n = S.createdCount;
    rmSync(join(dir(), 'report', 'tickets.json'));
    await run(['tickets', '--push', '--project', 'proj-1']);
    expect(S.createdCount).toBe(n);
  });
  it('refuses to start when no project is set, and when the project is completed or of another workspace', async () => {
    await seed({ ...T1, epic_kind: 'project' });
    let r = await run(['tickets', '--push']);
    expect(r.code).toBe(2); expect(r.text).toMatch(/no project is set/);
    putConfig({ ...T1, epic_kind: 'project', project: 'proj-done' });
    r = await run(['tickets', '--push']);
    expect(r.code).toBe(2); expect(r.text).toMatch(/completed/);
    putConfig({ ...T1, epic_kind: 'project', project: 'proj-x' });
    r = await run(['tickets', '--push']);
    expect(r.code).toBe(2); expect(r.text).toMatch(/project "proj-x" is not a project of team ENG/);
    expect(S.created()).toHaveLength(0);
  });
  it('needs no scope beyond read and issues:create', async () => {
    await seed({ ...T1, project: 'proj-1', epic_kind: 'project' });
    await run(['tickets', '--push']);
    expect(store.read('linear').scopes).toEqual(['read', 'issues:create']);
    expect(S.created().every((i) => i.viaScopes.join() === 'read,issues:create')).toBe(true);
  });
});

describe('LINEAR_API_KEY stays as the way in when there is no connection or --use-api-key is given (FR-941)', () => {
  const keyFetch = () => { const seen = []; const f = async (url, init) => { seen.push({ url, auth: init.headers.authorization, body: JSON.parse(init.body) }); if (/children\(/.test(JSON.parse(init.body).query)) return { json: async () => ({ data: { issue: { children: { nodes: [], pageInfo: { hasNextPage: false } } } } }) }; return { json: async () => ({ data: { issueCreate: { issue: { id: `k-${seen.length}`, identifier: 'X-1' } } } }) }; }; f.seen = seen; return f; };
  it('with no connection the key is used, sent raw, exactly as before', async () => {
    const other = realpathSync(mkdtempSync(join(tmpdir(), 'lpush-nc-')));
    const f = keyFetch();
    const c = trackerClient({ kind: 'linear', team: 't' }, { env: { LINEAR_API_KEY: 'the-key' }, fetch: f, store: new ConnectionStore({ root: other, env }) });
    await c.createChild({ id: 'T-1', title: 't', body: 'b' }, 'P');
    expect(f.seen[0].auth).toBe('the-key');
    rmSync(other, { recursive: true, force: true });
  });
  it('with a connection and --use-api-key the key is used; without the flag the connection is', async () => {
    await seed({ ...T1, epic: 'ENG-12' });
    const f = keyFetch();
    const r = await run(['tickets', '--push', '--use-api-key', '--epic-parent', 'P-1'], { env: { ...env, LINEAR_API_KEY: 'the-key' }, connect: { endpoints: S.endpoints, fetch: f } });
    expect(r.code).toBe(0);
    expect(f.seen.every((x) => x.auth === 'the-key')).toBe(true);
    expect(S.created()).toHaveLength(0);
  });
  it('with neither a connection nor a key it says how to connect', () => {
    const other = realpathSync(mkdtempSync(join(tmpdir(), 'lpush-nc2-')));
    expect(() => trackerClient({ kind: 'linear', team: 't' }, { env: {}, store: new ConnectionStore({ root: other, env }) })).toThrow(/spec connect linear.*LINEAR_API_KEY/);
    rmSync(other, { recursive: true, force: true });
  });
});

describe('the status read behind the close-out screen uses the connection (FR-941)', () => {
  const closed = () => { const r = tmpRoot('lpush-dash-'); const { dir: d } = makeSpec(r, { tasks: 2, closed: {} }); withTrackerIds(d, 2); return { r, d }; };
  const seedIssues = () => { S.issues.set('lin-1', { id: 'lin-1', team: 'team-1', stateName: 'Done', stateType: 'completed' }); S.issues.set('lin-2', { id: 'lin-2', team: 'team-1', stateName: 'In Progress', stateType: 'started' }); };
  const dash = async (r, d) => {
    const dstore = new ConnectionStore({ root: r, env });
    await connectLinear({ store: dstore, config: {}, env, endpoints: S.endpoints, port: 0, openUrl: async (u) => { await fetch(S.authorize(u)); } });
    return startDashboard({ root: r, specDir: d, as: 'Eric', config: { tracker: { kind: 'linear', team: 'team-1' } }, env, model: null, trackerOptions: { endpoints: S.endpoints } });
  };
  const view = async (dd) => { for (let i = 0; i < 40; i++) { const v = (await req(dd.port, { path: '/api/view', headers: authed(dd) })).json(); if (v.closed && v.closed.tickets && !v.closed.tickets.pending) return v.closed; await new Promise((ok) => setTimeout(ok, 50)); } throw new Error('the status never settled'); };

  it('reads the ticket states with the connection\'s Bearer token', async () => {
    seedIssues();
    const { r, d } = closed();
    const dd = await dash(r, d);
    const c = await view(dd);
    expect(c.tickets).toMatchObject({ known: true, done: 1, total: 2 });
    expect(c.tickets.items.map((i) => i.label)).toEqual(['Done', 'Building']);
    expect(S.requests.filter((x) => x.op === 'States').every((x) => /^Bearer /.test(x.auth))).toBe(true);
    await dd.close(); rmSync(r, { recursive: true, force: true });
  });
  it('shows "status unknown", never an error page, when the connection is revoked', async () => {
    seedIssues();
    const { r, d } = closed();
    const dd = await dash(r, d);
    S.revokeAll();
    const resp = await req(dd.port, { path: '/api/view', headers: authed(dd) });
    expect(resp.status).toBe(200);
    const c = await view(dd);
    expect(c.tickets.known).toBe(false);
    expect(c.tickets.items.map((i) => i.label)).toEqual(['Status unknown', 'Status unknown']);
    await dd.close(); rmSync(r, { recursive: true, force: true });
  });
  it('shows "status unknown" when there is no connection and no key', async () => {
    const { r, d } = closed();
    const dd = await startDashboard({ root: r, specDir: d, as: 'Eric', config: { tracker: { kind: 'linear', team: 'team-1' } }, env, model: null, trackerOptions: { endpoints: S.endpoints } });
    const c = await view(dd);
    expect(c.tickets.known).toBe(false);
    expect(c.tickets.items.every((i) => i.label === 'Status unknown')).toBe(true);
    await dd.close(); rmSync(r, { recursive: true, force: true });
  });
});

// R: FR-935
// R: FR-936
// R: FR-941
// R: FR-942
// R: FR-943
