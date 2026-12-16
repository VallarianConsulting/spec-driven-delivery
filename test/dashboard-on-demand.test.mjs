import { describe, it, expect, afterEach } from 'vitest';
import net from 'node:net';
import { spawn } from 'node:child_process';
import { statSync, writeFileSync, readFileSync, existsSync, readdirSync, mkdirSync, mkdtempSync, realpathSync, symlinkSync, chmodSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { startDashboard } from '../src/dashboard/server.mjs';
import { makeRepo, req, authed } from './helpers/dash-fixture.mjs';

const CHILD = join(dirname(fileURLToPath(import.meta.url)), 'helpers', 'dash-child.mjs');
const open = [];
afterEach(async () => { while (open.length) await open.pop().close(); });
const start = async (repo, config, extra = {}) => { const d = await startDashboard({ root: repo.root, specDir: repo.dir, as: 'Eric', config, env: {}, model: null, ...extra }); open.push(d); return d; };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

describe('dashboard on demand', () => {
  // R: FR-735
  it('serves on the inherited socket (LISTEN_FDS=1, fd 3) instead of opening its own port', async () => {
    const repo = makeRepo();
    // Node cannot hand a listening handle to a child, so a tiny python launcher plays systemd: bind, put the socket on fd 3, exec the child.
    const launcher = `import socket,os,sys
s=socket.socket(); s.bind(('127.0.0.1',0)); s.listen(8)
print(s.getsockname()[1], flush=True)
os.dup2(s.fileno(), 3); os.set_inheritable(3, True)
e=dict(os.environ, LISTEN_FDS='1'); e.pop('LISTEN_PID', None)
os.execvpe(sys.argv[1], sys.argv[1:], e)`;
    const child = spawn('python3', ['-I', '-c', launcher, process.execPath, CHILD, repo.root, repo.dir], { stdio: ['ignore', 'pipe', 'inherit'] });
    try {
      let buf = '';
      const lines = await new Promise((ok, bad) => {
        child.stdout.on('data', (c) => { buf += c; const l = buf.trim().split('\n'); if (l.length >= 2) ok(l); });
        child.on('exit', () => bad(new Error('child exited: ' + buf)));
        setTimeout(() => bad(new Error('timeout: ' + buf)), 8000);
      });
      const port = Number(lines[0]);
      const info = JSON.parse(lines[1]);
      expect(info.port).toBe(port);
      const res = await req(port, { path: '/api/view', headers: { 'x-spec-token': info.token } });
      expect(res.status).toBe(200);
    } finally { child.kill(); }
  });

  // R: FR-735
  it('ignores LISTEN_FDS when LISTEN_PID is another process', async () => {
    const repo = makeRepo();
    const d = await start(repo, {}, { env: { LISTEN_FDS: '1', LISTEN_PID: String(process.pid + 1) } });
    expect(d.port).toBeGreaterThan(0);
    expect((await req(d.port, { path: '/api/view', headers: authed(d) })).status).toBe(200);
  });

  // R: FR-736
  it('closes and calls onIdle when idle_minutes pass with no client', async () => {
    const repo = makeRepo();
    let idle = 0;
    const d = await start(repo, { dashboard: { idle_minutes: 0.01 } }, { onIdle: () => { idle += 1; } });
    expect((await req(d.port, { path: '/api/view', headers: authed(d) })).status).toBe(200);
    await sleep(1500);
    expect(idle).toBe(1);
    await expect(req(d.port, { path: '/api/view', headers: authed(d) })).rejects.toThrow();
  });

  // R: FR-736
  it('does not close while an SSE client stays connected, and never closes with idle_minutes 0', async () => {
    const repo = makeRepo();
    let idle = 0;
    const d = await start(repo, { dashboard: { idle_minutes: 0.01 } }, { onIdle: () => { idle += 1; } });
    const sse = await new Promise((ok) => { const r = net.connect(d.port, '127.0.0.1', () => { r.write(`GET /api/events HTTP/1.1\r\nhost: 127.0.0.1:${d.port}\r\nx-spec-token: ${d.token}\r\n\r\n`); ok(r); }); });
    await sleep(1500);
    expect(idle).toBe(0);
    expect((await req(d.port, { path: '/api/view', headers: authed(d) })).status).toBe(200);
    sse.destroy();
    await sleep(1500);
    expect(idle).toBe(1);
    const repo2 = makeRepo();
    let idle2 = 0;
    await start(repo2, {}, { onIdle: () => { idle2 += 1; } });
    await sleep(300);
    expect(idle2).toBe(0);
  });

  // R: FR-737
  describe('persist_token', () => {
    const cfg = { dashboard: { persist_token: true } };
    const stateEnv = () => ({ XDG_STATE_HOME: realpathSync(mkdtempSync(join(tmpdir(), 'state-'))) });
    const tokPath = (env, root) => join(env.XDG_STATE_HOME, 'spec-dashboard', createHash('sha256').update(root).digest('hex').slice(0, 16), 'token');
    const go = (repo, env, extra = {}) => start(repo, cfg, { env, ...extra });

    it('keeps the same token across starts, stored outside the repo mode 0600, nothing written under the repo', async () => {
      const repo = makeRepo(); const env = stateEnv();
      const before = readdirSync(repo.root).sort();
      const a = await go(repo, env);
      const f = tokPath(env, repo.root);
      expect(statSync(f).mode & 0o777).toBe(0o600);
      expect(readFileSync(f, 'utf8').trim()).toBe(a.token);
      await a.close(); open.pop();
      const b = await go(repo, env);
      expect(b.token).toBe(a.token);
      expect((await req(b.port, { path: '/api/view', headers: authed(b) })).status).toBe(200);
      expect(readdirSync(repo.root).sort()).toEqual(before);
    });

    it('refuses a symlinked token file', async () => {
      const repo = makeRepo(); const env = stateEnv(); const f = tokPath(env, repo.root);
      mkdirSync(dirname(f), { recursive: true });
      const real = join(env.XDG_STATE_HOME, 'real'); writeFileSync(real, 'a'.repeat(40) + '\n', { mode: 0o600 });
      symlinkSync(real, f);
      await expect(startDashboard({ root: repo.root, specDir: repo.dir, as: 'Eric', config: cfg, env, model: null })).rejects.toThrow(/token file/);
    });

    it('refuses a wrong mode, a short token, and does not repair them', async () => {
      const repo = makeRepo(); const env = stateEnv(); const f = tokPath(env, repo.root);
      mkdirSync(dirname(f), { recursive: true });
      writeFileSync(f, 'a'.repeat(40) + '\n', { mode: 0o644 }); chmodSync(f, 0o644);
      await expect(startDashboard({ root: repo.root, specDir: repo.dir, as: 'Eric', config: cfg, env, model: null })).rejects.toThrow(/0600/);
      expect(statSync(f).mode & 0o777).toBe(0o644);
      writeFileSync(f, 'short\n'); chmodSync(f, 0o600);
      await expect(startDashboard({ root: repo.root, specDir: repo.dir, as: 'Eric', config: cfg, env, model: null })).rejects.toThrow(/32/);
      expect(readFileSync(f, 'utf8')).toBe('short\n');
    });

    it('rotateToken replaces the token', async () => {
      const repo = makeRepo(); const env = stateEnv();
      const a = await go(repo, env); const t = a.token;
      await a.close(); open.pop();
      const b = await go(repo, env, { rotateToken: true });
      expect(b.token).not.toBe(t);
      await b.close(); open.pop();
      const c = await go(repo, env);
      expect(c.token).toBe(b.token);
    });

    it('without persist_token a fresh token each start and no state file', async () => {
      const repo = makeRepo(); const env = stateEnv();
      const a = await start(repo, {}, { env }); const b = await start(repo, {}, { env });
      expect(a.token).not.toBe(b.token);
      expect(existsSync(join(env.XDG_STATE_HOME, 'spec-dashboard'))).toBe(false);
    });
  });
});
