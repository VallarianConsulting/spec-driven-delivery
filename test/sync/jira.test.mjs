import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { startMockJira } from './mock-jira.mjs';
import { startMockGithub } from './mock-github.mjs';
import { createJiraTracker } from '../../src/sync/jira.mjs';
import { createPrSource } from '../../src/sync/prs.mjs';
import { syncTasks, closeMergedPr } from '../../src/sync/sync.mjs';
import { TrackerError } from '../../src/sync/http.mjs';

const task = (over = {}) => ({
  id: 'T-001',
  title: 'parser',
  text: 'parser — src/a.mjs and the tests',
  frs: ['FR-001'],
  done: false,
  specDir: 'specs/009-demo',
  statements: { 'FR-001': 'When a thing happens, the system shall do X.' },
  ...over,
});
const writesOf = (jira, from) => jira.since(from).filter((r) => r.method !== 'GET' && r.path !== '/rest/api/3/search/jql');

let jira, tracker;
beforeEach(async () => {
  jira = await startMockJira();
  tracker = createJiraTracker({ baseUrl: jira.baseUrl, email: jira.email, apiToken: jira.apiToken, project: jira.project, maxResults: 2, specUrlBase: 'https://github.com/acme/widgets/blob/main' });
});
afterEach(() => jira.close());

// R: FR-209
describe('Jira create (FR-209)', () => {
  it('POSTs /rest/api/3/issue with summary, ADF description (text, FR statement, spec link) and both labels', async () => {
    const res = await syncTasks(tracker, [task()]);
    expect(res.created).toEqual(['T-001']);
    const post = jira.state.requests.find((r) => r.method === 'POST' && r.path === '/rest/api/3/issue');
    const f = post.body.fields;
    expect(f.project).toEqual({ key: 'SDD' });
    expect(f.issuetype).toEqual({ name: 'Task' });
    expect(f.summary).toBe('T-001 parser');
    expect(f.labels).toEqual(['sdd-task', 'sdd-T-001']);
    expect(f.description).toMatchObject({ type: 'doc', version: 1 });
    const text = JSON.stringify(f.description);
    expect(text).toContain('parser — src/a.mjs and the tests');
    expect(text).toContain('When a thing happens, the system shall do X.');
    expect(text).toContain('https://github.com/acme/widgets/blob/main/specs/009-demo/spec.md');
    expect(f.description.content.some((n) => n.type === 'bulletList')).toBe(true);
  });
});

// R: FR-210
describe('Jira idempotent and update (FR-210)', () => {
  it('a rerun creates nothing and updates nothing', async () => {
    await syncTasks(tracker, [task(), task({ id: 'T-002', title: 'second', text: 'second', frs: [], statements: {} })]);
    const before = jira.mark();
    const again = await syncTasks(tracker, [task(), task({ id: 'T-002', title: 'second', text: 'second', frs: [], statements: {} })]);
    expect(again.created).toEqual([]);
    expect(again.updated).toEqual([]);
    expect(writesOf(jira, before)).toEqual([]);
    expect(jira.state.issues).toHaveLength(2);
  });

  it('a changed title PUTs the matched issue and creates no duplicate', async () => {
    await syncTasks(tracker, [task()]);
    const res = await syncTasks(tracker, [task({ title: 'parser, renamed', text: 'parser, renamed — src/a.mjs' })]);
    expect(res.created).toEqual([]);
    expect(res.updated).toEqual(['T-001']);
    expect(jira.state.issues).toHaveLength(1);
    expect(jira.state.issues[0].fields.summary).toBe('T-001 parser, renamed');
    const put = jira.state.requests.find((r) => r.method === 'PUT');
    expect(put.path).toBe('/rest/api/3/issue/SDD-1');
    expect(put.body.fields.labels).toBeUndefined();
  });
});

