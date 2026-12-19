import { describe, it, expect, afterEach } from 'vitest';
import { execFileSync } from 'node:child_process';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { mkdirSync, writeFileSync, readFileSync, readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { Sessions } from '../src/auth/sessions.mjs';
import { AccessList } from '../src/auth/access.mjs';
import { ConnectionStore } from '../src/connectors/store.mjs';
import { startAuth } from './helpers/auth-fixture.mjs';
import { req } from './helpers/dash-fixture.mjs';
import * as tiles from '../src/dashboard/tiles.mjs';

// all behind the sign-in of spec 013 on both listeners and with no credential in any answer or log line (FR-1803).
// GitHub is a test double: a fetch the dashboard is handed, which answers the few GET paths the routes read.

const FAKE = 'ghp_PLANTEDFAKETOKEN0123456789abcdefABCDEF';
const SPEC = '019-tile-home';
const open = [];
afterEach(async () => { while (open.length) await open.pop().close(); });

const T = (n) => `2026-12-19T0${n}:00:00Z`;
function githubDouble({ failWith = null, failPath = null } = {}) {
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
    if (failPath && failPath.test(new URL(url).pathname)) return json({ message: "boom" }, 500);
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

async function go({ gh = githubDouble(), connect = true, config = {}, env = {}, cacheNow = null } = {}) {
  const a = await startAuth({ config: { evidence_repos: ['acme/app'], ...config }, env: { SPEC_CONNECTOR_KEY: 'tile-home-test-key', ...env }, authExtra: { githubFetch: gh.fetch, githubSessionOpts: { sleep: async () => {}, backoffMs: 1 }, ...(cacheNow ? { tilesNow: cacheNow } : {}) } });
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

// Task: T-1820. The tile routes must answer fast: concurrent reads, a small in-memory cache, one shared fetch.
// Part 1 is a pure timing test against a fake GitHub that adds 300 ms to every call. Part 2 runs the real routes.

const LATENCY = 300;
const BUDGET = 4000;
const REPO = 'acme/app';
const SPEC_NAME = '020-fast-spec';

/** A fake GitHub client ({ get }) that costs `latency` ms per call and keeps the paths it was asked for. */
function fakeGh({ latency = LATENCY, count = 30 } = {}) {
  const calls = [];
  const prs = [];
  for (let n = 1; n <= count; n++) {
    // 1..10 match by branch (no extra reads), 11..15 by a file in the spec folder, 16.. do not belong
    const ref = n <= 10 ? `spec/020-pr${n}` : `feature/x${n}`;
    prs.push({ number: n, title: `pr ${n}`, html_url: `https://github.com/${REPO}/pull/${n}`, head: { ref, sha: `sha${n}` }, user: { login: 'kira' }, created_at: '2026-12-19T01:00:00Z', updated_at: `2026-12-19T02:00:${String(n).padStart(2, '0')}Z`, merged_at: null });
  }
  const files = (n) => (n >= 11 && n <= 15 ? [{ filename: `specs/${SPEC_NAME}/spec.md` }] : [{ filename: 'src/other.mjs' }]);
  const gh = {
    calls, prs,
    async get(path) {
      calls.push(path);
      await new Promise((r) => setTimeout(r, latency));
      const p = path.split('?')[0];
      let m;
      if (p === `/repos/${REPO}/pulls`) return prs.map((x) => ({ ...x }));
      if ((m = /\/pulls\/(\d+)\/files$/.exec(p))) return files(Number(m[1]));
      if (/\/pulls\/\d+\/commits$/.test(p)) return [];
      if ((m = /\/commits\/(\w+)\/check-runs$/.exec(p))) return { check_runs: [{ name: `ci-${m[1]}`, status: 'completed', conclusion: 'success', completed_at: '2026-12-19T03:00:00Z', html_url: 'x' }] };
      if (/\/pulls\/\d+\/reviews$/.test(p)) return [{ user: { login: 'ada' }, submitted_at: '2026-12-19T03:00:00Z' }];
      if (/\/issues\/\d+\/events$/.test(p)) return [];
      throw new Error(`unexpected ${path}`);
    },
  };
  return gh;
}
const specOf = () => { const root = mkdtempSync(join(tmpdir(), 'tiles-fast-spec-')); return { name: SPEC_NAME, dir: join(root, 'specs', SPEC_NAME), root }; };
/** Resolves with the elapsed ms, or rejects at the budget, so the old code fails fast instead of running for half a minute. */
const within = async (fn, budget) => {
  const t0 = Date.now(); let timer;
  const cap = new Promise((_, rej) => { timer = setTimeout(() => rej(new Error(`over the ${budget} ms budget`)), budget); });
  try { await Promise.race([fn(), cap]); } finally { clearTimeout(timer); }
  return Date.now() - t0;
};

describe('speed of the tile reads (T-1820)', () => {
  it('GET /api/tests work: 30 PRs at 300 ms a call finish inside 4 s', async () => {
    const gh = fakeGh(); const spec = specOf();
    const took = await within(async () => { const runs = await tiles.testsOf({ gh, repo: REPO, spec }); expect(runs).toHaveLength(15); }, BUDGET);
    expect(took).toBeLessThan(BUDGET);
  }, 60000);

  it('GET /api/activity work: 30 PRs at 300 ms a call finish inside 4 s', async () => {
    const gh = fakeGh(); const spec = specOf();
    const took = await within(async () => { const out = await tiles.activityOf({ gh, repo: REPO, spec }); expect(out.entries.filter((e) => e.event === 'reviewed')).toHaveLength(15); }, BUDGET);
    expect(took).toBeLessThan(BUDGET);
  }, 60000);

  it('never has more than about 6 GitHub reads in flight', async () => {
    const gh = fakeGh({ latency: 20 }); let live = 0; let peak = 0; const inner = gh.get.bind(gh);
    gh.get = async (p) => { live++; peak = Math.max(peak, live); try { return await inner(p); } finally { live--; } };
    await tiles.testsOf({ gh, repo: REPO, spec: specOf() });
    expect(peak).toBeGreaterThan(1);
    expect(peak).toBeLessThanOrEqual(6);
  });

  it('an unchanged PR is not re-read, a PR with a new updated_at is', async () => {
    const gh = fakeGh({ latency: 0 }); const spec = specOf(); const cache = new tiles.TileCache(); const scope = 'conn-a';
    await tiles.testsOf({ gh, repo: REPO, spec, cache, scope });
    const first = gh.calls.length;
    expect(first).toBe(1 + 20 + 15); // the list, files for the 20 branch-less PRs, check runs for the 15 that belong
    gh.calls.length = 0;
    await tiles.testsOf({ gh, repo: REPO, spec, cache, scope });
    expect(gh.calls).toEqual([`/repos/${REPO}/pulls?state=all&sort=updated&direction=desc&per_page=30`]); // only the list itself
    gh.prs.find((x) => x.number === 12).updated_at = '2026-12-19T09:00:00Z';
    gh.calls.length = 0;
    await tiles.testsOf({ gh, repo: REPO, spec, cache, scope });
    expect(gh.calls.filter((c) => !c.includes('/pulls?'))).toEqual([`/repos/${REPO}/pulls/12/files?per_page=100`, `/repos/${REPO}/commits/sha12/check-runs?per_page=100`]);
  });

  it('a new head sha re-reads that PR too, and another connection never sees this connection’s entries', async () => {
    const gh = fakeGh({ latency: 0 }); const spec = specOf(); const cache = new tiles.TileCache();
    await tiles.testsOf({ gh, repo: REPO, spec, cache, scope: 'conn-a' });
    gh.calls.length = 0;
    await tiles.testsOf({ gh, repo: REPO, spec, cache, scope: 'conn-b' });
    expect(gh.calls.length).toBe(1 + 20 + 15); // the same repo through another connection reads everything again
    gh.prs.find((x) => x.number === 3).head.sha = 'newsha3';
    gh.calls.length = 0;
    await tiles.testsOf({ gh, repo: REPO, spec, cache, scope: 'conn-b' });
    expect(gh.calls.filter((c) => !c.includes('/pulls?'))).toEqual([`/repos/${REPO}/commits/newsha3/check-runs?per_page=100`]);
  });

  it('a check run that is still running is not kept past the fresh window', async () => {
    let t = 1000; const cache = new tiles.TileCache({ now: () => t });
    const gh = fakeGh({ latency: 0 }); const orig = gh.get.bind(gh); let running = true;
    gh.get = async (p) => (/check-runs/.test(p) && running ? (gh.calls.push(p), { check_runs: [{ name: 'ci', status: 'in_progress', started_at: '2026-12-19T03:00:00Z' }] }) : orig(p));
    const spec = specOf();
    await tiles.testsOf({ gh, repo: REPO, spec, cache, scope: 's' });
    running = false; gh.calls.length = 0; t += 61000;
    const runs = await tiles.testsOf({ gh, repo: REPO, spec, cache, scope: 's' });
    expect(runs.every((r) => r.conclusion === 'pass')).toBe(true);
  });
});

describe('the routes cache and share (T-1820)', () => {
  const pullsListed = (a) => a.gh.calls.filter((c) => /\/repos\/acme\/app\/pulls\?/.test(c.url)).length;

  it('a warm second request of each route makes 0 GitHub calls and returns the same answer', async () => {
    const a = await go(); history(a.repo.root);
    for (const route of ['/api/tests', '/api/activity']) {
      const one = await a.local(`${route}?spec=${SPEC}`);
      expect(one.status).toBe(200);
      const n = a.gh.calls.length;
      expect(n).toBeGreaterThan(0);
      const two = await a.local(`${route}?spec=${SPEC}`);
      expect(a.gh.calls.length).toBe(n);
      expect(two.json()).toEqual(one.json());
    }
  });

  it('two concurrent identical requests make one fetch', async () => {
    const a = await go(); history(a.repo.root);
    const [x, y] = await Promise.all([a.local(`/api/tests?spec=${SPEC}`), a.local(`/api/tests?spec=${SPEC}`)]);
    expect(x.status).toBe(200);
    expect(y.json()).toEqual(x.json());
    expect(pullsListed(a)).toBe(1);
  });

  it('tests and activity share the per-PR reads (the files of a PR are read once for both)', async () => {
    const a = await go(); history(a.repo.root);
    await a.local(`/api/tests?spec=${SPEC}`);
    const filesBefore = a.gh.calls.filter((c) => /\/files/.test(c.url)).length;
    await a.local(`/api/activity?spec=${SPEC}`);
    expect(a.gh.calls.filter((c) => /\/files/.test(c.url)).length).toBe(filesBefore);
  });

  it('an answer older than a minute is served at once and refreshed behind the request', async () => {
    const a0 = { t: 1_000_000 };
    const a = await go({ cacheNow: () => a0.t }); history(a.repo.root);
    const one = await a.local(`/api/tests?spec=${SPEC}`);
    const n = a.gh.calls.length;
    a0.t += 30_000;
    await a.local(`/api/tests?spec=${SPEC}`);
    expect(a.gh.calls.length).toBe(n); // still fresh at 30 s: nothing read
    a0.t += 31_000;
    const two = await a.local(`/api/tests?spec=${SPEC}`);
    expect(two.json()).toEqual(one.json()); // the stale answer, at once
    for (let i = 0; i < 50 && pullsListed(a) < 2; i++) await new Promise((r) => setTimeout(r, 20));
    expect(pullsListed(a)).toBe(2); // and the list was read again behind it
    expect(a.gh.calls.length).toBeGreaterThan(n);
  });

  it('GitHub failing mid-way still returns what it has, plus the reason (activity)', async () => {
    const a = await go({ gh: githubDouble({ failPath: /issues\/1\/events/ }) }); history(a.repo.root);
    const r = await a.local(`/api/activity?spec=${SPEC}`);
    expect(r.status).toBe(200);
    const j = r.json();
    expect(j.entries.some((e) => e.type === 'commit')).toBe(true);
    expect(j.entries.some((e) => e.type === 'pr' && e.pr === 3 && e.event === 'merged')).toBe(true); // PR 3 was read in full
    expect(j.reason).toMatch(/GitHub/);
    expect(r.text).not.toContain(FAKE);
  });

  it('GitHub failing mid-way still returns what it has, plus the reason (tests)', async () => {
    const a = await go({ gh: githubDouble({ failPath: /commits\/sha1\/check-runs/ }) });
    const r = await a.local(`/api/tests?spec=${SPEC}`);
    expect(r.status).toBe(200);
    const j = r.json();
    expect(j.runs.map((x) => x.name)).toEqual(['docs', 'old']);
    expect(j.reason).toMatch(/GitHub/);
  });

  it('a partial answer is not kept: the next request tries again', async () => {
    let broken = true;
    const gh = githubDouble({ failPath: { test: () => broken } });
    const a = await go({ gh }); history(a.repo.root);
    const bad = await a.local(`/api/activity?spec=${SPEC}`);
    expect(bad.json().reason).not.toBeNull();
    broken = false;
    const good = await a.local(`/api/activity?spec=${SPEC}`);
    expect(good.json().reason).toBeNull();
  });
});
