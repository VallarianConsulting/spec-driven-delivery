import { describe, it, expect, afterEach } from 'vitest';
import { execFileSync } from 'node:child_process';
import { mkdirSync, writeFileSync, readFileSync, readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { Sessions } from '../src/auth/sessions.mjs';
import { AccessList } from '../src/auth/access.mjs';
import { ConnectionStore } from '../src/connectors/store.mjs';
import { startAuth } from './helpers/auth-fixture.mjs';
import { req } from './helpers/dash-fixture.mjs';

// Spec 019, the server side: GET /api/tests (FR-1808), GET /api/activity (FR-1809), GET and PUT /api/layout (FR-1802),
// all behind the sign-in of spec 013 on both listeners and with no credential in any answer or log line (FR-1803).
// GitHub is a test double: a fetch the dashboard is handed, which answers the few GET paths the routes read.

const FAKE = 'ghp_PLANTEDFAKETOKEN0123456789abcdefABCDEF';
const SPEC = '019-tile-home';
const open = [];
afterEach(async () => { while (open.length) await open.pop().close(); });

const T = (n) => `2026-12-19T0${n}:00:00Z`;
function githubDouble({ failWith = null } = {}) {
  const calls = [];
  const pr = (number, ref, sha, extra = {}) => ({ number, title: `pr ${number}`, html_url: `https://github.com/acme/app/pull/${number}`, head: { ref, sha }, user: { login: 'kira' }, created_at: T(1), merged_at: null, ...extra });
  const prs = [pr(1, 'spec/019-server', 'sha1'), pr(2, 'feature/other', 'sha2'), pr(3, 'misc', 'sha3', { merged_at: T(6), merged_by: { login: 'eric' } })];
  const files = { 1: [], 2: [{ filename: 'src/other.mjs' }], 3: [{ filename: `specs/${SPEC}/spec.md` }] };
  const checks = {
    sha1: [{ name: 'unit', status: 'completed', conclusion: 'success', completed_at: T(3), html_url: 'https://github.com/acme/app/runs/1' }, { name: 'lint', status: 'in_progress', conclusion: null, started_at: T(4), html_url: 'https://github.com/acme/app/runs/2' }, { name: 'e2e', status: 'completed', conclusion: 'failure', completed_at: T(2), html_url: 'https://github.com/acme/app/runs/3' }],
    sha2: [{ name: 'other-pr-run', status: 'completed', conclusion: 'success', completed_at: T(5), html_url: 'x' }],
    sha3: [{ name: 'docs', status: 'completed', conclusion: 'skipped', completed_at: '2026-12-19T01:30:00Z', html_url: 'https://github.com/acme/app/runs/5' }, { name: 'old', status: 'completed', conclusion: 'success', completed_at: T(1), html_url: 'https://github.com/acme/app/runs/4' }],
  };
  const json = (b, status = 200) => new Response(JSON.stringify(b), { status, headers: { 'content-type': 'application/json' } });
  const fetch = async (url, opts = {}) => {
    calls.push({ url: String(url), method: opts.method, auth: opts.headers && opts.headers.authorization });
    if (failWith) return json({ message: `boom ${failWith}` }, 500);
    const p = new URL(url).pathname;
    let m;
    if (p === '/repos/acme/app/pulls') return json(prs);
    if ((m = /^\/repos\/acme\/app\/pulls\/(\d+)\/files$/.exec(p))) return json(files[m[1]] || []);
    if (/^\/repos\/acme\/app\/pulls\/\d+\/commits$/.test(p)) return json([]);
    if ((m = /^\/repos\/acme\/app\/commits\/(\w+)\/check-runs$/.exec(p))) return json({ check_runs: checks[m[1]] || [] });
    if ((m = /^\/repos\/acme\/app\/pulls\/(\d+)\/reviews$/.exec(p))) return json(m[1] === '1' ? [{ user: { login: 'ada' }, state: 'APPROVED', submitted_at: T(5) }] : []);
    if ((m = /^\/repos\/acme\/app\/issues\/(\d+)\/events$/.exec(p))) return json(m[1] === '3' ? [{ event: 'merged', actor: { login: 'eric' }, created_at: T(6) }] : []);
    return json({ message: 'Not Found' }, 404);
  };
  return { fetch, calls };
}

async function go({ gh = githubDouble(), connect = true, config = {}, env = {} } = {}) {
  const a = await startAuth({ config: { evidence_repos: ['acme/app'], ...config }, env: { SPEC_CONNECTOR_KEY: 'tile-home-test-key', ...env }, authExtra: { githubFetch: gh.fetch, githubSessionOpts: { sleep: async () => {}, backoffMs: 1 } } });
  open.push(a);
  if (connect) new ConnectionStore({ root: a.repo.root, env: a.env }).write('github', { service: 'github', accessToken: FAKE, expiresAt: Date.now() + 3 * 3600 * 1000 });
  a.gh = gh;
  mkdirSync(join(a.repo.root, 'specs', SPEC), { recursive: true }); // the spec's folder, as the repo has it (history() puts git under it)
  writeFileSync(join(a.repo.root, 'specs', SPEC, 'spec.md'), '---\npaths:\n  - src/dashboard/\n---\n# Spec\n\nStatus: DRAFT\n');
  return a;
}
const made = async (a, login) => { await new AccessList(a.dir, { now: () => a.clock.t }).allow(login); return (await new Sessions(a.dir, { now: () => a.clock.t }).create({ login, id: login.length })).value; };

// a git history for the spec: written, approved, then code in its paths
function history(root, { extraCommits = 0 } = {}) {
  const env = { ...process.env, GIT_AUTHOR_NAME: 'Kira-2', GIT_AUTHOR_EMAIL: 'k@x.test', GIT_COMMITTER_NAME: 'Kira-2', GIT_COMMITTER_EMAIL: 'k@x.test' };
  const g = (args, date) => execFileSync('git', ['-C', root, ...args], { env: { ...env, GIT_AUTHOR_DATE: date, GIT_COMMITTER_DATE: date }, stdio: 'pipe' });
  const dir = join(root, 'specs', SPEC);
  mkdirSync(dir, { recursive: true });
  g(['init', '-q', '-b', 'main'], T(1));
  writeFileSync(join(dir, 'spec.md'), '---\npaths:\n  - src/dashboard/\n---\n# Spec\n\nStatus: DRAFT\n');
  g(['add', '-A'], T(1)); g(['commit', '-q', '-m', 'spec 019 (DRAFT)'], T(1));
  writeFileSync(join(dir, 'spec.md'), '---\npaths:\n  - src/dashboard/\n---\n# Spec\n\nStatus: APPROVED\n');
  g(['add', '-A'], T(2)); g(['commit', '-q', '-m', 'spec 019: approved'], T(2));
  mkdirSync(join(root, 'src/dashboard'), { recursive: true });
  writeFileSync(join(root, 'src/dashboard/x.mjs'), 'export {};\n');
  g(['add', '-A'], T(4)); g(['commit', '-q', '-m', 'dashboard: tiles'], T(4));
  for (let i = 0; i < extraCommits; i++) { writeFileSync(join(root, 'src/dashboard/x.mjs'), `export const n = ${i};\n`); g(['commit', '-q', '-a', '-m', `bulk ${i}`], '2026-12-18T01:00:00Z'); }
}

const ROUTES = ['/api/tests', '/api/activity', '/api/layout'];
const GOOD = { tiles: [{ id: 'cost', size: '2x1', order: 0 }, { id: 'tests', size: '1x1', order: 1 }] };

describe('GET /api/tests (spec 019 FR-1808)', () => {
  // R: FR-1808
  it('returns the check runs of the PRs that belong to the spec, newest first, each with name, conclusion, when and link', async () => {
    const a = await go();
    const ada = await made(a, 'ada');
    const r = await a.pub(`/api/tests?spec=${SPEC}`, { session: ada });
    expect(r.status).toBe(200);
    const j = r.json();
    expect(j.reason).toBeNull();
    expect(j.runs.map((x) => [x.name, x.conclusion])).toEqual([['lint', 'pending'], ['unit', 'pass'], ['e2e', 'fail'], ['docs', 'skipped'], ['old', 'pass']]);
    expect(j.runs[0]).toEqual({ name: 'lint', conclusion: 'pending', when: '2026-12-19T04:00:00.000Z', link: 'https://github.com/acme/app/runs/2', pr: 1 });
    expect(j.runs.some((x) => x.name === 'other-pr-run')).toBe(false); // PR 2 is not this spec's
  });
  // R: FR-1808
  it('with no GitHub connection it answers 200 with an empty list and a reason, never an error', async () => {
    const a = await go({ connect: false });
    const r = await a.local(`/api/tests?spec=${SPEC}`);
    expect(r.status).toBe(200);
    expect(r.json().runs).toEqual([]);
    expect(r.json().reason).toMatch(/GitHub/);
  });
  // R: FR-1808
  it('a spec this server does not have is a 404, and the request never names a path', async () => {
    const a = await go();
    expect((await a.local('/api/tests?spec=no-such-spec')).status).toBe(404);
    expect((await a.local('/api/tests?spec=../../etc')).status).toBe(404);
  });
  // R: FR-1808
  it('reads GitHub with GET only, as the connection, and a GitHub failure is a fixed 502 that does not repeat what GitHub said', async () => {
    const a = await go({ gh: githubDouble({ failWith: FAKE }) });
    const r = await a.local(`/api/tests?spec=${SPEC}`);
    expect(r.status).toBe(502);
    expect(r.text).not.toContain(FAKE);
    expect(r.text).not.toMatch(/boom/);
    const ok = await go();
    await ok.local(`/api/tests?spec=${SPEC}`);
    expect(ok.gh.calls.length).toBeGreaterThan(0);
    for (const c of ok.gh.calls) expect(c.method).toBe('GET');
  });
});

describe('GET /api/activity (spec 019 FR-1809)', () => {
  // R: FR-1809
  it('lists commits, PR events and stage changes, each with who and when, newest first', async () => {
    const a = await go();
    history(a.repo.root);
    const r = await a.local(`/api/activity?spec=${SPEC}`);
    expect(r.status).toBe(200);
    const { entries, reason } = r.json();
    expect(reason).toBeNull();
    for (const e of entries) { expect(typeof e.who).toBe('string'); expect(Number.isNaN(Date.parse(e.when))).toBe(false); }
    const whens = entries.map((e) => Date.parse(e.when));
    expect(whens).toEqual([...whens].sort((x, y) => y - x));
    const has = (type, event) => entries.some((e) => e.type === type && e.event === event);
    expect(entries.filter((e) => e.type === 'commit').map((e) => e.what)).toEqual(expect.arrayContaining(['spec 019: approved', 'spec 019 (DRAFT)', 'dashboard: tiles']));
    for (const [t, ev] of [['stage', 'written'], ['stage', 'approved'], ['pr', 'opened'], ['pr', 'reviewed'], ['pr', 'merged']]) expect(has(t, ev), `${t} ${ev}`).toBe(true);
    expect(entries.find((e) => e.type === 'pr' && e.event === 'reviewed').who).toBe('ada');
    expect(entries.find((e) => e.type === 'pr' && e.event === 'merged').who).toBe('eric');
    expect(entries.find((e) => e.type === 'stage' && e.event === 'approved').who).toBe('Kira-2');
  });
  // R: FR-1809
  it('is capped at 200, and stores nothing new', async () => {
    const a = await go();
    history(a.repo.root, { extraCommits: 205 });
    const before = (d) => { try { return readdirSync(d).sort().join(); } catch { return ''; } };
    const stateBefore = before(a.dir);
    const r = await a.local(`/api/activity?spec=${SPEC}`);
    expect(r.json().entries).toHaveLength(200);
    expect(before(a.dir)).toBe(stateBefore);
    expect(readdirSync(a.repo.root).sort().join()).toBe(['.git', 'specs', 'src'].join());
  }, 60000);
  // R: FR-1809
  it('with no GitHub connection the git entries still come, and the reason says the PR events are missing', async () => {
    const a = await go({ connect: false });
    history(a.repo.root);
    const j = (await a.local(`/api/activity?spec=${SPEC}`)).json();
    expect(j.entries.some((e) => e.type === 'commit')).toBe(true);
    expect(j.entries.some((e) => e.type === 'pr')).toBe(false);
    expect(j.reason).toMatch(/GitHub/);
  });
});

describe('GET and PUT /api/layout (spec 019 FR-1802)', () => {
  // R: FR-1802
  it('a person with nothing saved gets the default set: Spec progress, Activity, Connections, Open questions, Tests, Cost, Tickets', async () => {
    const a = await go();
    const ada = await made(a, 'ada');
    const j = (await a.pub('/api/layout', { session: ada })).json();
    expect(j.tiles.map((t) => t.id)).toEqual(['spec-progress', 'activity', 'connections', 'open-questions', 'tests', 'cost', 'tickets']);
    for (const t of j.tiles) expect(['1x1', '2x1', '2x2']).toContain(t.size);
    expect(j.saved).toBe(false);
  });
  // R: FR-1802
  it('is saved per person on the server: it comes back after sign-out and a new session, and after a restart, and is not another person\'s', async () => {
    const a = await go();
    const ada = await made(a, 'ada'); const bob = await made(a, 'bob');
    const put = await a.pub('/api/layout', { method: 'PUT', session: ada, body: GOOD });
    expect(put.status).toBe(200);
    expect((await a.pub('/api/layout', { session: ada })).json()).toEqual({ tiles: GOOD.tiles, saved: true });
    expect((await a.pub('/api/layout', { session: bob })).json().saved).toBe(false);
    await a.pub('/api/signout', { method: 'POST', session: ada, body: {} });
    const again = await made(a, 'ada'); // another browser, a new session
    expect((await a.pub('/api/layout', { session: again })).json().tiles).toEqual(GOOD.tiles);
    await a.restart();
    expect((await a.pub('/api/layout', { session: again })).json().tiles).toEqual(GOOD.tiles);
    expect(statSync(join(a.dir, 'layouts.json')).mode & 0o777).toBe(0o600);
  });
  // R: FR-1802
  it('the person is the signed-in one: a name or key in the body or the query changes nothing', async () => {
    const a = await go();
    const ada = await made(a, 'ada'); const bob = await made(a, 'bob');
    const r = await a.pub('/api/layout?person=bob&as=bob', { method: 'PUT', session: ada, body: { ...GOOD, person: 'bob' } });
    expect(r.status).toBe(400);
    await a.pub('/api/layout?person=bob', { method: 'PUT', session: ada, body: GOOD });
    expect((await a.pub('/api/layout', { session: bob })).json().saved).toBe(false);
  });
  // R: FR-1802
  it('refuses anything that is not a known tile, a known size, a sane count and order', async () => {
    const a = await go();
    const ada = await made(a, 'ada');
    const all = ['spec-progress', 'open-questions', 'mini-graph', 'tickets', 'cost', 'connections', 'tests', 'activity'];
    const bad = [
      { tiles: [{ id: 'nope', size: '1x1', order: 0 }] },
      { tiles: [{ id: 'cost', size: '3x3', order: 0 }] },
      { tiles: [{ id: 'cost', size: '1x1', order: 0 }, { id: 'cost', size: '1x1', order: 1 }] },
      { tiles: [{ id: 'cost', size: '1x1', order: 5 }] },
      { tiles: [{ id: 'cost', size: '1x1', order: 0, extra: 1 }] },
      { tiles: [...all, 'cost'].map((id, i) => ({ id, size: '1x1', order: i })) },
      { tiles: 'cost' }, { tiles: null }, { nope: [] }, [], null, 'x',
      { tiles: [{ id: '__proto__', size: '1x1', order: 0 }] },
    ];
    for (const body of bad) expect((await a.pub('/api/layout', { method: 'PUT', session: ada, body })).status, JSON.stringify(body)).toBe(400);
    expect((await a.pub('/api/layout', { session: ada })).json().saved).toBe(false); // nothing of that was kept
    const full = { tiles: all.map((id, i) => ({ id, size: '2x2', order: i })) };
    expect((await a.pub('/api/layout', { method: 'PUT', session: ada, body: full })).status).toBe(200);
    expect((await a.pub('/api/layout', { method: 'PUT', session: ada, body: { tiles: [] } })).status).toBe(200); // a person may empty their home
    const big = await a.pub('/api/layout', { method: 'PUT', session: ada, body: { tiles: [], pad: 'x'.repeat(70 * 1024) } });
    expect(big.status).toBe(413);
    const ct = await a.pub('/api/layout', { method: 'PUT', session: ada, body: GOOD, headers: { 'content-type': 'text/plain' } });
    expect(ct.status).toBe(415);
    const junk = await a.pub('/api/layout', { method: 'PUT', session: ada, body: '{not json' });
    expect(junk.status).toBe(400);
  });
  // R: FR-1802
  it('on the local listener it is kept for the operator, under the token and the local Origin', async () => {
    const a = await go();
    expect((await a.local('/api/layout', { method: 'PUT', body: GOOD })).status).toBe(200);
    expect((await a.local('/api/layout')).json().tiles).toEqual(GOOD.tiles);
  });
});

describe('the new routes are behind the sign-in (spec 019 FR-1803)', () => {
  // R: FR-1803
  it('answer 401 when signed out on the public listener (even with the dashboard token) and on the local listener with no token', async () => {
    const a = await go();
    const t = a.d.token;
    for (const p of ROUTES) {
      for (const h of [undefined, { 'x-spec-token': t }, { cookie: `spec_token_${a.d.port}=${t}` }]) {
        const r = await a.pub(p, { headers: h });
        expect(r.status, `public ${p}`).toBe(401);
        expect(r.text).not.toMatch(/tiles|runs|entries/);
      }
      expect((await a.local(p, { token: false })).status, `local ${p}`).toBe(401);
      expect((await a.local(p, { token: false, headers: { 'x-spec-token': 'wrong' } })).status, `local wrong ${p}`).toBe(401);
    }
    expect((await a.pub('/api/layout', { method: 'PUT', body: GOOD, headers: { 'x-spec-token': t } })).status).toBe(401);
    expect((await a.local('/api/layout', { method: 'PUT', body: GOOD, token: false })).status).toBe(401);
  });
  // R: FR-1803
  it('a signed-in person is let in on the public listener to every one of them', async () => {
    const a = await go();
    const ada = await made(a, 'ada');
    for (const p of ['/api/tests', '/api/activity', '/api/layout']) expect((await a.pub(`${p}?spec=${SPEC}`, { session: ada })).status, p).toBe(200);
  });
  // R: FR-1803
  it('PUT keeps the rules of the existing writes: the public Origin on the public listener, an Origin on the local one', async () => {
    const a = await go();
    const ada = await made(a, 'ada');
    expect((await a.pub('/api/layout', { method: 'PUT', session: ada, body: GOOD, origin: 'https://evil.example' })).status).toBe(403);
    expect((await a.pub('/api/layout', { method: 'PUT', session: ada, body: GOOD, origin: null })).status).toBe(403);
    expect((await a.local('/api/layout', { method: 'PUT', body: GOOD, headers: { origin: 'http://evil.example' } })).status).toBe(403);
    const noOrigin = await req(a.d.port, { method: 'PUT', path: '/api/layout', body: GOOD, headers: { 'x-spec-token': a.d.token, 'content-type': 'application/json' } });
    expect(noOrigin.status).toBe(403);
    expect((await a.pub('/api/layout', { session: ada })).json().saved).toBe(false); // none of those saved anything
  });
  // R: FR-1803
  it('no response, no sign-in log and nothing printed contains the planted GitHub token, on success or on a GitHub failure', async () => {
    const seen = [];
    const hook = (o, k) => { const orig = o[k]; o[k] = (...args) => { seen.push(args.map(String).join(' ')); return orig.apply(o, args); }; return () => { o[k] = orig; }; };
    const undo = [hook(process.stdout, 'write'), hook(process.stderr, 'write'), hook(console, 'log'), hook(console, 'error'), hook(console, 'warn')];
    try {
      for (const failWith of [null, FAKE]) {
        const a = await go({ gh: githubDouble({ failWith }) });
        history(a.repo.root);
        const ada = await made(a, 'ada');
        for (const p of ROUTES) { await a.pub(`${p}?spec=${SPEC}`, { session: ada }); await a.local(`${p}?spec=${SPEC}`); await a.pub(p); await a.local(p, { token: false }); }
        await a.pub('/api/layout', { method: 'PUT', session: ada, body: GOOD });
        await a.local('/api/layout', { method: 'PUT', body: { tiles: 'x' } });
        expect(a.responses.length).toBeGreaterThan(10);
        // the routes really answered (a 404 would hold no token either): the data on success, the fixed 502 on a GitHub failure
        const got = (path, status) => a.responses.some((r) => r.path.startsWith(path) && r.status === status);
        expect(got('/api/tests', failWith ? 502 : 200)).toBe(true);
        expect(got('/api/activity', failWith ? 502 : 200) || got('/api/activity', 200)).toBe(true);
        expect(got('/api/layout', 200)).toBe(true);
        for (const r of a.responses) expect(JSON.stringify([r.headers, r.text]), `${r.via} ${r.method} ${r.path}`).not.toContain(FAKE);
        for (const f of readdirSync(a.dir)) { if (f.endsWith('.json') || f.endsWith('.log') || f.endsWith('.txt')) expect(readFileSync(join(a.dir, f), 'utf8'), f).not.toContain(FAKE); }
        expect(a.notices.join('\n')).not.toContain(FAKE);
      }
    } finally { undo.forEach((u) => u()); }
    expect(seen.join('\n')).not.toContain(FAKE);
  }, 30000);
});
