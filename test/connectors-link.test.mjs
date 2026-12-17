import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { mkdtempSync, rmSync, readFileSync, writeFileSync, realpathSync, readdirSync, mkdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createHash } from 'node:crypto';
import { startLinear } from './helpers/linear-standin.mjs';
import { startGitHub } from './helpers/github-standin.mjs';
import { ConnectionStore } from '../src/connectors/store.mjs';
import { connectLinear } from '../src/connectors/linear-oauth.mjs';
import { connectGitHub } from '../src/connectors/github-device.mjs';
import { issueRefsIn, pullRequestsByTask } from '../src/connectors/link.mjs';
import { githubClientFor } from '../src/connectors/github.mjs';
import { main } from '../src/discover/spec-cli.mjs';
import { FakeModel } from '../src/discover/model.mjs';
import { SCRIPT, IDEA } from './fixtures/v2-scenario.mjs';

const HERE = dirname(fileURLToPath(import.meta.url));
let L; let G; let root; let state; let env; let store;
const pr = (number, ...messages) => ({ number, html_url: `https://github.com/acme/app/pull/${number}`, title: `change ${number}`, head: { sha: 'f'.repeat(40) }, commits: messages.map((message, i) => ({ sha: `${number}${i}`.padEnd(40, '0'), message })) });
beforeEach(async () => {
  L = await startLinear(); G = await startGitHub();
  root = realpathSync(mkdtempSync(join(tmpdir(), 'lnk-root-')));
  state = realpathSync(mkdtempSync(join(tmpdir(), 'lnk-state-')));
  env = { XDG_STATE_HOME: state, SPEC_CONNECTOR_KEY: 'link-test-key' };
  store = new ConnectionStore({ root, env });
  await connectLinear({ store, config: {}, env, endpoints: L.endpoints, port: 0, openUrl: async (u) => { await fetch(L.authorize(u)); } });
  await connectGitHub({ store, config: {}, endpoints: G.endpoints, sleep: async () => {}, openUrl: async () => { G.approveAll(); } });
  G.repos['acme/app'].pulls = [
    pr(1, 'add the jobs api\n\nTask: T-001'),
    pr(2, 'review page\n\nTask: T-002', 'fix the api again\n\nTask: T-001', 'wip, no trailer'),
    pr(3, 'docs only'),
    pr(4, 'something else\n\nTask: T-099'),
    pr(5, 'three commits\n\nTask: T-002', 'two\n\nTask: T-002', 'three\n\nTask: T-002'),
  ];
  G.repos['acme/app'].issues = { 7: { number: 7, html_url: 'https://github.com/acme/app/issues/7', title: 'the bug' }, 8: { number: 8, html_url: 'https://github.com/acme/app/pull/8', title: 'a PR', pull_request: {} } };
});
afterEach(async () => { await L.close(); await G.close(); rmSync(root, { recursive: true, force: true }); rmSync(state, { recursive: true, force: true }); });

const PLAN = {
  components: [{ id: 'api', name: 'jobs api', tool: 'node' }, { id: 'web', name: 'review page', tool: 'html' }],
  connections: [{ from: 'web', to: 'api' }], buildOrder: ['api', 'web'],
  tasks: [
    { id: 'T-001', title: 'jobs api', fr: ['FR-001'], component: 'api', test: 'POST a bad job -> 422 (the fix for https://github.com/acme/app/issues/7 and for #8)' },
    { id: 'T-002', title: 'review page', fr: ['FR-001'], component: 'web', test: 'unauthenticated GET -> 401' },
  ],
};
const run = async (args, extra = {}) => {
  const out = [];
  const code = await main(['--root', root, ...args], { cwd: root, env, model: new FakeModel({ ...SCRIPT }), out: (s) => out.push(String(s)), err: (s) => out.push(String(s)), forcedBy: extra.human ? null : 'agent', serverAnswerMode: 'lead', connect: { endpoints: L.endpoints, githubEndpoints: G.endpoints, sleep: async () => {}, backoffMs: 1, ...(extra.connect || {}) } });
  return { code, text: out.join('\n') };
};
const dir = () => join(root, 'specs', readdirSync(join(root, 'specs'))[0]);
const seed = async (tracker = { kind: 'linear', team: 'team-1', epic: 'ENG-12', repo: 'acme/app' }) => {
  writeFileSync(join(root, 'spec.config.json'), JSON.stringify({ answer_mode: 'lead', tracker }));
  await run(['start', IDEA]);
  writeFileSync(join(dir(), 'plan.json'), JSON.stringify(PLAN));
  await run(['tickets', '--push']);
};
const urlsOf = (issueId) => L.attachments.filter((a) => a.issueId === issueId).map((a) => a.url).sort();
const created = () => JSON.parse(readFileSync(join(dir(), 'report', 'tickets.json'), 'utf8')).created;