// R: FR-212
describe('Jira search endpoint (FR-212)', () => {
  it('uses POST /rest/api/3/search/jql, follows nextPageToken, never the removed /search', async () => {
    const tasks = [1, 2, 3, 4, 5].map((n) => task({ id: `T-00${n}`, title: `t${n}`, text: `t${n}`, frs: [], statements: {} }));
    await syncTasks(tracker, tasks);
    const before = jira.mark();
    const again = await syncTasks(tracker, tasks);
    expect(again.created).toEqual([]);
    const searches = jira.since(before).filter((r) => r.path.startsWith('/rest/api/3/search'));
    expect(searches.every((r) => r.method === 'POST' && r.path === '/rest/api/3/search/jql')).toBe(true);
    expect(searches).toHaveLength(3);
    expect(searches[0].body.nextPageToken).toBeUndefined();
    expect(searches[1].body.nextPageToken).toBeTruthy();
    expect(searches[0].body.jql).toContain('project = "SDD"');
    expect(jira.state.requests.some((r) => r.path === '/rest/api/3/search')).toBe(false);
  });
});

// R: FR-211
describe('Jira transition on merge (FR-211)', () => {
  let gh, prs;
  beforeEach(async () => {
    gh = await startMockGithub();
    prs = createPrSource({ baseUrl: gh.baseUrl, token: gh.token, repo: gh.repo });
    await syncTasks(tracker, [task(), task({ id: 'T-002', title: 'second', text: 'second', frs: [], statements: {} })]);
  });
  afterEach(() => gh.close());

  it('a merged PR lists transitions and posts the one whose target is a done category', async () => {
    gh.state.prs.set(5, { merged: true, commits: [{ sha: 'a', message: 'x\n\nTask: T-001' }] });
    const res = await closeMergedPr(tracker, prs, 5);
    expect(res.closed).toEqual(['T-001']);
    expect(jira.state.requests.some((r) => r.method === 'GET' && r.path === '/rest/api/3/issue/SDD-1/transitions')).toBe(true);
    const post = jira.state.requests.find((r) => r.method === 'POST' && r.path === '/rest/api/3/issue/SDD-1/transitions');
    expect(post.body).toEqual({ transition: { id: '31' } });
    expect(jira.state.issues[0].fields.status.statusCategory.key).toBe('done');
    expect(jira.state.issues[1].fields.status.statusCategory.key).toBe('new');
    expect(JSON.stringify(jira.state.comments)).toContain('#5');
  });

  it('an issue already Done gets no transition, and a rerun posts nothing', async () => {
    gh.state.prs.set(5, { merged: true, commits: [{ sha: 'a', message: 'x\n\nTask: T-001' }] });
    await closeMergedPr(tracker, prs, 5);
    const before = jira.mark();
    const again = await closeMergedPr(tracker, prs, 5);
    expect(again.alreadyClosed).toEqual(['T-001']);
    expect(writesOf(jira, before)).toEqual([]);
  });

  it('an unmerged PR transitions nothing', async () => {
    gh.state.prs.set(6, { merged: false, commits: [{ sha: 'a', message: 'x\n\nTask: T-001' }] });
    const before = jira.mark();
    await closeMergedPr(tracker, prs, 6);
    expect(writesOf(jira, before)).toEqual([]);
  });
});

// R: FR-214
describe('Jira errors fail loudly (FR-214)', () => {
  it('a wrong API token rejects with the status', async () => {
    const bad = createJiraTracker({ baseUrl: jira.baseUrl, email: jira.email, apiToken: 'nope', project: 'SDD' });
    const err = await syncTasks(bad, [task()]).catch((e) => e);
    expect(err).toBeInstanceOf(TrackerError);
    expect(err.status).toBe(401);
  });

  it('a project the server rejects (400) surfaces as an error, not a silent success', async () => {
    const wrong = createJiraTracker({ baseUrl: jira.baseUrl, email: jira.email, apiToken: jira.apiToken, project: 'NOPE' });
    const err = await syncTasks(wrong, [task()]).catch((e) => e);
    expect(err).toBeInstanceOf(TrackerError);
    expect(err.message).toMatch(/POST \/rest\/api\/3\/search\/jql.*400/);
  });
});
