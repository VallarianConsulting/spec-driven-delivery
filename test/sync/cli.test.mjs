import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { mkdtempSync, mkdirSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { main } from '../../src/sync/cli.mjs';
import { startMockGithub } from './mock-github.mjs';
import { startMockJira } from './mock-jira.mjs';

let gh, jira, root;
beforeEach(async () => {
  gh = await startMockGithub();
  jira = await startMockJira();
  root = mkdtempSync(join(tmpdir(), 'sync-cli-'));
  mkdirSync(join(root, 'specs/009-demo'), { recursive: true });
  writeFileSync(join(root, 'specs/009-demo/spec.md'), '- **FR-001**: The system shall do X.\n');
  writeFileSync(join(root, 'specs/009-demo/tasks.md'), '- [ ] T-001 (FR-001) first — detail\n- [ ] T-002 (FR-001) second\n');
});
afterEach(async () => {
  await gh.close();
  await jira.close();
});

const run = async (argv, env) => {
  const out = [];
  const err = [];
  const code = await main(argv, env, { out: (s) => out.push(s), err: (s) => err.push(s) });
  return { code, out: out.join('\n'), err: err.join('\n') };
};
const ghEnv = () => ({ GITHUB_TOKEN: gh.token, GITHUB_API_URL: gh.baseUrl, GITHUB_REPOSITORY: gh.repo });
const jiraEnv = () => ({ ...ghEnv(), JIRA_BASE_URL: jira.baseUrl, JIRA_EMAIL: jira.email, JIRA_API_TOKEN: jira.apiToken, JIRA_PROJECT: jira.project });

// R: FR-213
describe('credentials come from the environment only (FR-213)', () => {
  it('a missing GITHUB_TOKEN exits non-zero naming the variable and sends no request', async () => {
    const r = await run(['sync', '--tracker', 'github', '--root', root, '--repo', gh.repo], { GITHUB_API_URL: gh.baseUrl });
    expect(r.code).not.toBe(0);
    expect(r.err).toContain('GITHUB_TOKEN');
    expect(gh.state.requests).toEqual([]);
  });

  it.each(['JIRA_BASE_URL', 'JIRA_EMAIL', 'JIRA_API_TOKEN'])('the jira tracker without %s exits non-zero naming it', async (name) => {
    const env = jiraEnv();
    delete env[name];
    const r = await run(['sync', '--tracker', 'jira', '--root', root], env);
    expect(r.code).not.toBe(0);
    expect(r.err).toContain(name);
    expect(jira.state.requests).toEqual([]);
  });

  it('refuses a token on the command line (no --token option exists)', async () => {
    const r = await run(['sync', '--tracker', 'github', '--root', root, '--repo', gh.repo, '--token', 'abc'], ghEnv());
    expect(r.code).not.toBe(0);
    expect(r.err).toMatch(/unknown option.*--token/i);
    expect(gh.state.requests).toEqual([]);
  });

  it('syncs against the tracker with env credentials: created 2, then created 0 updated 0', async () => {
    const first = await run(['sync', '--tracker', 'github', '--root', root], ghEnv());
    expect(first.code).toBe(0);
    expect(first.out).toContain('created 2 updated 0 unchanged 0');
    const second = await run(['sync', '--tracker', 'github', '--root', root], ghEnv());
    expect(second.code).toBe(0);
    expect(second.out).toContain('created 0 updated 0 unchanged 2');
    expect(gh.state.issues).toHaveLength(2);
  });

  it('an API failure exits non-zero and does not print a success line', async () => {
    gh.failNext('POST', /\/issues$/, 500);
    const r = await run(['sync', '--tracker', 'github', '--root', root], ghEnv());
    expect(r.code).not.toBe(0);
    expect(r.err).toMatch(/POST .*issues -> 500/);
    expect(r.out).not.toMatch(/created \d/);
  });
});

// R: FR-215
describe('--dry-run (FR-215)', () => {
  it('prints the creates it would make and sends no write request (github)', async () => {
    const r = await run(['sync', '--tracker', 'github', '--root', root, '--dry-run'], ghEnv());
    expect(r.code).toBe(0);
    expect(r.out).toContain('dry run');
    expect(r.out).toContain('would create T-001');
    expect(r.out).toContain('would create T-002');
    expect(gh.writes()).toEqual([]);
    expect(gh.state.issues).toEqual([]);
  });

  it('sends no write request to Jira either', async () => {
    const r = await run(['sync', '--tracker', 'jira', '--root', root, '--dry-run'], jiraEnv());
    expect(r.code).toBe(0);
    expect(r.out).toContain('would create T-001');
    expect(jira.writes()).toEqual([]);
  });

  it('close-merged --dry-run reports what it would close and closes nothing', async () => {
    await run(['sync', '--tracker', 'github', '--root', root], ghEnv());
    gh.state.prs.set(3, { merged: true, commits: [{ sha: 'a', message: 'x\n\nTask: T-001' }] });
    const r = await run(['close-merged', '--tracker', 'github', '--pr', '3', '--dry-run'], ghEnv());
    expect(r.code).toBe(0);
    expect(r.out).toContain('would close T-001');
    expect(gh.state.issues.every((i) => i.state === 'open')).toBe(true);
  });

  it('close-merged closes for real without the flag', async () => {
    await run(['sync', '--tracker', 'github', '--root', root], ghEnv());
    gh.state.prs.set(3, { merged: true, commits: [{ sha: 'a', message: 'x\n\nTask: T-001' }] });
    const r = await run(['close-merged', '--tracker', 'github', '--pr', '3'], ghEnv());
    expect(r.code).toBe(0);
    expect(r.out).toContain('closed T-001');
    expect(gh.state.issues.find((i) => i.title.startsWith('T-001')).state).toBe('closed');
  });
});
