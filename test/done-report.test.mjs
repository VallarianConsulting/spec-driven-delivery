import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { mkdtempSync, rmSync, readFileSync, readdirSync, writeFileSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { main } from '../src/discover/spec-cli.mjs';
import { FakeModel } from '../src/discover/model.mjs';
import { SCRIPT, IDEA } from './fixtures/v2-scenario.mjs';

// FR-741 (Eric 2026-12-16): Done exports a report: the final architecture graph, the tech stack, and a full,
// self-contained build prompt, all assembled from what was recorded (no model writes any of it).
let root;
beforeEach(() => { root = mkdtempSync(join(tmpdir(), 'report-')); writeFileSync(join(root, 'spec.config.json'), JSON.stringify({ answer_mode: 'lead' })); });
afterEach(() => { rmSync(root, { recursive: true, force: true }); });
const run = async (args, model) => { const out = []; const code = await main(['--root', root, ...args], { cwd: root, env: {}, model, out: (s) => out.push(s), err: (s) => out.push(s), forcedBy: 'agent', serverAnswerMode: 'lead' }); return { code, text: out.join('\n') }; };
const dir = () => join(root, 'specs', readdirSync(join(root, 'specs'))[0]);
const G = { components: [{ id: 'web', label: 'review page' }, { id: 'render-host', label: 'compute host' }, { id: 'voice', label: 'voice api', external: true }], edges: [['web', 'render-host'], ['render-host', 'voice']] };
const C = (does, choices) => ({ does, inputs: ['a job'], outputs: ['a video'], calledBy: ['web'], keeps: 'nothing', choices });
const mk = () => new FakeModel({ ...SCRIPT, 'arch-draft': () => G, 'card-draft': () => ({ cards: { web: C('shows videos for approval', ['node 22']), 'render-host': C('renders videos', ['hyperframes']), voice: C('voices the script', ['elevenlabs']) } }) });

describe('done report (FR-741)', () => {
  // R: FR-741
  it('spec report writes the graph picture, the stack table and a self-contained build prompt from the record', async () => {
    const m = mk();
    await run(['start', IDEA], m);
    await run(['cards'], m);
    await run(['bind', 'render-host', 'basement-backend-server'], m);
    const calls = m.calls.length;
    const r = await run(['report'], m);
    expect(r.code).toBe(0);
    expect(m.calls.length).toBe(calls); // assembled, never model-written
    const rep = join(dir(), 'report');
    expect(readdirSync(rep).sort()).toEqual(['README.md', 'architecture.svg', 'build-prompt.md', 'stack.md']);
    const svg = readFileSync(join(rep, 'architecture.svg'), 'utf8');
    expect(svg).toMatch(/^<svg[^>]*xmlns="http:\/\/www\.w3\.org\/2000\/svg"/);
    for (const l of ['review page', 'compute host', 'voice api']) expect(svg).toContain(l);
    expect((svg.match(/<path /g) || []).length).toBeGreaterThanOrEqual(2);
    const stack = readFileSync(join(rep, 'stack.md'), 'utf8');
    expect(stack).toMatch(/\| compute host \| renders videos \| hyperframes \| basement-backend-server \|/);
    expect(stack).toMatch(/\| voice api \| voices the script \| elevenlabs \| _\(not bound\)_ \|/);
    const p = readFileSync(join(rep, 'build-prompt.md'), 'utf8');
    for (const s of ['## Build components', '### compute host', 'renders videos', '## Where it runs (this setup)', '## Connections', 'review page -> compute host', 'Prove the off state']) expect(p).toContain(s);
    expect(p).not.toMatch(/<script/i);
  });

  // R: FR-741
  it('a label cannot inject markup into the svg, and a spec with no graph still reports, saying so', async () => {
    const m = new FakeModel({ ...SCRIPT, 'arch-draft': () => ({ components: [{ id: 'x', label: 'a <script>alert(1)</script> & b' }], edges: [] }) });
    await run(['start', IDEA], m);
    await run(['report'], m);
    const svg = readFileSync(join(dir(), 'report', 'architecture.svg'), 'utf8');
    expect(svg).not.toContain('<script>');
    expect(svg).toContain('&lt;script&gt;');
    writeFileSync(join(dir(), 'arch.json'), JSON.stringify({ components: [], edges: [] }));
    const r = await run(['report'], m);
    expect(r.code).toBe(0);
    expect(readFileSync(join(dir(), 'report', 'stack.md'), 'utf8')).toMatch(/no graph/);
  });

  // R: FR-741
  it('done writes the report after approving', async () => {
    const src = readFileSync(new URL('../src/discover/spec-cli.mjs', import.meta.url), 'utf8');
    const i = src.indexOf("case 'done'"); const j = src.indexOf("case 'versions'");
    expect(src.slice(i, j)).toMatch(/writeReport\(/);
    expect(existsSync(new URL('../src/discover/report.mjs', import.meta.url))).toBe(true);
  });
});

describe('report folder safety (FR-741)', () => {
  // R: FR-741
  it('refuses a report folder that is a symlink, so nothing is written or served outside the spec', async () => {
    const { symlinkSync, mkdtempSync: mk2 } = await import('node:fs');
    const m = mk();
    await run(['start', IDEA], m);
    const outside = mk2(join(tmpdir(), 'outside-'));
    symlinkSync(outside, join(dir(), 'report'));
    const r = await run(['report'], m);
    expect(r.code).not.toBe(0);
    expect(readdirSync(outside)).toEqual([]);
  });
});

describe('report downloads on the dashboard (FR-741)', () => {
  // R: FR-741
  it('serves the three report files with the token, as downloads, and nothing else', async () => {
    const { startDashboard } = await import('../src/dashboard/server.mjs');
    const { makeRepo, req, authed } = await import('./helpers/dash-fixture.mjs');
    const repo = makeRepo();
    const d = await startDashboard({ root: repo.root, specDir: repo.dir, as: 'Eric', config: {}, env: {}, model: null });
    try {
      const ok = await req(d.port, { path: '/api/report/stack.md', headers: authed(d) });
      expect(ok.status).toBe(200);
      expect(ok.headers['content-disposition']).toMatch(/attachment; filename="stack.md"/);
      expect((await req(d.port, { path: '/api/report/architecture.svg', headers: authed(d) })).headers['content-type']).toMatch(/svg/);
      expect((await req(d.port, { path: '/api/report/stack.md', headers: { host: `127.0.0.1:${d.port}` } })).status).not.toBe(200);
      expect((await req(d.port, { path: '/api/report/..%2Fstate.json', headers: authed(d) })).status).toBe(404);
      expect((await req(d.port, { path: '/api/report/state.json', headers: authed(d) })).status).toBe(404);
    } finally { await d.close(); }
  });

  // R: FR-741
  it('never follows a symlink planted as spec.md: the download is refused, the target is not served', async () => {
    const { startDashboard } = await import('../src/dashboard/server.mjs');
    const { makeRepo, req, authed } = await import('./helpers/dash-fixture.mjs');
    const { mkdtempSync, writeFileSync: wf, rmSync: rm, symlinkSync: sl } = await import('node:fs');
    const { tmpdir } = await import('node:os');
    const repo = makeRepo();
    const secretDir = mkdtempSync(join(tmpdir(), 'sdd-secret-'));
    wf(join(secretDir, 'secret.txt'), 'TOP-SECRET-CONTENT');
    rm(join(repo.dir, 'spec.md'), { force: true });
    sl(join(secretDir, 'secret.txt'), join(repo.dir, 'spec.md'));
    const d = await startDashboard({ root: repo.root, specDir: repo.dir, as: 'Eric', config: {}, env: {}, model: null });
    try {
      const r = await req(d.port, { path: '/api/report/spec.md', headers: authed(d) });
      expect(r.status).not.toBe(200);
      expect(String(r.body || '')).not.toContain('TOP-SECRET-CONTENT');
    } finally { await d.close(); }
  });
});
