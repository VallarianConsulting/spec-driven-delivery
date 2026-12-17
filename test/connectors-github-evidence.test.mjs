import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { mkdtempSync, rmSync, readFileSync, realpathSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { startGitHub } from './helpers/github-standin.mjs';
import { ConnectionStore } from '../src/connectors/store.mjs';
import { connectGitHub } from '../src/connectors/github-device.mjs';
import { githubClientFor, GitHubClient, allowedRepos, parseRemoteCitation, verifyCitation, makeRemoteVerifier, assertGet, RepoRefused } from '../src/connectors/github.mjs';
import { startSpec, applyAnswer, isCitation, NoEvidenceError, autoAnswer, nextItem } from '../src/discover/v2.mjs';
import { FakeModel } from '../src/discover/model.mjs';
import { main } from '../src/discover/spec-cli.mjs';

const HERE = dirname(fileURLToPath(import.meta.url));
let S; let root; let state; let env; let store;
beforeEach(async () => {
  S = await startGitHub();
  root = realpathSync(mkdtempSync(join(tmpdir(), 'ghe-root-')));
  state = realpathSync(mkdtempSync(join(tmpdir(), 'ghe-state-')));
  env = { XDG_STATE_HOME: state, SPEC_CONNECTOR_KEY: 'gh-evidence-key' };
  store = new ConnectionStore({ root, env });
  await connectGitHub({ store, config: {}, endpoints: S.endpoints, sleep: async () => {}, openUrl: async () => { S.approveAll(); } });
  S.addFile('acme/app', 'main', 'src/a.mjs', 'one\ntwo\nthree\n');
  S.addFile('acme/app', 'main', 'src', '', 'dir');
  S.addFile('acme/app', 'main', 'docs/link', '', 'symlink');
  S.addFile('acme/app', 'main', 'big.bin', 'x'.repeat(1024 * 1024 + 5));
  S.addFile('acme/app', 'v1', 'src/a.mjs', 'only one line');
  S.addFile('acme/private', 'main', 'secret.md', 'a\nb\n');
  S.addFile('acme/secret', 'main', 'x.md', 'a\n');
  S.addFile('acme/other', 'main', 'readme.md', 'hello\nworld\n');
});
afterEach(async () => { await S.close(); rmSync(root, { recursive: true, force: true }); rmSync(state, { recursive: true, force: true }); });
const CFG = { evidence_repos: ['acme/app', 'acme/private', 'acme/secret', 'acme/other'] };
const client = (config = CFG) => githubClientFor(store, config, { endpoints: S.endpoints });
const verify = (cite, config = CFG) => verifyCitation(client(config), cite);
const SHA_MAIN = 'a'.repeat(40);
const IDEA = 'Add a refund button to the shop admin so staff can refund an order';
// A spec in evidence mode, answered by a person up to the first question the agent may answer (f-env).
function atAgentQuestion() {
  let s = startSpec({ idea: IDEA, answerMode: 'evidence' });
  for (let i = 0; i < 25; i++) {
    const it = nextItem(s);
    if (it.kind !== 'question' || it.route === 'agent') break;
    s = applyAnswer(s, it.q.id, it.q.id === 'fullScope' ? 'D: staff refund whole or partial orders from the admin, with an audit trail and customer email' : 'A', { by: 'human' });
  }
  return s;
}

describe('the client sends GET and nothing else (FR-953)', () => {
  it('every request over a whole verification is a GET', async () => {
    await verify('acme/app@main:src/a.mjs:2');
    await verify('acme/app@main:nope.mjs');
    await verify('acme/secret@main:x.md');
    expect(S.requests.length).toBeGreaterThan(3);
    expect(S.nonGet()).toEqual([]);
  });
  it('a test fails if it can send anything else: there is no way to ask for another method', () => {
    expect(() => assertGet('POST')).toThrow(/GET only/);
    expect(() => assertGet('DELETE')).toThrow(/never writes to GitHub/);
    expect(() => assertGet('get')).not.toThrow();
    const src = readFileSync(join(HERE, '..', 'src', 'connectors', 'github.mjs'), 'utf8');
    const methods = [...src.matchAll(/method:\s*['"]([A-Za-z]+)['"]/g)].map((m) => m[1]);
    expect(new Set(methods)).toEqual(new Set(['GET']));
    expect(src).not.toMatch(/\.(post|put|patch|delete)\s*\(/i);
    for (const k of Object.getOwnPropertyNames(GitHubClient.prototype)) expect(GitHubClient.prototype[k].length, k).toBeLessThanOrEqual(1); // no (method, path) shaped door
  });
});

describe('the citation owner/name@ref:path[:line] (FR-953)', () => {
  it('parses the form, with and without a line, and a ref with a slash in it', () => {
    expect(parseRemoteCitation('acme/app@main:src/a.mjs:12')).toEqual({ repo: 'acme/app', ref: 'main', path: 'src/a.mjs', line: 12 });
    expect(parseRemoteCitation('acme/app@v1.2:README.md')).toEqual({ repo: 'acme/app', ref: 'v1.2', path: 'README.md', line: null });
    expect(parseRemoteCitation('src/a.mjs:12')).toBeNull();
    expect(parseRemoteCitation('https://github.com/acme/app')).toBeNull();
  });
  it('counts a file that exists at the commit the ref resolves to, and records that commit', async () => {
    const r = await verify('acme/app@main:src/a.mjs:2');
    expect(r).toEqual({ ok: true, commit: SHA_MAIN });
    expect((await verify('acme/app@main:src/a.mjs')).ok).toBe(true);
    expect((await verify('acme/app@v1:src/a.mjs')).commit).toBe('b'.repeat(40)); // another ref, another commit
  });
  it('does not count a line the file does not have', async () => {
    expect((await verify('acme/app@main:src/a.mjs:3')).ok).toBe(true);
    const r = await verify('acme/app@main:src/a.mjs:9');
    expect(r.ok).toBe(false);
    expect(r.reason).toMatch(/3 line\(s\), no line 9/);
    expect((await verify('acme/app@v1:src/a.mjs:2')).ok).toBe(false);
    expect((await verify('acme/app@main:src/a.mjs:0')).ok).toBe(false);
  });
  it('does not count a missing file, a folder, a link, a file over 1 MB, or a ref that does not resolve', async () => {
    expect((await verify('acme/app@main:nope.mjs')).reason).toMatch(/does not exist/);
    expect((await verify('acme/app@main:src')).reason).toMatch(/not a regular file/);
    expect((await verify('acme/app@main:docs/link')).reason).toMatch(/not a regular file/);
    expect((await verify('acme/app@main:big.bin')).reason).toMatch(/larger than 1 MB/);
    expect((await verify('acme/app@no-such-ref:src/a.mjs')).reason).toMatch(/does not resolve/);
  });
  it('a ref pinned in evidence_repos allows only that ref', async () => {
    const pinned = { evidence_repos: ['acme/app@main'] };
    expect((await verify('acme/app@main:src/a.mjs', pinned)).ok).toBe(true);
    expect((await verify('acme/app@v1:src/a.mjs', pinned)).reason).toMatch(/lists acme\/app at main, not v1/);
  });
  it('counts as evidence only after the check: isCitation does not accept an unchecked remote citation', () => {
    expect(isCitation('acme/app@main:src/a.mjs:2', {})).toBe(false);
    expect(isCitation('acme/app@main:src/a.mjs:2', { remote: new Map([['acme/app@main:src/a.mjs:2', SHA_MAIN]]) })).toBe(true);
    expect(isCitation('acme/app@main:src/a.mjs:2', { remote: new Map() })).toBe(false);
  });
});

describe('private repos and the allow list (FR-952)', () => {
  it('a private repo with the App installed and visible to the person is read', async () => {
    expect((await verify('acme/private@main:secret.md:2')).ok).toBe(true);
  });
  it('a private repo without the installation is refused by name, saying an organization owner must add it', async () => {
    const r = await verify('acme/secret@main:x.md');
    expect(r.ok).toBe(false);
    expect(r.refused).toBe(true);
    expect(r.reason).toMatch(/^acme\/secret cannot be read: the GitHub App is not installed on it, or you cannot see it\. An organization owner has to add it to the App's installation/);
  });
  it('touches no repo that is not listed in evidence_repos or tracker.repo: nothing is even requested', async () => {
    const before = S.requests.length;
    const r = await verify('acme/other@main:readme.md', { evidence_repos: ['acme/app'] });
    expect(r.ok).toBe(false);
    expect(r.reason).toMatch(/not listed in evidence_repos or tracker\.repo/);
    expect(S.requests.length).toBe(before);
    await expect(client({ evidence_repos: ['acme/app'] }).get('/repos/acme/other')).rejects.toThrow(RepoRefused);
    expect(S.requests.length).toBe(before);
  });
  it('tracker.repo is allowed too', async () => {
    expect([...allowedRepos({ tracker: { kind: 'github', repo: 'acme/other' } }).keys()]).toEqual(['acme/other']);
    expect((await verify('acme/other@main:readme.md', { tracker: { kind: 'github', repo: 'acme/other' } })).ok).toBe(true);
  });
  it('a public repo that is not in the installation can be read once it is listed', async () => {
    expect((await verify('acme/other@main:readme.md:2')).ok).toBe(true);
  });
});

describe('through the answer paths', () => {
  const verifier = (config = CFG) => makeRemoteVerifier({ clientFor: async () => client(config) });

  it('an agent answer cited with a GitHub file counts, and the commit it resolved is recorded with the answer', async () => {
    const cite = 'acme/app@main:src/a.mjs:2';
    const s0 = atAgentQuestion();
    const rv = await verifier()([cite]);
    expect(rv.verified.get(cite)).toBe(SHA_MAIN);
    const s1 = applyAnswer(s0, 'f-env', 'A', { by: 'agent', evidence: [cite], root, remote: rv.verified });
    expect(s1.answers['f-env']).toBeDefined();
    expect(s1.meta['f-env'].commits).toEqual({ [cite]: SHA_MAIN });
  });
  it('an answer whose only evidence is a refused remote citation is refused like any answer with no evidence', async () => {
    const cite = 'acme/secret@main:x.md';
    const s0 = atAgentQuestion();
    const rv = await verifier()([cite]);
    expect(rv.verified.size).toBe(0);
    expect(rv.notes.join()).toMatch(/acme\/secret cannot be read/);
    expect(() => applyAnswer(s0, 'f-env', 'A', { by: 'agent', evidence: [cite], root, remote: rv.verified })).toThrow(NoEvidenceError);
  });
  it('with no GitHub connection a remote citation says to connect and counts for nothing', async () => {
    const empty = new ConnectionStore({ root: realpathSync(mkdtempSync(join(tmpdir(), 'ghe-none-'))), env });
    const rv = await makeRemoteVerifier({ clientFor: async () => githubClientFor(empty, CFG, { endpoints: S.endpoints }) })(['acme/app@main:src/a.mjs']);
    expect(rv.verified.size).toBe(0);
    expect(rv.notes.join()).toMatch(/spec connect github/);
  });
  it('evidence that holds no remote citation costs no request at all', async () => {
    const before = S.requests.length;
    const rv = await verifier()(['src/a.mjs:2', 'https://example.com', 'ENG-4']);
    expect(rv.verified.size).toBe(0);
    expect(S.requests.length).toBe(before);
  });
  it('the agent runner counts a verified citation and reports an unverified one', async () => {
    const s0 = atAgentQuestion();
    const model = new FakeModel({ 'evidence-answer': { 'f-env': { answerable: true, choice: 'A', evidence: ['acme/secret@main:x.md'] } }, options: { options: [] } });
    const r = await autoAnswer(s0, model, { maxCalls: 50, maxCostUsd: 5, pricing: { in: 0, out: 0 } }, { root, remoteVerifier: verifier() });
    expect(r.events.some((e) => e.type === 'evidence-unverified' && /acme\/secret cannot be read/.test(e.message))).toBe(true);
    expect(r.state.answers['f-env']).toBeUndefined();
  });
  it('through the CLI: spec answer --by agent --evidence counts a GitHub citation', async () => {
    const out = [];
    const run = (args, extra = {}) => main(['--root', root, ...args], { cwd: root, env, out: (s) => out.push(String(s)), err: (s) => out.push(String(s)), connect: { githubEndpoints: S.endpoints }, ...extra });
    const { writeFileSync } = await import('node:fs');
    writeFileSync(join(root, 'spec.config.json'), JSON.stringify({ answer_mode: 'evidence', ...CFG }));
    await run(['start', IDEA, '--mode', 'evidence']);
    for (const [id, a] of [['fullScope', 'D: staff refund whole or partial orders from the admin, with an audit trail and customer email'], ['v1slice', 'A'], ['goal', 'A'], ['behavior', 'A'], ['who', 'A'], ['f-done', 'A']]) await run(['answer', id, a]);
    out.length = 0;
    const code = await run(['answer', 'f-env', 'A', '--by', 'agent', '--evidence', 'acme/app@main:src/a.mjs:2']);
    expect(code).toBe(0);
    const bad = await run(['answer', 'f-env', 'B', '--by', 'agent', '--evidence', 'acme/app@main:src/a.mjs:99']);
    expect(bad).not.toBe(0);
    expect(out.join('\n')).toMatch(/evidence not counted: acme\/app@main:src\/a\.mjs:99: .*no line 99/);
  });
});

// R: FR-952
// R: FR-953
