import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { mkdtempSync, rmSync, writeFileSync, mkdirSync, readdirSync, readFileSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { createServer } from '../src/connector/server.mjs';
import { main } from '../src/discover/spec-cli.mjs';
import { startSpec, addAmbition, runAmbition, decideItem, approvalBlockers } from '../src/discover/v2.mjs';
import { FakeModel } from '../src/discover/model.mjs';
import { IDEA, SCRIPT } from './fixtures/v2-scenario.mjs';

let root, client;
const text = (r) => r.content.map((c) => c.text).join('\n');
async function connect() {
  const server = createServer({ cwd: root, env: {} });
  const [a, b] = InMemoryTransport.createLinkedPair();
  client = new Client({ name: 'test', version: '0' });
  await Promise.all([server.connect(b), client.connect(a)]);
}
const call = (name, args = {}) => client.callTool({ name, arguments: args });
beforeEach(() => { root = mkdtempSync(join(tmpdir(), 'spec-lock-')); });
afterEach(async () => { await client?.close(); client = null; rmSync(root, { recursive: true, force: true }); });

describe('the connector cannot pick the root or the mode (FR-638)', () => {
  // R: FR-638
  it('exposes no root input, and a root pointing at an agent-mode subfolder is ignored: the mode is the server directory\'s', async () => {
    writeFileSync(join(root, 'spec.config.json'), '{"answer_mode":"human"}');
    mkdirSync(join(root, 'sub'));
    writeFileSync(join(root, 'sub', 'spec.config.json'), '{"answer_mode":"agent"}');
    await connect();
    const { tools } = await client.listTools();
    for (const t of tools) expect(Object.keys(t.inputSchema.properties), t.name).not.toContain('root');
    const r = await call('spec_start', { idea: IDEA, root: 'sub' });
    expect(text(r)).toMatch(/answer_mode=human/);
    expect(existsSync(join(root, 'sub', 'specs'))).toBe(false);
    expect(readdirSync(join(root, 'specs'))).toHaveLength(1);
  });

  // R: FR-638
  it('reads the mode once at server start: a config edited afterwards does not unlock agent mode', async () => {
    writeFileSync(join(root, 'spec.config.json'), '{"answer_mode":"human"}');
    await connect();
    writeFileSync(join(root, 'spec.config.json'), '{"answer_mode":"agent"}');
    const r = await call('spec_start', { idea: IDEA });
    expect(text(r)).toMatch(/answer_mode=human/);
  });

  // R: FR-638
  it('refuses any operation on a spec whose recorded mode differs from the server\'s', async () => {
    writeFileSync(join(root, 'spec.config.json'), '{"answer_mode":"human"}');
    mkdirSync(join(root, 'sub'));
    const out = [];
    await main(['--root', join(root, 'sub'), 'start', IDEA, '--mode', 'agent'], { cwd: root, env: {}, out: (s) => out.push(s), err: (s) => out.push(s) });
    const specPath = join('sub', 'specs', readdirSync(join(root, 'sub', 'specs'))[0]);
    await connect();
    for (const [tool, args] of [['spec_status', {}], ['spec_next', {}], ['spec_approve', {}], ['spec_plan', {}], ['spec_answer', { id: 'goal', answer: 'A' }]]) {
      const r = await call(tool, { spec: specPath, ...args });
      expect(r.isError, tool).toBe(true);
      expect(text(r), tool).toMatch(/answer_mode/);
    }
    const st = JSON.parse(readFileSync(join(root, specPath, 'state.json'), 'utf8'));
    expect(st.approved).toBeFalsy();
    expect(Object.keys(st.answers)).toEqual([]);
  });
});

describe('ambition add appends and keeps decisions (FR-609)', () => {
  const idea = 'Tidy the notes for the build script in our small repo please';
  const five = ['a', 'b', 'c', 'd', 'e'];

  // R: FR-609
  it('an add onto a recorded model pass appends, never wipes decided items, and records the author', async () => {
    let s = await runAmbition(startSpec({ idea }), new FakeModel({ ambition: { proposals: five } }));
    for (let n = 1; n <= 5; n++) s = decideItem(s, 'ambition', n, 'accepted', 'fine');
    const before = JSON.stringify(s.ambition.items);
    const after = addAmbition(s, 'a sixth', 'agent');
    expect(after.ambition.items).toHaveLength(6);
    expect(JSON.stringify(after.ambition.items.slice(0, 5))).toBe(before);
    expect(after.ambition.items[5]).toMatchObject({ text: 'a sixth', decision: null, by: 'agent' });
    expect(after.ambition.source).toBe('model');
    expect(approvalBlockers(after).join('\n')).not.toMatch(/needs 5 proposals/);
    expect(approvalBlockers(after).join('\n')).toMatch(/ambition proposal #6 undecided/);
  });

  // R: FR-609
  it('through the CLI under forcedBy agent, outside agent mode, decisions survive an add', async () => {
    const f = join(root, 'fake.json');
    writeFileSync(f, JSON.stringify(SCRIPT));
    const run = (argv, opts = {}) => main(['--root', root, ...argv], { cwd: root, env: { SPEC_FAKE_MODEL: f }, out() {}, err() {}, ...opts });
    await run(['start', IDEA, '--mode', 'evidence']);
    await run(['ambition', 'run']);
    await run(['ambition', 'decide', '1', 'accepted', 'owner agreed']);
    const dir = join(root, 'specs', readdirSync(join(root, 'specs'))[0]);
    expect(await run(['ambition', 'add', 'Something new'], { forcedBy: 'agent' })).toBe(0);
    const st = JSON.parse(readFileSync(join(dir, 'state.json'), 'utf8'));
    expect(st.ambition.items).toHaveLength(6);
    expect(st.ambition.items[0]).toMatchObject({ decision: 'accepted', why: 'owner agreed' });
    expect(st.ambition.items[5]).toMatchObject({ text: 'Something new', by: 'agent' });
  });
});
