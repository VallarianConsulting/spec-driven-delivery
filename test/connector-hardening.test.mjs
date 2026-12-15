// Review findings on #60: identity on every mutating verb, no mode or pack
// choice over MCP, path confinement, notify hardening.
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { mkdtempSync, rmSync, writeFileSync, readdirSync, readFileSync, symlinkSync, mkdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { createServer } from '../src/connector/server.mjs';
import { main } from '../src/discover/spec-cli.mjs';
import { IDEA } from './fixtures/v2-scenario.mjs';

let root, outside, client;
const specDir = () => join(root, 'specs', readdirSync(join(root, 'specs'))[0]);
const stateOf = () => JSON.parse(readFileSync(join(specDir(), 'state.json'), 'utf8'));
const text = (r) => r.content.map((c) => c.text).join('\n');

async function connect(opts = {}) {
  const server = createServer({ cwd: root, env: {}, ...opts });
  const [a, b] = InMemoryTransport.createLinkedPair();
  client = new Client({ name: 'test', version: '0' });
  await Promise.all([server.connect(b), client.connect(a)]);
}
const call = (name, args = {}) => client.callTool({ name, arguments: args });
async function cli(args, opts = {}) {
  const out = [];
  const code = await main(['--root', root, ...args], { cwd: root, env: {}, out: (s) => out.push(s), err: (s) => out.push(s), ...opts });
  return { code, text: out.join('\n') };
}
beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), 'spec-hard-'));
  outside = mkdtempSync(join(tmpdir(), 'spec-out-'));
});
afterEach(async () => { await client?.close(); client = null; rmSync(root, { recursive: true, force: true }); rmSync(outside, { recursive: true, force: true }); });

describe('identity on every mutating verb (FR-652)', () => {
  // R: FR-652
  it('an agent may propose an ambition item but not decide it outside agent mode; the refusal is logged', async () => {
    await cli(['start', IDEA, '--mode', 'evidence']);
    const add = await cli(['ambition', 'add', 'Partial refunds'], { forcedBy: 'agent' });
    expect(add.code).toBe(0);
    expect(stateOf().log.at(-1)).toMatchObject({ ev: 'ambition-added', by: 'agent' });
    const dec = await cli(['ambition', 'decide', '1', 'accepted', 'because'], { forcedBy: 'agent' });
    expect(dec.code).toBe(1);
    expect(dec.text).toMatch(/agent/i);
    expect(stateOf().ambition.items[0].decision).toBeNull();
    expect(stateOf().log.at(-1)).toMatchObject({ ev: 'refused', verb: 'ambition decide', by: 'agent' });
  });

  it('an agent may not grant allow-thin, nor set the tier below the floor, outside agent mode', async () => {
    await cli(['start', IDEA, '--mode', 'evidence']);
    const t = await cli(['tier', 'none', '--reason', 'small'], { forcedBy: 'agent' });
    expect(t.code).toBe(1);
    expect(stateOf().tier ?? null).not.toBe('none');
    expect(stateOf().log.at(-1)).toMatchObject({ ev: 'refused', verb: 'tier', by: 'agent' });
    const a = await cli(['allow-thin', 'basic', '--reason', 'r', '--ticket', 'VAL-1'], { forcedBy: 'agent' });
    expect(a.code).toBe(1);
    expect(stateOf().log.at(-1)).toMatchObject({ ev: 'refused', verb: 'allow-thin', by: 'agent' });
  });

  it('in agent mode the same decision is allowed and logged by agent; a human is logged by human', async () => {
    await cli(['start', IDEA, '--mode', 'agent']);
    await cli(['ambition', 'add', 'x'], { forcedBy: 'agent' });
    const dec = await cli(['ambition', 'decide', '1', 'accepted', 'fits'], { forcedBy: 'agent' });
    expect(dec.code).toBe(0);
    expect(stateOf().log.at(-1)).toMatchObject({ ev: 'decide', by: 'agent' });
    await cli(['ambition', 'add', 'y']);
    await cli(['ambition', 'decide', '2', 'rejected', 'no']);
    expect(stateOf().log.at(-1)).toMatchObject({ ev: 'decide', by: 'human' });
  });

  it('over MCP the decision is refused in evidence mode', async () => {
    await connect();
    writeFileSync(join(root, 'spec.config.json'), '{"answer_mode":"evidence"}');
    await call('spec_start', { idea: IDEA });
    await call('spec_ambition', { sub: 'add', text: 'x' });
    const r = await call('spec_ambition', { sub: 'decide', n: 1, decision: 'accepted', reason: 'y' });
    expect(r.isError).toBe(true);
    expect(stateOf().ambition.items[0].decision).toBeNull();
  });
});

