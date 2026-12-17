import { describe, it, expect, afterEach } from 'vitest';
import { writeFileSync, readFileSync, readdirSync, mkdirSync, chmodSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { main } from '../src/discover/spec-cli.mjs';
import { startDashboard } from '../src/dashboard/server.mjs';
import { ConfigError } from '../src/config/load.mjs';
import { makeRepo } from './helpers/dash-fixture.mjs';
import { startAuth, PUB } from './helpers/auth-fixture.mjs';

const REPO = join(dirname(fileURLToPath(import.meta.url)), '..');
const open = [];
const go = async (o = {}) => { const a = await startAuth(o); open.push(a); return a; };
afterEach(async () => { while (open.length) await open.pop().close(); });
const tokenOnPublic = (a, extra = {}) => a.pub('/api/view', { headers: { 'x-spec-token': a.d.token, ...extra } });

describe('the settings can make the door stricter and never looser (spec 013 FR-1271)', () => {
  // R: FR-1271
  it('with no environment variable the token is refused on the public address, whatever the settings say', async () => {
    const a = await go({ config: { dashboard: { persist_token: true, idle_minutes: 0, port: 0 } } });
    expect((await tokenOnPublic(a)).status).toBe(401);
    expect((await a.pub(`/?t=${a.d.token}`)).text).toMatch(/Sign in with GitHub/);
  });
  // R: FR-1271
  it('no key of spec.config.json lets a public request in without a session: every plausible key is an unknown key and stops the start', async () => {
    const keys = [{ public_token: true }, { allow_token: true }, { token_on_public: true }, { auth: false }, { auth: { enabled: false } }, { auth: { off: true } }, { signin: false }, { public_token_ok: 1 }, { insecure: true }, { trust_proxy: true }, { skip_auth: true }];
    for (const k of keys) {
      const repo = makeRepo();
      await expect(startDashboard({ root: repo.root, specDir: repo.dir, as: 'Eric', config: { dashboard: { public_origin: PUB, ...k } }, env: {}, model: null }), JSON.stringify(k)).rejects.toThrow(ConfigError);
    }
  });
  // R: FR-1271
  it('the CLI reading a settings file with such a key refuses it with exit 2 and starts nothing', async () => {
    const repo = makeRepo();
    writeFileSync(join(repo.root, 'spec.config.json'), JSON.stringify({ dashboard: { public_origin: PUB, auth: { off: true } } }));
    const out = [];
    const code = await main(['--root', repo.root, 'dashboard', '--no-open', '--as', 'Eric'], { cwd: repo.root, env: { XDG_STATE_HOME: join(repo.root, 'st') }, out: (s) => out.push(s), err: (s) => out.push(s) });
    expect(code).toBe(2);
  });
  // R: FR-1271
  it('only the exact value 1 of the environment variable switches the weaker mode on, and nothing under src/config reads it', async () => {
    for (const v of ['0', 'true', 'yes', '', ' 1', '1 ', 'on']) {
      const a = await go({ env: { SPEC_DASHBOARD_PUBLIC_TOKEN: v } });
      expect((await tokenOnPublic(a)).status, JSON.stringify(v)).toBe(401);
    }
    const src = readdirSync(join(REPO, 'src/config')).map((f) => readFileSync(join(REPO, 'src/config', f), 'utf8')).join('\n');
    expect(src).not.toContain('SPEC_DASHBOARD_PUBLIC_TOKEN');
  });
});

describe('the one weaker mode: SPEC_DASHBOARD_PUBLIC_TOKEN=1 (spec 013 FR-1271)', () => {
  // R: FR-1271
  it('lets the token in on the public address as it did before, and still asks for the public Host, the public Origin on a change, and a token', async () => {
    const a = await go({ env: { SPEC_DASHBOARD_PUBLIC_TOKEN: '1' } });
    expect((await tokenOnPublic(a)).status).toBe(200);
    expect((await a.pub('/api/view')).status).toBe(401); // no token, no session
    expect((await a.pub('/api/view', { headers: { 'x-spec-token': 'wrong' } })).status).toBe(401);
    expect((await a.pub('/api/answer', { method: 'POST', origin: `http://127.0.0.1:${a.d.port}`, headers: { 'x-spec-token': a.d.token }, body: { qid: 'fullScope', input: 'A' } })).status).toBe(403);
    const ok = await a.pub('/api/answer', { method: 'POST', headers: { 'x-spec-token': a.d.token }, body: { qid: 'fullScope', input: 'A' } });
    expect(ok.status).toBe(200);
    expect((await a.pub('/api/view', { headers: { host: 'evil.example:8448', 'x-spec-token': a.d.token } })).status).toBe(403);
  });
  // R: FR-1271
  it('prints a warning at start that names what it allows, and logs it to auth.log without the token', async () => {
    const a = await go({ env: { SPEC_DASHBOARD_PUBLIC_TOKEN: '1' } });
    const w = a.notices.join('\n');
    expect(w).toMatch(/WARNING/);
    expect(w).toContain('SPEC_DASHBOARD_PUBLIC_TOKEN=1');
    expect(w).toMatch(/dashboard token opens the public address without a session/);
    expect(w).toMatch(/private network/);
    expect(w).not.toContain(a.d.token);
    const log = a.text('auth.log');
    expect(log).toMatch(/weaker mode on the token opens the public address without a session/);
    expect(log).not.toContain(a.d.token);
    const off = await go();
    expect(off.notices.join('\n')).not.toMatch(/WARNING/);
  });
  // R: FR-1271
  it('the CLI shows the warning to the person who starts it', async () => {
    const a = await go();
    const out = []; let server;
    writeFileSync(join(a.repo.root, 'spec.config.json'), JSON.stringify({ dashboard: { public_origin: PUB } }));
    await main(['--root', a.repo.root, 'dashboard', '--no-open', '--as', 'Eric'], { cwd: a.repo.root, env: { XDG_STATE_HOME: a.state, SPEC_DASHBOARD_PUBLIC_TOKEN: '1' }, out: (s) => out.push(s), err: (s) => out.push(s), onServer: (d) => { server = d; } });
    expect(out.join('\n')).toMatch(/WARNING: SPEC_DASHBOARD_PUBLIC_TOKEN=1/);
    await server.close();
  });
  // R: FR-1271
  it('sign-in still works beside it, and a damaged state file still closes the public side: the token is no way round a damaged file', async () => {
    const a = await go({ env: { SPEC_DASHBOARD_PUBLIC_TOKEN: '1' } });
    expect((await a.pub('/api/signin/status')).status).toBe(200);
    mkdirSync(a.dir, { recursive: true, mode: 0o700 });
    writeFileSync(join(a.dir, 'sessions.json'), '{"sessions":[]}', { mode: 0o644 }); chmodSync(join(a.dir, 'sessions.json'), 0o644);
    expect((await tokenOnPublic(a)).status).toBe(503);
    expect((await a.local('/api/view')).status).toBe(200);
  });
  // R: FR-1271
  it('does not touch the local door: a local request is the same with it on and off', async () => {
    const on = await go({ env: { SPEC_DASHBOARD_PUBLIC_TOKEN: '1' } }); const off = await go();
    for (const a of [on, off]) {
      expect((await a.local('/api/view')).status).toBe(200);
      expect((await a.local('/api/view', { token: false })).status).toBe(401);
    }
  });
});
