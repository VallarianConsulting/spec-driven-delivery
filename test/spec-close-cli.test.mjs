import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { rmSync, writeFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { createServer } from '../src/connector/server.mjs';
import { main } from '../src/discover/spec-cli.mjs';
import { loadState } from '../src/discover/store.mjs';
import { tmpRoot, makeSpec, treeHash } from './helpers/close-fixture.mjs';

// Spec 008: the CLI verbs and the connector tools. Red first.
let root;
beforeEach(() => { root = tmpRoot('close-cli-'); });
afterEach(() => { rmSync(root, { recursive: true, force: true }); });
async function cli(args, { forcedBy = null, mode } = {}) {
  const out = [];
  const code = await main(['--root', root, ...args], { cwd: root, env: {}, out: (s) => out.push(s), err: (s) => out.push(s), ...(forcedBy ? { forcedBy, serverAnswerMode: mode } : {}) });
  return { code, text: out.join('\n') };
}
const specs = () => readdirSync(join(root, 'specs')).sort();

describe('spec close (FR-780, FR-781)', () => {
  // R: FR-780
  it('closes an approved, ticketed spec for a named person and records it', async () => {
    const { dir } = makeSpec(root);
    const r = await cli(['close', '--as', 'Eric']);
    expect(r.code).toBe(0);
    expect(r.text).toMatch(/Closed by Eric/);
    expect(loadState(dir).closed).toMatchObject({ by: 'human', name: 'Eric', tickets: 3 });
  });

  // R: FR-780
  it('refuses an unapproved spec, and a spec with no tickets, and says why', async () => {
    makeSpec(root, { approved: false });
    const a = await cli(['close', '--as', 'Eric']);
    expect(a).toMatchObject({ code: 1 });
    expect(a.text).toMatch(/approved/);
    const root2 = tmpRoot('close-cli2-');
    makeSpec(root2, { tasks: 0 });
    const out = [];
    const code = await main(['--root', root2, 'close', '--as', 'Eric'], { cwd: root2, env: {}, out: (s) => out.push(s), err: (s) => out.push(s) });
    expect(code).toBe(1);
    expect(out.join('\n')).toMatch(/tickets/);
    rmSync(root2, { recursive: true, force: true });
  });

  // R: FR-780
  it('a person with no name is refused', async () => {
    makeSpec(root);
    const r = await cli(['close']);
    expect(r.code).toBe(1);
    expect(r.text).toMatch(/name/i);
  });

  // R: FR-781
  it('after closing, every changing verb is refused with the closed message and nothing changes', async () => {
    const { dir } = makeSpec(root);
    await cli(['close', '--as', 'Eric']);
    const before = treeHash(dir);
    for (const args of [['answer', 'goal', 'new goal'], ['chat', 'hello'], ['stakes', 'customer'], ['tier', 'full'], ['cuts', 'cut-1', 'accept'], ['approve', '--by', 'Eric'], ['done'], ['undo'], ['next']]) {
      const r = await cli(args);
      expect(r.code, args.join(' ')).toBe(1);
      expect(r.text, args.join(' ')).toMatch(new RegExp(`closed by Eric on ${new Date().toISOString().slice(0, 10)}.*reopen`, 'is')); // the day it was closed is today: the test must not hard-code a date
    }
    expect(treeHash(dir)).toBe(before);
    expect((await cli(['status'])).text).toMatch(/CLOSED by Eric/);
  });
});

describe('spec reopen, archive, unarchive (FR-782, FR-783, FR-784)', () => {
  // R: FR-782
  it('reopen makes the v2 folder and leaves the closed one alone', async () => {
    const { dir, name } = makeSpec(root);
    await cli(['close', '--as', 'Eric']);
    const before = treeHash(dir);
    const r = await cli(['reopen', '--as', 'Eric']);
    expect(r.code).toBe(0);
    expect(r.text).toContain(`specs/${name}-v2`);
    expect(specs()).toEqual([name, `${name}-v2`]);
    expect(treeHash(dir)).toBe(before);
    expect(loadState(join(root, 'specs', `${name}-v2`)).closed).toBeNull();
    // a bare `spec status` now means the newest spec, which is the open v2
    expect((await cli(['status'])).text).toMatch(/DRAFT|APPROVED/);
  });

  // R: FR-782
  it('reopen on a spec that is not closed is refused', async () => {
    makeSpec(root);
    const r = await cli(['reopen', '--as', 'Eric']);
    expect(r.code).toBe(1);
    expect(r.text).toMatch(/not closed/);
  });

  // R: FR-783, FR-784
  it('archive and unarchive record the person', async () => {
    const { dir } = makeSpec(root);
    expect((await cli(['archive', '--as', 'Eric'])).code).toBe(0);
    expect(loadState(dir).archived).toMatchObject({ by: 'human', name: 'Eric' });
    expect((await cli(['unarchive', '--as', 'Eric'])).code).toBe(0);
    expect(loadState(dir).archived).toBeNull();
  });

  // R: FR-784
  it('the question log shows who closed it', async () => {
    const { dir } = makeSpec(root);
    await cli(['close', '--as', 'Eric']);
    expect(require_read(join(dir, 'question-log.md'))).toMatch(/closed: by=human name=Eric/);
  });
});

import { readFileSync } from 'node:fs';
const require_read = (f) => readFileSync(f, 'utf8');

describe('connector tools (FR-780, FR-784)', () => {
  let client;
  async function connect() {
    await client?.close();
    const server = createServer({ cwd: root, env: {} });
    const [a, b] = InMemoryTransport.createLinkedPair();
    client = new Client({ name: 'test', version: '0' });
    await Promise.all([server.connect(b), client.connect(a)]);
  }
  const call = (name, args = {}) => client.callTool({ name, arguments: args });
  const text = (r) => r.content.map((c) => c.text).join('\n');
  afterEach(async () => { await client?.close(); });

  // R: FR-780
  it('lists spec_close, spec_reopen and spec_archive', async () => {
    await connect();
    const names = (await client.listTools()).tools.map((t) => t.name);
    expect(names).toEqual(expect.arrayContaining(['spec_close', 'spec_reopen', 'spec_archive']));
    expect(names).not.toContain('spec_unarchive');
  });

  // R: FR-784
  it('always acts as the agent: refused in human mode, accepted in agent mode, recorded as the agent', async () => {
    const { dir } = makeSpec(root);
    await connect();
    const no = await call('spec_close');
    expect(no.isError).toBe(true);
    expect(text(no)).toMatch(/agent may not close/);
    expect(loadState(dir).closed).toBeFalsy();
    // the caller cannot supply an identity
    const forged = await call('spec_close', { by: 'Eric', as: 'Eric' }).catch((e) => ({ isError: true, content: [{ text: String(e) }] }));
    expect(forged.isError).toBe(true);
    const root2 = tmpRoot('close-agent-');
    writeFileSync(join(root2, 'spec.config.json'), JSON.stringify({ answer_mode: 'agent' }));
    const b = makeSpec(root2, { mode: 'agent' });
    const server = createServer({ cwd: root2, env: {} });
    const [x, y] = InMemoryTransport.createLinkedPair();
    const c2 = new Client({ name: 't2', version: '0' });
    await Promise.all([server.connect(y), c2.connect(x)]);
    const ok = await c2.callTool({ name: 'spec_close', arguments: {} });
    expect(ok.isError).toBeFalsy();
    expect(loadState(b.dir).closed).toMatchObject({ by: 'agent', name: null });
    const refused = await c2.callTool({ name: 'spec_answer', arguments: { id: 'goal', answer: 'x', evidence: ['#12'] } });
    expect(refused.isError).toBe(true);
    expect(refused.content.map((c) => c.text).join('')).toMatch(/closed/);
    await c2.close();
    rmSync(root2, { recursive: true, force: true });
  });
});
