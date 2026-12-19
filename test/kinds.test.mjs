import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { mkdtempSync, rmSync, readFileSync, writeFileSync, readdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { launchBrowser } from './helpers/browser.mjs';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { main } from '../src/discover/spec-cli.mjs';
import { createServer } from '../src/connector/server.mjs';
import { startDashboard } from '../src/dashboard/server.mjs';
import { FakeModel, SYSTEM_PROMPTS } from '../src/discover/model.mjs';
import { startSpec } from '../src/discover/v2.mjs';
import { saveState, loadState, createSpecDir } from '../src/discover/store.mjs';
import { openCount } from '../src/discover/shapes.mjs';
import { makeRepo, req, authed } from './helpers/dash-fixture.mjs';

// T-769 (FR-760): a graph drawn before spec 007 has boxes with no kind and is frozen (stack.json exists).
// `spec kinds` asks the model once for a kind per box that lacks one, and only sets kind and short. Red first.
const COMPONENTS = [
  { id: 'recorder', label: 'recorder service', why: 'records the screen' },
  { id: 'store', label: 'postgres', why: 'keeps jobs' },
  { id: 'helper', label: 'helper bot', why: 'decides what to do' },
];
const EDGES = [['recorder', 'store'], ['helper', 'recorder']];

let root;
beforeEach(() => { root = mkdtempSync(join(tmpdir(), 'kinds-')); });
afterEach(() => { rmSync(root, { recursive: true, force: true }); });

function freeze(dir, { components = COMPONENTS, withKinds = false } = {}) {
  const comps = components.map((c) => ({ ...c, ...(withKinds ? { kind: 'service' } : {}), new: false, external: false, assumed: false }));
  writeFileSync(join(dir, 'arch.json'), JSON.stringify({ components: comps, edges: EDGES, updatedAt: '2026-01-01T00:00:00.000Z' }));
  writeFileSync(join(dir, 'stack.json'), JSON.stringify({ components: components.map((c) => ({ id: c.id, name: c.label, reason: c.why })) }));
}
function frozenSpec({ mode = 'human', closed = false, withKinds = false } = {}) {
  const { dir } = createSpecDir(root, 'demo builder');
  saveState(dir, { ...startSpec({ idea: 'demo builder', answerMode: mode }), ...(closed ? { closed: { by: 'human', name: 'Eric', at: '2026-12-01T00:00:00Z' } } : {}) });
  freeze(dir, { withKinds });
  return dir;
}
const arch = (dir) => JSON.parse(readFileSync(join(dir, 'arch.json'), 'utf8'));
const KINDS_OK = { kinds: { recorder: 'service', store: 'database', helper: 'agent' } };
async function spec(args, model, extra = {}) {
  const out = [];
  const code = await main(['--root', root, ...args], { cwd: root, env: {}, model, out: (s) => out.push(s), err: (s) => out.push(s), ...extra });
  return { code, text: out.join('\n') };
}
const dirOf = () => join(root, 'specs', readdirSync(join(root, 'specs'))[0]);

describe('spec kinds on a frozen graph (FR-760)', () => {
  // R: FR-760
  it('has its own system prompt that names the reply shape', () => {
    expect(SYSTEM_PROMPTS['kind-classify']).toMatch(/kinds/);
    expect(SYSTEM_PROMPTS['kind-classify']).toMatch(/JSON/);
  });

  // R: FR-760
  it('sets a kind and a short on each kind-less box with one model call, and changes nothing else', async () => {
    const dir = frozenSpec();
    const before = arch(dir);
    const model = new FakeModel({ 'kind-classify': KINDS_OK });
    const r = await spec(['kinds', '--as', 'Eric'], model);
    expect(r.code).toBe(0);
    expect(model.calls.filter((c) => c.task === 'kind-classify')).toHaveLength(1);
    const input = model.calls[0].input;
    expect(input.components.map((c) => c.id)).toEqual(['recorder', 'store', 'helper']);
    expect(input.components[0]).toMatchObject({ label: 'recorder service', why: 'records the screen' });
    const after = arch(dir);
    expect(after.components.map((c) => c.id)).toEqual(before.components.map((c) => c.id));
    expect(after.components.map((c) => c.label)).toEqual(before.components.map((c) => c.label));
    expect(after.edges).toEqual(before.edges);
    expect(after.components.map((c) => c.kind)).toEqual(['service', 'database', 'agent']);
    expect(after.components.every((c) => typeof c.short === 'string' && c.short)).toBe(true);
    const st = loadState(dir);
    expect(st.kindSet).toEqual({ recorder: 'service', store: 'database', helper: 'agent' });
    expect(openCount(st, 'helper')).toBeGreaterThan(0); // the agent checklist is asked
    expect(st.usage.calls).toBe(1); // counts toward the budget
  });

  // R: FR-760
  it('does not ask for a box that already has a kind', async () => {
    const dir = frozenSpec();
    const a = arch(dir); a.components[0].kind = 'service'; writeFileSync(join(dir, 'arch.json'), JSON.stringify(a));
    const model = new FakeModel({ 'kind-classify': KINDS_OK });
    await spec(['kinds', '--as', 'Eric'], model);
    expect(model.calls[0].input.components.map((c) => c.id)).toEqual(['store', 'helper']);
  });

  // R: FR-760
  it('makes no model call when every box has a kind', async () => {
    frozenSpec({ withKinds: true });
    const model = new FakeModel({ 'kind-classify': KINDS_OK });
    const r = await spec(['kinds', '--as', 'Eric'], model);
    expect(r.code).toBe(0);
    expect(model.calls).toHaveLength(0);
    expect(r.text).toMatch(/every box already has a kind/);
  });

  // R: FR-760
  it('turns a kind that is not on the list, or missing, into unknown', async () => {
    const dir = frozenSpec();
    const model = new FakeModel({ 'kind-classify': { kinds: { recorder: 'microservice-ish', store: 'database' } } });
    await spec(['kinds', '--as', 'Eric'], model);
    const after = arch(dir);
    expect(after.components.map((c) => c.kind)).toEqual(['unknown', 'database', 'unknown']);
    expect(loadState(dir).kindSet).toEqual({ store: 'database' });
  });

  // R: FR-760
  it('leaves the graph unchanged, with a clear note, when the model fails', async () => {
    const dir = frozenSpec();
    const before = readFileSync(join(dir, 'arch.json'), 'utf8');
    const model = new FakeModel({ 'kind-classify': () => { throw new Error('boom'); } });
    const r = await spec(['kinds', '--as', 'Eric'], model);
    expect(r.text).toMatch(/no kinds added: the model failed \(boom\)/);
    expect(readFileSync(join(dir, 'arch.json'), 'utf8')).toBe(before);
    expect(loadState(dir).kindSet).toBeUndefined();
    expect(loadState(dir).usage.calls).toBe(1);
  });

  // R: FR-760
  it('leaves the graph unchanged when the reply is not the shape', async () => {
    const dir = frozenSpec();
    const before = readFileSync(join(dir, 'arch.json'), 'utf8');
    const r = await spec(['kinds', '--as', 'Eric'], new FakeModel({ 'kind-classify': { nope: 1 } }));
    expect(r.text).toMatch(/no kinds added: the model reply was malformed/);
    expect(readFileSync(join(dir, 'arch.json'), 'utf8')).toBe(before);
  });

  // R: FR-781
  it('is refused on a closed spec, before any model call', async () => {
    const dir = frozenSpec({ closed: true });
    const before = readFileSync(join(dir, 'arch.json'), 'utf8');
    const model = new FakeModel({ 'kind-classify': KINDS_OK });
    const r = await spec(['kinds', '--as', 'Eric'], model);
    expect(r.code).not.toBe(0);
    expect(r.text).toMatch(/closed/);
    expect(model.calls).toHaveLength(0);
    expect(readFileSync(join(dir, 'arch.json'), 'utf8')).toBe(before);
  });

  // R: FR-760
  it('records a person as the person, and the agent as the agent with its reason', async () => {
    const dirH = frozenSpec();
    await spec(['kinds', '--as', 'Eric'], new FakeModel({ 'kind-classify': KINDS_OK }));
    const logH = loadState(dirH).log.filter((e) => e.ev === 'kinds-added' || e.ev === 'kind-changed');
    expect(logH.find((e) => e.ev === 'kinds-added')).toMatchObject({ by: 'human', name: 'Eric' });
    expect(logH.filter((e) => e.ev === 'kind-changed').every((e) => e.by === 'human')).toBe(true);
    rmSync(dirH, { recursive: true, force: true });

    const dirA = frozenSpec({ mode: 'agent' });
    const noWhy = await spec(['kinds'], new FakeModel({ 'kind-classify': KINDS_OK }), { forcedBy: 'agent' });
    expect(noWhy.code).not.toBe(0);
    expect(noWhy.text).toMatch(/reason/);
    const ok = await spec(['kinds', '--reason', 'the graph predates shapes'], new FakeModel({ 'kind-classify': KINDS_OK }), { forcedBy: 'agent' });
    expect(ok.code).toBe(0);
    const logA = loadState(dirA).log;
    expect(logA.find((e) => e.ev === 'kinds-added')).toMatchObject({ by: 'agent', rationale: 'the graph predates shapes' });
    expect(logA.filter((e) => e.ev === 'kind-changed').every((e) => e.by === 'agent')).toBe(true);
  });

  // R: FR-760
  it('is refused for an agent when a human decides', async () => {
    const dir = frozenSpec({ mode: 'human' });
    const model = new FakeModel({ 'kind-classify': KINDS_OK });
    const r = await spec(['kinds', '--reason', 'x'], model, { forcedBy: 'agent' });
    expect(r.code).not.toBe(0);
    expect(model.calls).toHaveLength(0);
    expect(arch(dir).components[0].kind).toBeUndefined();
  });
});

describe('spec_kinds through the connector', () => {
  it('is a tool and sets the kinds as the agent', async () => {
    const dir = frozenSpec({ mode: 'agent' });
    writeFileSync(join(root, 'spec.config.json'), JSON.stringify({ answer_mode: 'agent' }));
    const model = new FakeModel({ 'kind-classify': KINDS_OK });
    const server = createServer({ cwd: root, env: {}, model });
    const [a, b] = InMemoryTransport.createLinkedPair();
    const client = new Client({ name: 'test', version: '0' });
    await Promise.all([server.connect(b), client.connect(a)]);
    const { tools } = await client.listTools();
    expect(tools.map((t) => t.name)).toContain('spec_kinds');
    const r = await client.callTool({ name: 'spec_kinds', arguments: { reason: 'graph predates shapes' } });
    expect(r.content.map((c) => c.text).join('\n')).toMatch(/3 kinds? added/);
    expect(arch(dir).components.map((c) => c.kind)).toEqual(['service', 'database', 'agent']);
    expect(loadState(dir).log.find((e) => e.ev === 'kinds-added')).toMatchObject({ by: 'agent' });
    await client.close();
  });
});

describe('Add shapes on the dashboard', () => {
  let d; let browser;
  afterEach(async () => { await browser?.close(); await d?.close(); browser = null; d = null; });
  async function dash(model, withKinds = false) {
    const repo = makeRepo();
    freeze(repo.dir, { withKinds });
    d = await startDashboard({ root: repo.root, specDir: repo.dir, as: 'Eric', config: {}, env: {}, model });
    return repo;
  }

  // R: FR-760
  it('POST /api/kinds sets the kinds as the person and the view then reports none missing', async () => {
    const model = new FakeModel({ 'kind-classify': KINDS_OK });
    const repo = await dash(model);
    const v0 = (await req(d.port, { path: '/api/view', headers: authed(d) })).json();
    expect(v0.arch.missingKinds).toBe(3);
    const r = await req(d.port, { method: 'POST', path: '/api/kinds', headers: authed(d), body: {} });
    expect(r.status).toBe(200);
    const v = r.json();
    expect(v.arch.missingKinds).toBe(0);
    expect(v.arch.components.map((c) => c.kind)).toEqual(['service', 'database', 'agent']);
    expect(loadState(repo.dir).log.find((e) => e.ev === 'kinds-added')).toMatchObject({ by: 'human', name: 'Eric' });
  });

  // R: FR-781
  it('POST /api/kinds is refused on a closed spec', async () => {
    const model = new FakeModel({ 'kind-classify': KINDS_OK });
    const repo = await dash(model);
    saveState(repo.dir, { ...loadState(repo.dir), closed: { by: 'human', name: 'Eric', at: '2026-12-01T00:00:00Z' } });
    const r = await req(d.port, { method: 'POST', path: '/api/kinds', headers: authed(d), body: {} });
    expect(r.status).toBe(409);
    expect(model.calls.filter((c) => c.task === 'kind-classify')).toHaveLength(0);
  });

  // R: FR-760
  it('shows the Add shapes button only while some box lacks a kind, and pressing it draws the shapes', async () => {
    const model = new FakeModel({ 'kind-classify': KINDS_OK });
    await dash(model);
    browser = await launchBrowser();
    const page = await browser.newPage({ viewport: { width: 1280, height: 900 } });
    await page.goto(d.url);
    const btn = page.locator('[data-role="add-shapes"]');
    await btn.waitFor({ timeout: 15000 });
    await btn.click();
    await page.waitForSelector('[data-card][data-kind="database"]', { timeout: 15000 });
    expect(await page.locator('[data-role="add-shapes"]').count()).toBe(0);
  }, 60000);

  // R: FR-760
  it('shows no button when every box has a kind', async () => {
    await dash(new FakeModel({ 'kind-classify': KINDS_OK }), true);
    browser = await launchBrowser();
    const page = await browser.newPage({ viewport: { width: 1280, height: 900 } });
    await page.goto(d.url);
    await page.waitForSelector('[data-card]', { timeout: 15000 });
    expect(await page.locator('[data-role="add-shapes"]').count()).toBe(0);
  }, 60000);
});
