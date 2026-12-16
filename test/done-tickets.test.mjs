import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { mkdtempSync, rmSync, readFileSync, readdirSync, writeFileSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { main } from '../src/discover/spec-cli.mjs';
import { FakeModel } from '../src/discover/model.mjs';
import { trackerClient } from '../src/discover/tickets.mjs';
import { SCRIPT, IDEA } from './fixtures/v2-scenario.mjs';

// FR-742 (Eric 2026-12-16): at Done the build becomes tickets under one epic, from the plan the spec model wrote.
let root;
beforeEach(() => { root = mkdtempSync(join(tmpdir(), 'tix-')); writeFileSync(join(root, 'spec.config.json'), JSON.stringify({ answer_mode: 'lead', tracker: { kind: 'github', repo: 'acme/app' } })); });
afterEach(() => { rmSync(root, { recursive: true, force: true }); });
const run = async (args, extra = {}) => { const out = []; const code = await main(['--root', root, ...args], { cwd: root, env: {}, model: new FakeModel({ ...SCRIPT }), out: (s) => out.push(s), err: (s) => out.push(s), forcedBy: 'agent', serverAnswerMode: 'lead', ...extra }); return { code, text: out.join('\n') }; };
const dir = () => join(root, 'specs', readdirSync(join(root, 'specs'))[0]);
const PLAN = { components: [{ id: 'api', name: 'jobs api', tool: 'node' }, { id: 'web', name: 'review page', tool: 'html' }], connections: [{ from: 'web', to: 'api' }], buildOrder: ['api', 'web'],
  tasks: [{ id: 'T-001', title: 'jobs api with schema check', fr: ['FR-001'], component: 'api', test: 'POST a bad job -> 422; a good job -> 201' }, { id: 'T-002', title: 'review page', fr: ['FR-001'], component: 'web', test: 'unauthenticated GET -> 401' }] };
const seed = async () => { await run(['start', IDEA]); writeFileSync(join(dir(), 'plan.json'), JSON.stringify(PLAN)); };

describe('tickets under an epic (FR-742)', () => {
  // R: FR-742
  it('spec tickets writes an epic and one ticket per plan task, with the box, requirements, proving test and order', async () => {
    await seed();
    const r = await run(['tickets']);
    expect(r.code).toBe(0);
    expect(r.text).toMatch(/Nothing was created in a tracker/);
    const td = join(dir(), 'report', 'tickets');
    expect(readdirSync(td).sort()).toEqual(['EPIC.md', 'T-001.md', 'T-002.md']);
    expect(readFileSync(join(td, 'EPIC.md'), 'utf8')).toMatch(/- T-001: jobs api with schema check\n- T-002: review page/);
    const t2 = readFileSync(join(td, 'T-002.md'), 'utf8');
    expect(t2).toMatch(/Box: review page \(html\)/);
    expect(t2).toMatch(/Done when \(prove it, red first\): unauthenticated GET -> 401/);
    expect(t2).toMatch(/Builds on: T-001/);
    expect(t2).toMatch(/- FR-001: /);
    expect(existsSync(join(dir(), 'report', 'tickets.json'))).toBe(false);
  });

  // R: FR-742
  it('--push creates the epic then each child under it, records the ids, and never creates twice', async () => {
    await seed();
    const made = [];
    const client = { createEpic: async (e) => { made.push(['epic', e.title]); return 'E1'; }, createChild: async (t, epic) => { made.push([t.id, epic]); return `I-${t.id}`; } };
    expect((await run(['tickets', '--push'], { trackerClient: client })).code).toBe(0);
    expect(made).toEqual([['epic', expect.any(String)], ['T-001', 'E1'], ['T-002', 'E1']]);
    expect(JSON.parse(readFileSync(join(dir(), 'report', 'tickets.json'), 'utf8')).created).toEqual({ EPIC: 'E1', 'T-001': 'I-T-001', 'T-002': 'I-T-002' });
    await run(['tickets', '--push'], { trackerClient: client });
    expect(made.length).toBe(3);
  });

  // R: FR-742
  it('no plan means no tickets, and the github client refuses a bad repo and calls gh without a shell', async () => {
    await run(['start', IDEA]);
    expect((await run(['tickets'])).code).toBe(4);
    expect(() => trackerClient({ kind: 'github', repo: 'a b; rm -rf /' }, { run: async () => '' })).toThrow(/owner\/name/);
    const calls = [];
    const c = trackerClient({ kind: 'github', repo: 'acme/app' }, { run: async (cmd, args) => { calls.push([cmd, args]); return 'https://github.com/acme/app/issues/7\n'; } });
    expect(await c.createEpic({ title: 'x', body: 'y' })).toBe('https://github.com/acme/app/issues/7');
    expect(calls[0][0]).toBe('gh');
    expect(calls[0][1].slice(0, 4)).toEqual(['issue', 'create', '--repo', 'acme/app']);
    expect(() => trackerClient({ kind: 'linear', team: 't' }, { env: {} })).toThrow(/LINEAR_API_KEY/);
  });
});
