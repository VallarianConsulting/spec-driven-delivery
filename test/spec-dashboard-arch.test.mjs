import { describe, it, expect, afterEach } from 'vitest';
import { readFileSync, writeFileSync, existsSync } from 'node:fs';
import { join } from 'node:path';
import { startDashboard } from '../src/dashboard/server.mjs';
import { FakeModel, SYSTEM_PROMPTS } from '../src/discover/model.mjs';
import { layoutDiagram } from '../src/dashboard/layout.mjs';
import { makeRepo, req, authed } from './helpers/dash-fixture.mjs';

// Spec 006 stage 3: the architecture diagram. Red first.
const open = [];
afterEach(async () => { while (open.length) await open.pop().close(); });
async function dash({ model, config = {}, mode = 'human' } = {}) {
  const repo = makeRepo({ mode });
  const d = await startDashboard({ root: repo.root, specDir: repo.dir, as: 'Eric', config, env: {}, model: model ?? null });
  open.push(d);
  return { d, ...repo };
}
const view = async (d) => (await req(d.port, { path: '/api/view', headers: authed(d) })).json();
const answer = async (d, qid, input = 'A') => (await req(d.port, { method: 'POST', path: '/api/answer', headers: authed(d), body: { qid, input } })).json();

const ARCH1 = { components: [{ id: 'intake', kind: 'service', label: 'order intake' }, { id: 'queue', kind: 'service', label: 'render queue', new: true }], edges: [['intake', 'queue']] };
const ARCH2 = { components: [...ARCH1.components.map((c) => ({ id: c.id, kind: 'service', label: c.label })), { id: 'voice', kind: 'service', label: 'voice', new: true }], edges: [['intake', 'queue'], ['queue', 'voice']] };

describe('arch-draft', () => {
  // R: FR-666
  it('has its own system prompt that states the reply shape', () => {
    expect(SYSTEM_PROMPTS['arch-draft']).toMatch(/components/);
    expect(SYSTEM_PROMPTS['arch-draft']).toMatch(/edges/);
    expect(SYSTEM_PROMPTS['arch-draft']).toMatch(/JSON/);
  });

  // R: FR-666
  it('runs after each answer, caches arch.json and flags only the newest component as new', async () => {
    let n = 0;
    const model = new FakeModel({ 'arch-draft': () => (n++ === 0 ? ARCH1 : ARCH2) });
    const { d, dir } = await dash({ model });
    await answer(d, 'fullScope', 'C');
    const a1 = JSON.parse(readFileSync(join(dir, 'arch.json'), 'utf8'));
    expect(a1.components.map((c) => c.id)).toEqual(['intake', 'queue']);
    expect(model.calls.filter((c) => c.task === 'arch-draft')).toHaveLength(1);
    expect(model.calls.find((c) => c.task === 'arch-draft').input.answers.fullScope).toBeTruthy();
    const v2 = await answer(d, 'v1slice', 'A');
    const a2 = JSON.parse(readFileSync(join(dir, 'arch.json'), 'utf8'));
    expect(a2.components.filter((c) => c.new).map((c) => c.id)).toEqual(['voice']);
    expect(v2.arch.source).toBe('model');
    expect(v2.arch.layout.nodes.map((x) => x.id).sort()).toEqual(['intake', 'queue', 'voice']);
  });

  // R: FR-666
  it('drops a reply that is not the arch shape and keeps the last arch.json', async () => {
    let n = 0;
    const model = new FakeModel({ 'arch-draft': () => (n++ === 0 ? ARCH1 : { nonsense: true }) });
    const { d, dir } = await dash({ model });
    await answer(d, 'fullScope', 'C');
    const v = await answer(d, 'v1slice', 'A');
    expect(JSON.parse(readFileSync(join(dir, 'arch.json'), 'utf8')).components).toHaveLength(2);
    expect(v.arch.note).toMatch(/not valid|malformed/);
  });

  // R: FR-667
  it('counts arch-draft against max_model_calls and stops, keeping the last diagram and saying why', async () => {
    const model = new FakeModel({ 'arch-draft': ARCH1, options: () => ({ options: ['one way', 'another way', 'a third way'], recommended: 'A', reason: 'simplest' }) });
    const { d, dir } = await dash({ model, config: { max_model_calls: 3 } });
    await answer(d, 'fullScope', 'C');
    expect(model.calls.filter((c) => c.task === 'arch-draft')).toHaveLength(1);
    const v = await answer(d, 'v1slice', 'A');
    expect(model.calls.filter((c) => c.task === 'arch-draft')).toHaveLength(1);
    expect(v.arch.note).toMatch(/max_model_calls/);
    expect(v.arch.components).toHaveLength(2);
    expect(JSON.parse(readFileSync(join(dir, 'state.json'), 'utf8')).usage.calls).toBe(3);
  });

  // R: FR-667
  it('counts arch-draft against max_cost_usd', async () => {
    const model = new FakeModel({ 'arch-draft': ARCH1 }, { usage: { input_tokens: 1000000, output_tokens: 0 } });
    const { d } = await dash({ model, config: { max_cost_usd: 1, price_in_per_mtok: 3 } });
    await answer(d, 'fullScope', 'C');
    await answer(d, 'v1slice', 'A');
    expect(model.calls.filter((c) => c.task === 'arch-draft')).toHaveLength(1);
    expect((await view(d)).arch.note).toMatch(/max_cost_usd/);
  });

  // R: FR-668
  it('with no model and no arch.json shows a plain no-model state and invents nothing', async () => {
    const { d } = await dash();
    await answer(d, 'fullScope', 'C');
    const v = await view(d);
    expect(v.arch.status).toBe('no-model');
    expect(v.arch.components).toEqual([]);
    expect(v.arch.note).toMatch(/no model configured/);
  });

  // R: FR-668
  it('with no model shows the last arch.json', async () => {
    const { d, dir } = await dash();
    writeFileSync(join(dir, 'arch.json'), JSON.stringify(ARCH1));
    const v = await answer(d, 'fullScope', 'C');
    expect(v.arch.components.map((c) => c.id)).toEqual(['intake', 'queue']);
    expect(v.arch.note).toMatch(/no model configured/);
  });
});

