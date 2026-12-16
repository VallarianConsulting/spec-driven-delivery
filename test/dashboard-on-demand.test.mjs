import { describe, it, expect, afterEach } from 'vitest';
import net from 'node:net';
import { spawn } from 'node:child_process';
import { statSync, writeFileSync, readFileSync, existsSync } from 'node:fs';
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
  it('keeps the same token across starts with token_file, creating it mode 0600', async () => {
    const repo = makeRepo();
    const cfg = { dashboard: { token_file: '.spec-dashboard-token' } };
    const a = await start(repo, cfg);
    const f = join(repo.root, '.spec-dashboard-token');
    expect(statSync(f).mode & 0o777).toBe(0o600);
    expect(readFileSync(f, 'utf8').trim()).toBe(a.token);
    await a.close(); open.pop();
    const b = await start(repo, cfg);
    expect(b.token).toBe(a.token);
    expect((await req(b.port, { path: '/api/view', headers: authed(b) })).status).toBe(200);
  });

  // R: FR-737
  it('refuses a short or non-base64url token file and leaves it alone', async () => {
    const repo = makeRepo();
    const f = join(repo.root, 'tok');
    for (const bad of ['short', 'x'.repeat(40) + ' with space!!', '']) {
      writeFileSync(f, bad);
      await expect(startDashboard({ root: repo.root, specDir: repo.dir, as: 'Eric', config: { dashboard: { token_file: 'tok' } }, env: {}, model: null })).rejects.toThrow(/token_file/);
      expect(readFileSync(f, 'utf8')).toBe(bad);
    }
    expect(existsSync(f)).toBe(true);
  });

  // R: FR-737
  it('refuses a token_file that points outside the repo', async () => {
    const repo = makeRepo();
    await expect(startDashboard({ root: repo.root, specDir: repo.dir, as: 'Eric', config: { dashboard: { token_file: '../escape' } }, env: {}, model: null })).rejects.toThrow(/token_file/);
  });
});