describe('start cannot pick the mode or a pack over MCP (FR-653)', () => {
  // R: FR-653
  it('the answer mode comes from config; mode and pack are not accepted inputs', async () => {
    await connect();
    writeFileSync(join(root, 'spec.config.json'), '{"answer_mode":"human"}');
    const { tools } = await client.listTools();
    const props = Object.keys(tools.find((t) => t.name === 'spec_start').inputSchema.properties);
    expect(props).not.toContain('mode');
    expect(props).not.toContain('pack');
    const r = await call('spec_start', { idea: IDEA, mode: 'agent' });
    expect(text(r)).toMatch(/answer_mode=human/);
  });
  it('under forcedBy the CLI ignores --mode and SPEC_ANSWER_MODE', async () => {
    writeFileSync(join(root, 'spec.config.json'), '{"answer_mode":"human"}');
    const r = await cli(['start', IDEA, '--mode', 'agent'], { forcedBy: 'agent', env: { SPEC_ANSWER_MODE: 'agent' } });
    expect(r.text).toMatch(/answer_mode=human/);
  });
});

describe('paths stay inside the server working directory (FR-654)', () => {
  // R: FR-654
  it('refuses .., absolute outside paths and symlink escapes for root and spec', async () => {
    await connect();
    symlinkSync(outside, join(root, 'link'));
    for (const bad of ['..', outside, join(root, '..'), 'link', 'link/sub', 'a/../../x']) {
      const r = await call('spec_status', { root: bad });
      expect(r.isError, `root ${bad}`).toBe(true);
      expect(text(r)).toMatch(/outside|working directory/i);
      const r2 = await call('spec_status', { spec: bad });
      expect(r2.isError, `spec ${bad}`).toBe(true);
      expect(text(r2)).toMatch(/outside|working directory/i);
    }
    expect(readdirSync(outside)).toEqual([]);
  });
  it('accepts a subdirectory inside the working directory', async () => {
    await connect();
    mkdirSync(join(root, 'sub'));
    const r = await call('spec_start', { idea: IDEA, root: 'sub' });
    expect(r.isError).toBeFalsy();
    expect(readdirSync(join(root, 'sub', 'specs')).length).toBe(1);
  });
});

describe('notify hardening (FR-655)', () => {
  // R: FR-655
  it('the stdout plug-in writes to stderr under the connector, never to the protocol stream', async () => {
    writeFileSync(join(root, 'spec.config.json'), '{"answer_mode":"human","notify":[{"type":"stdout"}]}');
    const o = vi.spyOn(process.stdout, 'write').mockImplementation(() => true);
    const e = vi.spyOn(process.stderr, 'write').mockImplementation(() => true);
    try {
      await connect();
      await call('spec_start', { idea: IDEA });
      expect(o.mock.calls.map((c) => String(c[0])).join('')).not.toMatch(/\[notify\]/);
      expect(e.mock.calls.map((c) => String(c[0])).join('')).toMatch(/\[notify\]/);
    } finally { o.mockRestore(); e.mockRestore(); }
  });
  it('webhook fetches carry an abort signal, and failure logs never echo the error body', async () => {
    writeFileSync(join(root, 'spec.config.json'), '{"answer_mode":"human","notify":[{"type":"webhook","url":"https://example.invalid/hook"}]}');
    const signals = []; const logged = [];
    const fetch = async (u, init) => { signals.push(init.signal); throw new Error('boom https://hooks.example/SECRETTOKEN'); };
    await cli(['start', IDEA, '--mode', 'human'], { notifyTransports: { fetch, log: { error: (m) => logged.push(m) } } });
    expect(signals[0]).toBeInstanceOf(AbortSignal);
    expect(logged.length).toBeGreaterThan(0);
    expect(logged.join('\n')).not.toMatch(/SECRETTOKEN|boom/);
  });
  it('a notifier that never answers cannot hold the operation past the cap', async () => {
    const t0 = Date.now();
    const r = await cli(['start', IDEA, '--mode', 'human'], { notifier: { notify: () => new Promise(() => {}) }, notifyWaitMs: 50 });
    expect(r.code).toBe(0);
    expect(Date.now() - t0).toBeLessThan(3000);
  });
});