describe('spec tickets --link (FR-955)', () => {
  it('adds each pull request whose commits carry Task: T-### to that ticket in Linear, by its address', async () => {
    await seed();
    const r = await run(['tickets', '--link']);
    expect(r.code).toBe(0);
    const c = created();
    expect(urlsOf(c['T-001'])).toContain('https://github.com/acme/app/pull/1');
    expect(urlsOf(c['T-001'])).toContain('https://github.com/acme/app/pull/2');
    expect(urlsOf(c['T-002'])).toEqual(['https://github.com/acme/app/pull/2', 'https://github.com/acme/app/pull/5']);
    expect(urlsOf(c['T-001'])).not.toContain('https://github.com/acme/app/pull/3'); // no trailer
    expect(L.attachments.some((a) => /pull\/4$/.test(a.url))).toBe(false); // T-099 has no ticket
    expect(r.text).toMatch(/Nothing was written to GitHub|nothing was written to GitHub/);
  });
  it('likewise adds the issue the ticket body names, but not a pull request named as an issue, and not one that does not exist', async () => {
    await seed();
    await run(['tickets', '--link']);
    expect(urlsOf(created()['T-001'])).toContain('https://github.com/acme/app/issues/7');
    expect(urlsOf(created()['T-001']).filter((u) => /\/pull\/8$/.test(u))).toEqual([]);
  });
  it('adds each address once: a rerun adds nothing, and a pull request on two trailers is added once', async () => {
    await seed();
    await run(['tickets', '--link']);
    const n = L.attachments.length;
    const r = await run(['tickets', '--link']);
    expect(r.code).toBe(0);
    expect(L.attachments.length).toBe(n);
    expect(r.text).toMatch(/Linked 0 address\(es\) to Linear \(\d+ already there\)/);
    const all = L.attachments.map((a) => `${a.issueId} ${a.url}`);
    expect(new Set(all).size).toBe(all.length);
  });
  it('reads pages beyond the first of pull requests and of commits', async () => {
    await seed();
    const g = githubClientFor(store, { tracker: { kind: 'github', repo: 'acme/app' } }, { endpoints: G.endpoints });
    const by = await pullRequestsByTask(g, 'acme/app');
    expect([...by.keys()].sort()).toEqual(['T-001', 'T-002', 'T-099']);
    expect(by.get('T-002').map((p) => p.number)).toEqual([2, 5]);
  });
  it('writes nothing to GitHub: every request was a GET', async () => {
    await seed();
    await run(['tickets', '--link']);
    expect(G.requests.length).toBeGreaterThan(5);
    expect(G.nonGet()).toEqual([]);
  });
  it('touches only the configured repo, and refuses another one that is not listed', async () => {
    await seed();
    const before = G.requests.length;
    const r = await run(['tickets', '--link', '--repo', 'acme/other']);
    expect(r.code).toBe(2);
    expect(r.text).toMatch(/acme\/other is not listed in evidence_repos or tracker\.repo/);
    expect(G.requests.length).toBe(before);
    expect([...(G.touched || [])].filter((x) => x !== 'acme/app')).toEqual([]);
  });
  it('says what is missing: no push yet, no repo, no connection', async () => {
    writeFileSync(join(root, 'spec.config.json'), JSON.stringify({ answer_mode: 'lead', tracker: { kind: 'linear', team: 'team-1' } }));
    await run(['start', IDEA]);
    writeFileSync(join(dir(), 'plan.json'), JSON.stringify(PLAN));
    expect((await run(['tickets', '--link'])).text).toMatch(/no repo to read pull requests from/);
    writeFileSync(join(root, 'spec.config.json'), JSON.stringify({ answer_mode: 'lead', tracker: { kind: 'linear', team: 'team-1', repo: 'acme/app' } }));
    expect((await run(['tickets', '--link'])).text).toMatch(/no tickets were pushed yet/);
    mkdirSync(join(dir(), 'report'), { recursive: true });
    writeFileSync(join(dir(), 'report', 'tickets.json'), JSON.stringify({ created: { EPIC: 'epic-1', 'T-001': 'iss-x' } }));
    store.remove('github');
    expect((await run(['tickets', '--link'])).text).toMatch(/GitHub is not connected/);
  });
  it('a revoked Linear or GitHub connection stops it with exit 2 and says to connect again', async () => {
    await seed();
    G.revokeAll();
    const r = await run(['tickets', '--link']);
    expect(r.code).toBe(2);
    expect(r.text).toMatch(/spec connect github/);
  });
  it('--link and --push are two steps', async () => {
    await seed();
    expect((await run(['tickets', '--link', '--push'])).code).toBe(2);
  });
});

describe('the issue references a ticket body names', () => {
  it('finds owner/name#12, a github.com issue address and a bare #12 in the configured repo', () => {
    const refs = issueRefsIn('See #12, acme/lib#3 and https://github.com/acme/app/issues/7. Not a#b, not C#4x, not 100%#', 'acme/app');
    expect(refs.map((r) => `${r.repo}#${r.number}`).sort()).toEqual(['acme/app#12', 'acme/app#7', 'acme/lib#3']);
  });
});

describe('the CI issue sync is left as it is (FR-956)', () => {
  it('every file under src/sync is byte for byte what main has, and uses the Actions GITHUB_TOKEN, not a connection', () => {
    const want = JSON.parse(readFileSync(join(HERE, 'fixtures', 'sync-hashes.json'), 'utf8'));
    for (const [f, hash] of Object.entries(want)) expect(createHash('sha256').update(readFileSync(join(HERE, '..', f))).digest('hex'), f).toBe(hash);
    expect(readdirSync(join(HERE, '..', 'src', 'sync')).map((n) => `src/sync/${n}`).sort()).toEqual(Object.keys(want).sort());
    const cli = readFileSync(join(HERE, '..', 'src', 'sync', 'cli.mjs'), 'utf8');
    expect(cli).toMatch(/GITHUB_TOKEN/);
    for (const f of Object.keys(want)) if (f.endsWith('.mjs')) expect(readFileSync(join(HERE, '..', f), 'utf8'), f).not.toMatch(/connectors\//);
  });
});

// R: FR-955
// R: FR-956
