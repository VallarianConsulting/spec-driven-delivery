import { describe, it, expect, afterEach } from 'vitest';
import { readFileSync, writeFileSync, existsSync, mkdtempSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import http from 'node:http';
import { startDashboard } from '../src/dashboard/server.mjs';
import { FakeModel } from '../src/discover/model.mjs';
import { main } from '../src/discover/spec-cli.mjs';
import { makeRepo, req, authed } from './helpers/dash-fixture.mjs';

// Spec 006 stage 3: the local dashboard server. Red first.
const open = [];
async function dash(opts = {}) {
  const repo = makeRepo(opts.repo);
  const d = await startDashboard({ root: repo.root, specDir: repo.dir, as: 'Eric', config: {}, env: {}, model: null, ...opts.start });
  open.push(d);
  return { d, ...repo };
}
afterEach(async () => { while (open.length) await open.pop().close(); });

describe('security', () => {
  // R: FR-661
  it('binds to loopback only, on a random port, and prints a long random token', async () => {
    const { d } = await dash();
    expect(d.server.address().address).toBe('127.0.0.1');
    expect(d.port).toBeGreaterThan(1023);
    expect(d.token).toMatch(/^[A-Za-z0-9_-]{32,}$/);
    expect(d.url).toContain(`127.0.0.1:${d.port}`);
    expect(d.url).toContain(d.token);
    const { d: d2 } = await dash();
    expect(d2.token).not.toBe(d.token);
  });

  // R: FR-661
  it('refuses every API call without the right token', async () => {
    const { d } = await dash();
    const o = { origin: `http://127.0.0.1:${d.port}` };
    expect((await req(d.port, { path: '/api/view', headers: o })).status).toBe(401);
    expect((await req(d.port, { path: '/api/view', headers: { ...o, 'x-spec-token': 'nope' } })).status).toBe(401);
    expect((await req(d.port, { path: '/api/view', headers: { ...o, 'x-spec-token': d.token } })).status).toBe(200);
    expect((await req(d.port, { path: '/api/answer', method: 'POST', headers: { ...o, 'content-type': 'application/json' }, body: { qid: 'fullScope', input: 'A' } })).status).toBe(401);
    expect((await req(d.port, { path: '/', headers: {} })).status).toBe(401);
    expect((await req(d.port, { path: `/?t=${d.token}`, headers: {} })).status).toBe(200);
  });

  // R: FR-662
  it('refuses a foreign Origin and a state-changing request with no Origin', async () => {
    const { d } = await dash();
    const bad = await req(d.port, { path: '/api/view', headers: authed(d, { origin: 'http://evil.example' }) });
    expect(bad.status).toBe(403);
    const noOrigin = await req(d.port, { method: 'POST', path: '/api/answer', headers: { 'x-spec-token': d.token, 'content-type': 'application/json' }, body: { qid: 'fullScope', input: 'A' } });
    expect(noOrigin.status).toBe(403);
    const localhost = await req(d.port, { path: '/api/view', headers: authed(d, { origin: `http://localhost:${d.port}` }) });
    expect(localhost.status).toBe(200);
  });

  // R: FR-662
  it('refuses a Host that is not 127.0.0.1:<port> or localhost:<port> (DNS rebinding)', async () => {
    const { d } = await dash();
    expect((await req(d.port, { path: '/api/view', headers: authed(d, { host: 'evil.example:' + d.port }) })).status).toBe(403);
    expect((await req(d.port, { path: '/api/view', headers: authed(d, { host: 'evil.example' }) })).status).toBe(403);
    expect((await req(d.port, { path: '/api/view', headers: authed(d, { host: `localhost:${d.port}` }) })).status).toBe(200);
    expect((await req(d.port, { path: '/fonts/inter-latin-400-normal.woff2', headers: { host: 'evil.example' } })).status).toBe(403);
  });

  // R: FR-670
  it('refuses a spec folder outside the repo, follows no traversal, serves only its own files', async () => {
    const repo = makeRepo();
    const outside = mkdtempSync(join(tmpdir(), 'outside-'));
    await expect(startDashboard({ root: repo.root, specDir: outside, as: 'Eric', config: {}, env: {}, model: null })).rejects.toThrow(/inside the repo/);
    const d = await startDashboard({ root: repo.root, specDir: repo.dir, as: 'Eric', config: {}, env: {}, model: null });
    open.push(d);
    for (const p of ['/fonts/..%2f..%2fpackage.json', '/fonts/../../package.json', '/fonts/inter-latin-400-normal.woff', '/spec.md', '/state.json', '/../package.json']) {
      const r = await req(d.port, { path: p, headers: authed(d) });
      expect([403, 404]).toContain(r.status);
    }
  });
});

describe('answering', () => {
  // R: FR-663
  it('answers as a human with the configured name, ignores a "by" in the request, and refuses when no name is set', async () => {
    const { d, dir } = await dash();
    const r = await req(d.port, { method: 'POST', path: '/api/answer', headers: authed(d), body: { qid: 'fullScope', input: 'C', by: 'agent', evidence: ['x'] } });
    expect(r.status).toBe(200);
    const st = JSON.parse(readFileSync(join(dir, 'state.json'), 'utf8'));
    expect(st.meta.fullScope.by).toBe('human');
    expect(JSON.stringify(st.log)).toContain('Eric');
    const repo2 = makeRepo();
    const d2 = await startDashboard({ root: repo2.root, specDir: repo2.dir, config: {}, env: {}, model: null });
    open.push(d2);
    const r2 = await req(d2.port, { method: 'POST', path: '/api/answer', headers: authed(d2), body: { qid: 'fullScope', input: 'C' } });
    expect(r2.status).toBe(400);
    expect(r2.text).toMatch(/--as|human_name/);
    expect(JSON.parse(readFileSync(join(repo2.dir, 'state.json'), 'utf8')).answers.fullScope).toBeUndefined();
  });

  // R: FR-663
  it('takes the name from config human_name when --as is not given', async () => {
    const repo = makeRepo();
    const d = await startDashboard({ root: repo.root, specDir: repo.dir, config: { human_name: 'Kira' }, env: {}, model: null });
    open.push(d);
    expect((await req(d.port, { method: 'POST', path: '/api/answer', headers: authed(d), body: { qid: 'fullScope', input: 'A' } })).status).toBe(200);
    expect(readFileSync(join(repo.dir, 'question-log.md'), 'utf8')).toContain('Kira');
  });

  // R: FR-664
  it('round-trips an answer through the engine: files rewritten, next question returned', async () => {
    const { d, dir } = await dash();
    const before = (await req(d.port, { path: '/api/view', headers: authed(d) })).json();
    expect(before.question.id).toBe('fullScope');
    expect(before.question.options.length).toBe(3);
    expect(before.question.recommended).toMatch(/^[ABC]$/);
    const r = await req(d.port, { method: 'POST', path: '/api/answer', headers: authed(d), body: { qid: 'fullScope', input: 'recommended' } });
    expect(r.status).toBe(200);
    expect(r.json().question.id).toBe('v1slice');
    const st = JSON.parse(readFileSync(join(dir, 'state.json'), 'utf8'));
    expect(st.answers.fullScope).toBeTruthy();
    expect(readFileSync(join(dir, 'spec.md'), 'utf8')).toContain(st.answers.fullScope);
    expect(readFileSync(join(dir, 'question-log.md'), 'utf8')).toContain('fullScope');
    const bad = await req(d.port, { method: 'POST', path: '/api/answer', headers: authed(d), body: { qid: 'nope', input: 'A' } });
    expect(bad.status).toBe(400);
    const wrongType = await req(d.port, { method: 'POST', path: '/api/answer', headers: authed(d, { 'content-type': 'text/plain' }), body: '{"qid":"v1slice","input":"A"}' });
    expect(wrongType.status).toBe(415);
  });

  // R: FR-664
  it('in evidence mode, answers the agent can prove after a human answer, with citations', async () => {
    const model = new FakeModel({ 'arch-draft': { components: [], edges: [] }, 'evidence-answer': { 'f-exists': { answerable: true, choice: 'B', evidence: ['https://example.com/e/a2'] } } });
    const { d, dir } = await dash({ repo: { mode: 'evidence' }, start: { model, config: { answer_mode: 'evidence' } } });
    let v = (await req(d.port, { path: '/api/view', headers: authed(d) })).json();
    const answerHuman = async () => (await req(d.port, { method: 'POST', path: '/api/answer', headers: authed(d), body: { qid: v.question.id, input: 'A' } })).json();
    for (let i = 0; i < 12 && v.question && v.question.id !== 'f-money'; i++) { v = await answerHuman(); }
    const st = JSON.parse(readFileSync(join(dir, 'state.json'), 'utf8'));
    expect(st.meta['f-exists']?.by).toBe('agent');
    expect(st.meta['f-exists'].evidence).toContain('https://example.com/e/a2');
  });

  // R: FR-676
  it('skip shows the next unanswered question, records no answer, and brings the skipped one back last', async () => {
    const { d, dir } = await dash();
    const r = await req(d.port, { method: 'POST', path: '/api/skip', headers: authed(d), body: { qid: 'fullScope' } });
    expect(r.status).toBe(200);
    expect(r.json().question.id).toBe('v1slice');
    expect(JSON.parse(readFileSync(join(dir, 'state.json'), 'utf8')).answers.fullScope).toBeUndefined();
    let v = r.json();
    const seen = [];
    for (let i = 0; i < 40 && v.question; i++) {
      seen.push(v.question.id);
      v = (await req(d.port, { method: 'POST', path: '/api/answer', headers: authed(d), body: { qid: v.question.id, input: 'A' } })).json();
      if (!v.question || v.question.id === 'fullScope') break;
    }
    expect(seen).not.toContain('fullScope');
    expect(v.question?.id).toBe('fullScope');
  });
});

describe('live updates', () => {
  // R: FR-665
  it('pushes an update over SSE when a file in the spec folder changes', async () => {
    const { d, dir } = await dash();
    const got = new Promise((resolve, reject) => {
      const r = http.get({ host: '127.0.0.1', port: d.port, path: '/api/events', headers: { host: `127.0.0.1:${d.port}`, cookie: `spec_token_${d.port}=${d.token}` } }, (res) => {
        expect(res.headers['content-type']).toMatch(/text\/event-stream/);
        let buf = '';
        res.on('data', (c) => { buf += c; if (/event: update/.test(buf)) { r.destroy(); resolve(buf); } });
      });
      r.on('error', (e) => { if (e.code !== 'ECONNRESET') reject(e); });
      setTimeout(() => { writeFileSync(join(dir, 'spec.md'), readFileSync(join(dir, 'spec.md'), 'utf8') + '\nchanged\n'); }, 300);
      setTimeout(() => reject(new Error('no SSE update')), 5000);
    });
    expect(await got).toMatch(/event: update/);
    const noToken = await req(d.port, { path: '/api/events' });
    expect(noToken.status).toBe(401);
  });
});

describe('CLI', () => {
  // R: FR-660
  it('spec dashboard starts the server, prints the tokenized 127.0.0.1 URL and exits 0', async () => {
    const repo = makeRepo();
    const lines = [];
    let server;
    const code = await main(['dashboard', '--as', 'Eric', '--no-open'], { cwd: repo.root, env: {}, out: (s) => lines.push(s), err: (s) => lines.push(s), onServer: (s) => { server = s; } });
    expect(code).toBe(0);
    expect(server).toBeTruthy();
    open.push(server);
    const url = lines.join('\n').match(/http:\/\/127\.0\.0\.1:\d+\/\?t=[A-Za-z0-9_-]+/)?.[0];
    expect(url).toBe(server.url);
    const r = await req(server.port, { path: new URL(url).pathname + new URL(url).search });
    expect(r.status).toBe(200);
  });

  // R: FR-663
  it('an agent caller (forcedBy or --by agent) may not open the dashboard', async () => {
    const repo = makeRepo();
    const lines = [];
    for (const extra of [{ forcedBy: 'agent' }, {}]) {
      const argv = extra.forcedBy ? ['dashboard', '--no-open'] : ['dashboard', '--no-open', '--by', 'agent'];
      let started = false;
      const code = await main(argv, { cwd: repo.root, env: {}, out: (s) => lines.push(s), err: (s) => lines.push(s), onServer: () => { started = true; }, ...extra });
      expect(code).toBe(1);
      expect(started).toBe(false);
    }
    expect(lines.join('\n')).toMatch(/agent may not open the dashboard/);
  });

  // R: FR-663
  it('refuses to run on a spec whose recorded answer_mode differs from the config', async () => {
    const repo = makeRepo({ mode: 'agent' });
    await expect(startDashboard({ root: repo.root, specDir: repo.dir, as: 'Eric', config: { answer_mode: 'human' }, env: {}, model: null })).rejects.toThrow(/answer_mode=agent .* answer_mode=human/);
  });

  // R: FR-677
  it('fires the stage-4 notify events through the same notifier path as the CLI', async () => {
    const seen = [];
    const notifier = { notify: async (event, payload) => { seen.push({ event, payload }); } };
    const repo = makeRepo();
    const d = await startDashboard({ root: repo.root, specDir: repo.dir, as: 'Eric', config: {}, env: {}, model: null, notifier });
    open.push(d);
    await req(d.port, { method: 'POST', path: '/api/answer', headers: authed(d), body: { qid: 'fullScope', input: 'C' } });
    expect(seen.map((s) => s.event)).toEqual(['question']);
    expect(seen[0].payload.id).toBe('v1slice');
    const bad = await req(d.port, { method: 'POST', path: '/api/answer', headers: authed(d), body: { qid: 'v1slice', input: ' ' } });
    expect(bad.status).toBe(400);
    const throwing = { notify: async () => { throw new Error('hook down'); } };
    const d2 = await startDashboard({ root: repo.root, specDir: repo.dir, as: 'Eric', config: {}, env: {}, model: null, notifier: throwing });
    open.push(d2);
    expect((await req(d2.port, { method: 'POST', path: '/api/answer', headers: authed(d2), body: { qid: 'v1slice', input: 'A' } })).status).toBe(200);
  });

  // R: FR-676
  it('persists a skip in state.json and the log with who skipped, so a reload and the CLI see the same order', async () => {
    const { d, dir } = await dash();
    await req(d.port, { method: 'POST', path: '/api/skip', headers: authed(d), body: { qid: 'fullScope' } });
    const st = JSON.parse(readFileSync(join(dir, 'state.json'), 'utf8'));
    expect(st.skipped).toEqual(['fullScope']);
    expect(JSON.stringify(st.log)).toMatch(/"ev":"skipped".*"by":"human"/);
    expect(readFileSync(join(dir, 'question-log.md'), 'utf8')).toMatch(/skipped: qid=fullScope by=human/);
    expect((await req(d.port, { path: '/api/view', headers: authed(d) })).json().question.id).toBe('v1slice');
    const lines = [];
    await main(['next'], { cwd: dir.replace(/\/specs\/.*$/, ''), env: {}, out: (s) => lines.push(s), err: (s) => lines.push(s) });
    expect(lines.join('\n')).toMatch(/\[v1slice\]/);
    expect((await req(d.port, { method: 'POST', path: '/api/skip', headers: authed(d), body: { qid: 'nope' } })).status).toBe(400);
  });
});
