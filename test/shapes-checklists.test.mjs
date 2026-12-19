import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { mkdtempSync, rmSync, readFileSync, readdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { main } from '../src/discover/spec-cli.mjs';
import { FakeModel } from '../src/discover/model.mjs';
import { v2Questions, approvalBlockers, startSpec, applyAnswer } from '../src/discover/v2.mjs';
import { buildTickets, writeTicketFiles } from '../src/discover/tickets.mjs';
import { SCRIPT, IDEA } from './fixtures/v2-scenario.mjs';

// T-730..T-735 (FR-760..765): typed boxes, must-answer checklists, tickets from answers, who runs it. Red first.
const AGENT_GRAPH = { components: [{ id: 'triage', label: 'triage agent', kind: 'agent', new: true }, { id: 'db', label: 'orders db', kind: 'database' }], edges: [['triage', 'db']] };
const NO_RUNNER = { components: [{ id: 'api', label: 'refund api', kind: 'service' }, { id: 'db', label: 'orders db', kind: 'database' }], edges: [['api', 'db']] };
const NO_KIND = { components: [{ id: 'triage', label: 'triage agent' }, { id: 'db', label: 'orders db' }], edges: [['triage', 'db']] };

let root;
beforeEach(() => { root = mkdtempSync(join(tmpdir(), 'shp-')); });
afterEach(() => { rmSync(root, { recursive: true, force: true }); });
async function spec(args, model) {
  const out = [];
  const code = await main(['--root', root, ...args], { cwd: root, env: {}, model, out: (s) => out.push(s), err: (s) => out.push(s) });
  return { code, text: out.join('\n') };
}
const dir = () => join(root, 'specs', readdirSync(join(root, 'specs'))[0]);
const read = (f) => JSON.parse(readFileSync(join(dir(), f), 'utf8'));
const mk = (arch) => new FakeModel({ ...SCRIPT, 'arch-draft': arch });
const archCalls = (m) => m.calls.filter((c) => c.task === 'arch-draft');
const ids = () => v2Questions(read('state.json')).map((q) => q.id);
const shapeIds = (box) => ids().filter((i) => i.startsWith(`shape:${box}:`));

describe('typed boxes (FR-760)', () => {
  // R: FR-760
  it('keeps the kind a draft assigns and asks the model once', async () => {
    const m = mk(AGENT_GRAPH);
    await spec(['start', IDEA, '--stakes', 'customer'], m);
    expect(archCalls(m)).toHaveLength(1);
    expect(read('arch.json').components.map((c) => c.kind)).toEqual(['agent', 'database']);
  });

  // R: FR-760
  it('refuses a draft with a box that has no kind and retries once, telling the model which boxes', async () => {
    let n = 0;
    const m = new FakeModel({ ...SCRIPT, 'arch-draft': () => (n++ === 0 ? NO_KIND : AGENT_GRAPH) });
    await spec(['start', IDEA, '--stakes', 'customer'], m);
    const calls = archCalls(m);
    expect(calls).toHaveLength(2);
    expect(calls[1].input.retry.boxes).toEqual(['triage', 'db']);
    expect(read('arch.json').components.map((c) => c.kind)).toEqual(['agent', 'database']);
    expect(ids().some((i) => i.endsWith(':kind'))).toBe(false);
  });

  // R: FR-760
  it('marks a box unknown when the retry also has no kind, and turns it into a question for a person', async () => {
    const m = mk(NO_KIND);
    await spec(['start', IDEA, '--stakes', 'customer'], m);
    expect(archCalls(m)).toHaveLength(2);
    expect(read('arch.json').components.map((c) => c.kind)).toEqual(['unknown', 'unknown']);
    const q = v2Questions(read('state.json')).find((x) => x.id === 'shape:triage:kind');
    expect(q.options).toHaveLength(3);
    expect(q.recommended).toBe('A');
    const r = await spec(['answer', 'shape:triage:kind', 'D: agent'], m);
    expect(r.code).toBe(0);
    expect(shapeIds('triage')).toContain('shape:triage:agent:source');
    const bad = await spec(['answer', 'shape:db:kind', 'D: a thing'], m);
    expect(bad.code).not.toBe(0);
    expect(bad.text).toMatch(/name one kind/);
  });
});

describe('the checklists are data (FR-761)', () => {
  // R: FR-761
  it('lives in src/discover/shapes.json with a checklist for every kind, three options per question', () => {
    const j = JSON.parse(readFileSync(new URL('../src/discover/shapes.json', import.meta.url), 'utf8'));
    for (const k of ['agent', 'service', 'database', 'file_store', 'queue', 'outside_service', 'browser', 'schedule', 'person', 'screen']) {
      expect(j.kinds[k].items.length, k).toBeGreaterThan(0);
      for (const it of j.kinds[k].items) {
        expect(it.options, `${k}.${it.id}`).toHaveLength(3);
        expect('ABC').toContain(it.recommended);
        expect(it.reason).toBeTruthy();
      }
    }
    const build = j.kinds.agent.items.filter((i) => i.when?.source === 'build').map((i) => i.id);
    expect(build).toEqual(['model', 'tools', 'wake', 'comms', 'memory', 'spend', 'downtime', 'review']);
  });
});

describe('approval waits for every box (FR-762)', () => {
  // R: FR-762
  it('refuses spec approve for an agent box with an empty source, naming the box and the missing item', async () => {
    const m = mk(AGENT_GRAPH);
    await spec(['start', IDEA, '--stakes', 'customer'], m);
    const r = await spec(['approve', '--by', 'Eric'], m);
    expect(r.code).not.toBe(0);
    expect(r.text).toMatch(/box "triage agent" \(agent\) has 1 open checklist item: source/);
    expect(r.text).toMatch(/box "orders db" \(database\) has 6 open checklist items: engine, hosting, access, migrations, backups, retention/);
  });

  // R: FR-762
  it('asks each checklist item as a three-options-plus-custom question on its box', async () => {
    await spec(['start', IDEA, '--stakes', 'customer'], mk(AGENT_GRAPH));
    const q = v2Questions(read('state.json')).find((x) => x.id === 'shape:triage:agent:source');
    expect(q.box).toBe('triage');
    expect(q.options.map((o) => o.key)).toEqual(['A', 'B', 'C']);
    expect(q.recommended).toBe('A');
    expect(q.prompt).toMatch(/^triage agent \(agent\)/);
  });

  // R: FR-762
  it('an agent that already exists needs its path, and then asks only for its interface', async () => {
    const m = mk(AGENT_GRAPH);
    await spec(['start', IDEA, '--stakes', 'customer'], m);
    const bad = await spec(['answer', 'shape:triage:agent:source', 'B'], m);
    expect(bad.code).not.toBe(0);
    expect(bad.text).toMatch(/needs its path/);
    const ok = await spec(['answer', 'shape:triage:agent:source', 'B: agents/triage/'], m);
    expect(ok.code).toBe(0);
    expect(shapeIds('triage')).toEqual(['shape:triage:agent:source', 'shape:triage:agent:interface']);
  });

  // R: FR-762
  it('answering every open box item clears the shape blockers', async () => {
    const m = mk(NO_RUNNER);
    await spec(['start', IDEA, '--stakes', 'customer'], m);
    // answering who-runs-it adds a runner box, whose own questions then appear: go until none is left
    for (let pass = 0; pass < 4; pass++) for (const id of (await spec(['next'], m), ids()).filter((i) => i.startsWith('shape:') && !(i in read('state.json').answers))) await spec(['answer', id, 'R'], m);
    expect(approvalBlockers(read('state.json')).filter((b) => /checklist|runs it/.test(b))).toEqual([]);
  });
});

describe('answers that imply work become tickets (FR-763)', () => {
  // R: FR-763
  it('"we build it" opens all eight agent questions, and answering them makes tools, memory, wake-up and comms tickets linked to the box', async () => {
    const m = mk(AGENT_GRAPH);
    await spec(['start', IDEA, '--stakes', 'customer'], m);
    expect(shapeIds('triage')).toEqual(['shape:triage:agent:source']);
    await spec(['answer', 'shape:triage:agent:source', 'A'], m);
    const open = shapeIds('triage').filter((i) => i !== 'shape:triage:agent:source');
    expect(open.map((i) => i.split(':')[3])).toEqual(['model', 'tools', 'wake', 'comms', 'memory', 'spend', 'downtime', 'review']);
    for (const id of open) await spec(['answer', id, 'R'], m);
    const state = read('state.json');
    const set = buildTickets(state, dir());
    const mine = set.tickets.filter((t) => t.component === 'triage');
    expect(mine.length).toBeGreaterThanOrEqual(4);
    for (const w of [/tools/i, /memory/i, /wake-up/i, /talks to other agents/i]) expect(mine.some((t) => w.test(t.title)), String(w)).toBe(true);
    expect(new Set(mine.map((t) => t.id)).size).toBe(mine.length);
    for (const t of mine) { expect(t.box).toBe('triage'); expect(t.body.split('\n')[0]).toMatch(/^triage agent needs /); }
    writeTicketFiles(set, dir());
    expect(readFileSync(join(dir(), 'report', 'tickets', `${mine[0].id}.md`), 'utf8')).toMatch(/Linked box: triage/);
  });

  // R: FR-763
  it('an answer that implies no work (nothing kept between runs) makes no ticket', async () => {
    const m = mk(AGENT_GRAPH);
    await spec(['start', IDEA, '--stakes', 'customer'], m);
    await spec(['answer', 'shape:triage:agent:source', 'A'], m);
    await spec(['answer', 'shape:triage:agent:memory', 'A'], m);
    await spec(['answer', 'shape:triage:agent:tools', 'B'], m);
    const set = buildTickets(read('state.json'), dir());
    const titles = set.tickets.map((t) => t.title);
    expect(titles.some((t) => /memory/i.test(t))).toBe(false);
    expect(titles.some((t) => /tools/i.test(t))).toBe(true);
  });
});

describe('changing a box kind re-opens its checklist (FR-764)', () => {
  // R: FR-764
  it('drops the box answers, withdraws approval and asks the new kind\'s questions', async () => {
    const { setKind } = await import('../src/discover/shapes.mjs');
    const m = mk(AGENT_GRAPH);
    await spec(['start', IDEA, '--stakes', 'customer'], m);
    await spec(['answer', 'shape:triage:agent:source', 'A'], m);
    await spec(['answer', 'shape:triage:agent:tools', 'R'], m);
    const before = read('state.json');
    const after = setKind({ ...before, approved: true }, 'triage', 'service', 'Eric');
    expect(after.approved).toBe(false);
    expect(Object.keys(after.answers).filter((k) => k.startsWith('shape:triage:'))).toEqual([]);
    expect(v2Questions(after).filter((q) => q.box === 'triage').map((q) => q.id)).toEqual(['where', 'supervised', 'reach', 'health'].map((i) => `shape:triage:service:${i}`));
    expect(after.log.at(-1)).toMatchObject({ ev: 'kind-changed', box: 'triage', from: 'agent', to: 'service' });
    expect(() => setKind(before, 'triage', 'robot')).toThrow(/kind must be one of/);
  });
});

describe('who runs it (FR-765)', () => {
  // R: FR-765
  it('is asked first once the graph exists', async () => {
    const r = await spec(['start', IDEA, '--stakes', 'customer'], mk(NO_RUNNER));
    expect(r.text).toMatch(/\[shape:runs-it\] Who runs this day to day/);
  });

  // R: FR-765
  it('an agent answer puts an agent box on the graph and brings in its checklist', async () => {
    const m = mk(NO_RUNNER);
    await spec(['start', IDEA, '--stakes', 'customer'], m);
    await spec(['answer', 'shape:runs-it', 'B'], m);
    await spec(['next'], m); // T-2070: answers only record; `next` runs the model work they owe
    const a = read('arch.json');
    const box = a.components.find((c) => c.id === 'runner-agent');
    expect(box).toMatchObject({ kind: 'agent', new: true });
    expect(a.edges).toContainEqual(['runner-agent', 'api']);
    expect(shapeIds('runner-agent')).toEqual(['shape:runner-agent:agent:source']);
    expect(approvalBlockers(read('state.json')).join('\n')).toMatch(/box "day-to-day agent" \(agent\) has 1 open checklist item: source/);
  });

  // R: FR-765
  it('a schedule answer adds a schedule box and a person answer adds a person box', async () => {
    const m = mk(NO_RUNNER);
    await spec(['start', IDEA, '--stakes', 'customer'], m);
    await spec(['answer', 'shape:runs-it', 'A+C'], m);
    await spec(['next'], m); // T-2070: answers only record; `next` runs the model work they owe
    const kinds = read('arch.json').components.map((c) => c.kind);
    expect(kinds).toEqual(expect.arrayContaining(['person', 'schedule']));
  });

  // R: FR-765
  it('blocks approval when the answer names a runner the graph does not have', () => {
    let st = startSpec({ idea: IDEA });
    st = { ...st, shapes: { boxes: { api: { label: 'refund api', kind: 'service', new: true } } } };
    st = applyAnswer(st, 'shape:runs-it', 'B');
    expect(approvalBlockers(st).join('\n')).toMatch(/who runs it says a agent, but the graph has no agent box/);
  });
});
