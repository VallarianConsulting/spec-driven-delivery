import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { mkdtempSync, rmSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { main } from '../src/discover/spec-cli.mjs';
import { FakeModel, SYSTEM_PROMPTS } from '../src/discover/model.mjs';
import { SCRIPT, IDEA } from './fixtures/v2-scenario.mjs';

// FR-738..740 (Eric 2026-12-16): one level inside each box, a contract card per piece; boxes for machines
// are conceptual roles, and which real machine fills a role is a separate binding a lead agent or person adds.
let root;
beforeEach(() => { root = mkdtempSync(join(tmpdir(), 'cards-')); writeFileSync(join(root, 'spec.config.json'), JSON.stringify({ answer_mode: 'lead' })); });
afterEach(() => { rmSync(root, { recursive: true, force: true }); });
const run = async (args, model, by = 'agent') => { const out = []; const code = await main(['--root', root, ...args], { cwd: root, env: {}, model, out: (s) => out.push(s), err: (s) => out.push(s), ...(by === 'agent' ? { forcedBy: 'agent', serverAnswerMode: 'lead' } : {}) }); return { code, text: out.join('\n') }; };
const dir = () => join(root, 'specs', readdirSync(join(root, 'specs'))[0]);
const read = () => JSON.parse(readFileSync(join(dir(), 'state.json'), 'utf8'));
const G = { components: [{ id: 'web', label: 'next.js site' }, { id: 'render-host', label: 'render host' }, { id: 'pg', label: 'postgres' }], edges: [['web', 'pg'], ['web', 'render-host']] };
const CARD = (does) => ({ does, inputs: ['a job request'], outputs: ['a finished video'], calledBy: ['web'], keeps: 'nothing', choices: ['node 22'] });
const CARDS = { cards: { web: CARD('serves the review page'), 'render-host': CARD('renders videos'), pg: CARD('stores jobs') } };
const mk = (cards = () => CARDS) => new FakeModel({ ...SCRIPT, 'arch-draft': () => G, 'card-draft': cards });

describe('contract cards (FR-738)', () => {
  // R: FR-738
  it('spec cards drafts one card per graph piece and writes them into Build components', async () => {
    const m = mk();
    await run(['start', IDEA], m);
    const r = await run(['cards'], m);
    expect(r.code).toBe(0);
    const st = read();
    expect(Object.keys(st.cards.byId).sort()).toEqual(['pg', 'render-host', 'web']);
    expect(st.cards.byId.web).toMatchObject({ does: 'serves the review page', calledBy: ['web'] });
    const md = readFileSync(join(dir(), 'spec.md'), 'utf8');
    expect(md).toMatch(/## Build components\n### next\.js site\n- \*\*Does:\*\* serves the review page/);
    expect(md).not.toMatch(/## Build components\n_\(not answered yet\)_/);
    const input = m.calls.find((c) => c.task === 'card-draft').input;
    expect(input.graph.components.map((c) => c.id)).toEqual(['web', 'render-host', 'pg']);
  });

  // R: FR-738
  it('a card for a piece not in the graph is dropped, a missing card is reported, a malformed reply changes nothing', async () => {
    const m = mk(() => ({ cards: { web: CARD('serves'), ghost: CARD('nope') } }));
    await run(['start', IDEA], m);
    const r = await run(['cards'], m);
    expect(r.text).toMatch(/no card for: render-host, pg/);
    expect(Object.keys(read().cards.byId)).toEqual(['web']);
    const bad = mk(() => ({ nonsense: true }));
    const r2 = await run(['cards'], bad);
    expect(r2.code).not.toBe(0);
    expect(Object.keys(read().cards.byId)).toEqual(['web']);
  });

  // R: FR-738
  it('cards drawn before the graph changed are flagged as out of date', async () => {
    const m = mk();
    await run(['start', IDEA], m);
    await run(['cards'], m);
    const a = JSON.parse(readFileSync(join(dir(), 'arch.json'), 'utf8'));
    writeFileSync(join(dir(), 'arch.json'), JSON.stringify({ ...a, updatedAt: '2999-01-01T00:00:00.000Z' }));
    const r = await run(['cards', '--show'], m);
    expect(r.text).toMatch(/out of date/);
  });
});

describe('roles and bindings (FR-739, FR-740)', () => {
  // R: FR-739
  it('the drawing and card prompts keep machines conceptual', () => {
    expect(SYSTEM_PROMPTS['arch-draft']).toMatch(/role/i);
    expect(SYSTEM_PROMPTS['arch-draft']).toMatch(/never (a|the) (specific|named) machine/i);
    expect(SYSTEM_PROMPTS['card-draft']).toMatch(/role/i);
    expect(SYSTEM_PROMPTS['arch-draft']).toMatch(/is NOT a box/);
  });

  // R: FR-740
  it('spec bind maps a role to a real machine in a separate Where it runs section, and only for pieces in the graph', async () => {
    const m = mk();
    await run(['start', IDEA], m);
    const r = await run(['bind', 'render-host', 'basement-backend-server (our compute box)'], m);
    expect(r.code).toBe(0);
    expect(read().bindings).toEqual({ 'render-host': 'basement-backend-server (our compute box)' });
    const md = readFileSync(join(dir(), 'spec.md'), 'utf8');
    expect(md).toMatch(/## Where it runs \(this setup\)\n- render host: basement-backend-server \(our compute box\)/);
    const bad = await run(['bind', 'nope', 'x'], m);
    expect(bad.code).not.toBe(0);
  });
});