describe('stack.json and layout', () => {
  // R: FR-669
  it('draws from stack.json and plan.json when they exist, and does not call the model', async () => {
    const model = new FakeModel({ 'arch-draft': ARCH1 });
    const { d, dir } = await dash({ model });
    writeFileSync(join(dir, 'stack.json'), JSON.stringify({ components: [{ id: 'a', name: 'API', tool: 'Fastify', reason: 'small' }, { id: 'b', name: 'DB', tool: 'SQLite', reason: 'local' }], challenge: { rounds: [{}], quiescent: true } }));
    writeFileSync(join(dir, 'plan.json'), JSON.stringify({ connections: [{ from: 'a', to: 'b', label: 'rows' }] }));
    const v = await answer(d, 'fullScope', 'C');
    expect(v.arch.source).toBe('stack');
    expect(v.arch.components.map((c) => c.label)).toEqual(['API', 'DB']);
    expect(v.stack.rows.map((r) => r.chosen)).toEqual(['Fastify', 'SQLite']);
    expect(v.stack.rows[0].challenge).toBe('passed');
    expect(model.calls.filter((c) => c.task === 'arch-draft')).toHaveLength(0);
  });

  // R: FR-669
  it('lays out with elkjs: top-down, no overlapping cards, an edge per connection', async () => {
    const L = await layoutDiagram({ components: ARCH2.components, edges: ARCH2.edges });
    const by = Object.fromEntries(L.nodes.map((n) => [n.id, n]));
    expect(by.queue.y).toBeGreaterThan(by.intake.y);
    expect(by.voice.y).toBeGreaterThan(by.queue.y);
    for (const n of L.nodes) { expect(n.w).toBeGreaterThan(0); expect(n.h).toBe(84); }
    expect(L.edges).toHaveLength(2);
    expect(L.edges[0].points.length).toBeGreaterThanOrEqual(2);
    expect(L.width).toBeGreaterThan(0);
    const empty = await layoutDiagram({ components: [], edges: [] });
    expect(empty.nodes).toEqual([]);
  });
});

describe('external services', () => {
  const EXT = { components: [{ id: 'intake', kind: 'service', label: 'order intake' }, { id: 'voice-api', kind: 'service', label: 'voice api', new: true, external: true }], edges: [['intake', 'voice-api']] };

  // R: FR-666
  it('the arch-draft prompt asks for the optional external flag, and arch.json keeps it', async () => {
    expect(SYSTEM_PROMPTS['arch-draft']).toMatch(/external/);
    const { d, dir } = await dash({ model: new FakeModel({ 'arch-draft': EXT }) });
    const v = await answer(d, 'fullScope', 'C');
    expect(JSON.parse(readFileSync(join(dir, 'arch.json'), 'utf8')).components.find((c) => c.id === 'voice-api').external).toBe(true);
    expect(v.arch.components.find((c) => c.id === 'intake').external).toBe(false);
    expect(v.arch.layout.nodes.find((n) => n.id === 'voice-api').w).toBe(128);
    expect(v.arch.layout.nodes.find((n) => n.id === 'intake').w).toBe(200);
  });

  // R: FR-669
  it('maps external from stack.json components', async () => {
    const { d, dir } = await dash();
    writeFileSync(join(dir, 'stack.json'), JSON.stringify({ components: [{ id: 'a', name: 'API', tool: 'x', reason: 'y' }, { id: 'v', name: 'Voice', tool: 'ElevenLabs', reason: 'z', external: true }], challenge: null }));
    const v = await view(d);
    expect(v.arch.components.map((c) => c.external)).toEqual([false, true]);
  });
});
