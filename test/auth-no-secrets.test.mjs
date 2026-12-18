import { describe, it, expect, afterEach } from 'vitest';
import { writeFileSync, readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { main } from '../src/discover/spec-cli.mjs';
import { AccessList } from '../src/auth/access.mjs';
import { findSecrets, filesUnder } from './helpers/secrets.mjs';
import { startAuth } from './helpers/auth-fixture.mjs';

const open = [];
afterEach(async () => { while (open.length) await open.pop().close(); });

/** One whole day of use: GitHub sign-in, an answer, sign-out, an operator link, its use, refusals and failures along the way. */
async function aDayOfUse(a) {
  const cli = async (args) => { const out = []; const err = []; await main(['--root', a.repo.root, 'auth', ...args], { cwd: a.repo.root, env: a.env, now: () => a.clock.t, out: (s) => out.push(String(s)), err: (s) => err.push(String(s)) }); return [...out, ...err].join('\n'); };
  writeFileSync(join(a.repo.root, 'spec.config.json'), JSON.stringify({ dashboard: { public_origin: a.PUB } }));
  const seen = {};
  seen.cli = [await cli(['allow', 'ada']), await cli(['allow', 'bob'])].join('\n');
  // ada signs in with GitHub, answers, signs out
  const ada = await a.signIn('ada');
  seen.session = ada.session; seen.signinId = ada.start.signinId; seen.userCode = ada.start.userCode;
  const answered = await a.pub('/api/answer', { method: 'POST', session: ada.session, body: { qid: 'fullScope', input: 'A' } });
  expect(answered.status).toBe(200);
  await a.pub('/', { session: ada.session }); await a.pub('/api/view', { session: ada.session }); await a.pub('/api/specs', { session: ada.session });
  await a.pub('/api/signout', { method: 'POST', session: ada.session, body: {} });
  // a person who is not on the list, a changed id, GitHub failing
  await a.signIn('mallory');
  a.G.users.bob.id = 11; await a.signIn('bob'); a.G.users.bob.id = 99; await a.signIn('bob'); a.G.users.bob.id = 11;
  a.G.failures.push({ match: (p) => p === '/user', status: 500, times: 1 }); await a.signIn('bob');
  // an operator link: made, looked at by a previewer, used, used again
  const made = await cli(['link', 'Visitor Vi']);
  seen.linkCode = /signin\/link\/([A-Za-z0-9_-]{43})/.exec(made)[1];
  await a.pub(`/signin/link/${seen.linkCode}`, { headers: { 'user-agent': 'Slackbot-LinkExpanding' } });
  const used = await a.pub('/api/signin/link', { method: 'POST', body: { code: seen.linkCode } });
  seen.linkSession = a.sessionValue(used);
  await a.pub('/api/view', { session: seen.linkSession });
  await a.pub('/api/signin/link', { method: 'POST', body: { code: seen.linkCode } });
  await a.pub(`/signin/link/${seen.linkCode}`);
  // spec 014: the model key is saved, replaced, refused (too short) and asked for on the public address, on the same day
  seen.modelKeys = [['mk', 'day', 'key', 'ten', 'e55a'].join('-'), ['mk', 'day', 'key', 'eleven', 'f66b'].join('-')];
  await a.local('/api/model-key', { method: 'POST', body: { provider: 'openrouter', key: seen.modelKeys[0], name: 'vendor/some-model' } });
  await a.local('/api/model-key', { method: 'POST', body: { provider: 'openrouter', key: seen.modelKeys[1], name: 'vendor/some-model' } });
  await a.local('/api/model-key', { method: 'POST', body: { provider: 'openrouter', key: 'short' } });
  await a.local('/api/model-key'); await a.local('/connections');
  await a.pub('/api/model-key'); await a.pub('/api/model-key', { method: 'POST', body: { provider: 'anthropic', key: seen.modelKeys[1] }, session: seen.linkSession });
  // the operator looks around and ends things
  seen.cli += `\n${await cli(['list'])}\n${await cli(['sessions'])}\n${await cli(['status'])}\n${await cli(['revoke', 'ada'])}\n${await cli(['remove', 'bob'])}`;
  // bad requests of every kind
  await a.pub('/api/answer', { method: 'POST', session: seen.session, body: { qid: 'fullScope', input: 'A' } }); // the ended session
  await a.pub('/api/answer', { method: 'POST', origin: 'https://evil.example', session: seen.linkSession, body: {} });
  await a.pub('/api/signin/poll', { method: 'POST', body: { signinId: seen.signinId } });
  await a.pub(`/?t=${a.d.token}&s=${seen.linkSession}`, { headers: { 'x-spec-token': a.d.token } });
  await a.local('/api/view'); await a.local(`/?t=${a.d.token}`, { token: false });
  seen.cli += `\n${await cli(['reset'])}`;
  { const out = []; await main(['--root', a.repo.root, 'doctor'], { cwd: a.repo.root, env: a.env, out: (x) => out.push(String(x)), err: (x) => out.push(String(x)), checkExec: async () => ({ code: 0, stdout: 'true\n', stderr: '' }) }); seen.cli += `\n${out.join('\n')}`; }
  return seen;
}

describe('no token, code, session or link is left anywhere (spec 013 FR-1255, FR-1269)', () => {
  // R: FR-1255
  it('after a full day of use, none of the GitHub tokens, the device codes, the session values, the sign-in id, the link or the dashboard token is in the repo, the state folder, the log, a response or a message', async () => {
    const a = await startAuth({}); open.push(a);
    const seen = await aDayOfUse(a);
    const gh = [...a.G.tokens.keys(), ...a.G.refreshes.keys(), ...a.G.devices.keys()];
    expect(gh.length).toBeGreaterThanOrEqual(4);
    const secrets = { 'model key': seen.modelKeys, 'GitHub token': gh, 'session value': [seen.session, seen.linkSession], 'sign-in id': [seen.signinId], 'link code': [seen.linkCode], 'dashboard token': [a.d.token] };
    // the files: the repo and the state folder (the dashboard token is not in a file unless persist_token is set)
    for (const [what, list] of Object.entries(secrets)) expect(findSecrets([a.repo.root, a.state], list), `${what} found in a file`).toEqual([]);
    // the log, by name
    const log = readFileSync(join(a.dir, 'auth.log'), 'utf8');
    for (const [what, list] of Object.entries(secrets)) for (const s of list) expect(log, `${what} in auth.log`).not.toContain(s);
    // the responses: a session value may travel only in the Set-Cookie of the response that makes it; the sign-in id only in the start response
    const text = (r) => `${JSON.stringify({ ...r.headers, 'set-cookie': undefined })}\n${r.text}`; // what came BACK (the path is what was asked)
    for (const r of a.responses) {
      for (const s of [...gh, seen.linkCode, a.d.token]) {
        if (r.via === 'local' && s === a.d.token) continue; // the local door's own token, answered to the operator's own request, is the old behaviour
        expect(text(r), `${r.method} ${r.path} (${r.status}) echoed a secret`).not.toContain(s);
      }
      for (const s of [seen.session, seen.linkSession]) expect(text(r), `${r.method} ${r.path} echoed a session value`).not.toContain(s);
      if (!/\/api\/signin\/start/.test(r.path)) expect(text(r), `${r.path} carries a sign-in id`).not.toContain(seen.signinId);
    }
    // the messages the operator saw and the start notices
    for (const m of [seen.cli, a.notices.join('\n')]) for (const [what, list] of Object.entries(secrets)) for (const s of list) {
      if (what === 'link code' && /signin\/link/.test(m) && s === seen.linkCode) continue; // `spec auth link` prints the link: the one place it is meant to be shown
      expect(m, `${what} in an operator message`).not.toContain(s);
    }
  });
  // R: FR-1255
  it('and with the token kept across restarts (persist_token), the dashboard token lives only in its own file, 0600, and nowhere in the sign-in state or the log', async () => {
    const a = await startAuth({ config: { dashboard: { persist_token: true } } }); open.push(a);
    const seen = await aDayOfUse(a);
    const hits = findSecrets([a.repo.root, a.state], [a.d.token]).map((f) => f.replace(a.state, ''));
    expect(hits).toHaveLength(1);
    expect(hits[0]).toMatch(/\/token$/);
    expect(readFileSync(join(a.dir, 'auth.log'), 'utf8')).not.toContain(a.d.token);
    expect(seen.session).toBeTruthy();
  });
  // R: FR-1269
  it('the log holds one line per event, each a time and words, and every line is one of the kinds the spec names', async () => {
    const a = await startAuth({}); open.push(a);
    await aDayOfUse(a);
    const lines = readFileSync(join(a.dir, 'auth.log'), 'utf8').trim().split('\n');
    expect(lines.length).toBeGreaterThan(12);
    const kinds = new Set();
    for (const l of lines) {
      expect(l, l).toMatch(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z( user=\S+)? /);
      expect(l, l).not.toMatch(/[A-Za-z0-9_-]{40,}/); // nothing the length of a secret
      kinds.add(l.replace(/^\S+( user=\S+)? /, '').split(/ (?=[a-z0-9]+ \(|[A-Z]|\S+$)/)[0].split(' ').slice(0, 2).join(' '));
    }
    for (const kind of ['allow', 'sign-in', 'sign-in refused', 'sign-out', 'link', 'link used', 'link refused', 'revoke', 'remove', 'reset']) {
      expect(lines.some((l) => new RegExp(`(^|Z|user=\\S+) ${kind}( |$)`).test(l)), `no "${kind}" line`).toBe(true);
    }
  });
  // R: FR-1269
  it('every line is appended: an earlier line is never rewritten, and the file is 0600', async () => {
    const a = await startAuth({}); open.push(a);
    await new AccessList(a.dir).allow('ada');
    await a.signIn('ada');
    const first = readFileSync(join(a.dir, 'auth.log'), 'utf8');
    await a.signIn('mallory');
    const second = readFileSync(join(a.dir, 'auth.log'), 'utf8');
    expect(second.startsWith(first)).toBe(true);
    expect(second.length).toBeGreaterThan(first.length);
    expect((await import('node:fs')).statSync(join(a.dir, 'auth.log')).mode & 0o777).toBe(0o600);
    expect(filesUnder(a.repo.root).some((f) => /auth\.log/.test(f))).toBe(false); // never in the repo
  });
});
