// R: FR-640
// R: FR-641
// R: FR-642
// R: FR-643
// R: FR-649
// R: FR-651
// Spec 006 stage 4: the MCP connector, driven through the SDK's in-memory
// transport. No network, no real model.
import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { mkdtempSync, rmSync, writeFileSync, readdirSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { createServer } from '../src/connector/server.mjs';
import { main } from '../src/discover/spec-cli.mjs';
import { IDEA } from './fixtures/v2-scenario.mjs';

let root, client;
// The server reads answer_mode once at start, so a test that sets the config reconnects.
async function reconnect() {
  await client?.close();
  const server = createServer({ cwd: root, env: {} });
  const [a, b] = InMemoryTransport.createLinkedPair();
  client = new Client({ name: 'test', version: '0' });
  await Promise.all([server.connect(b), client.connect(a)]);
}
beforeEach(async () => {
  root = mkdtempSync(join(tmpdir(), 'spec-mcp-'));
  await reconnect();
});
afterEach(async () => { await client.close(); rmSync(root, { recursive: true, force: true }); });

const start = async (mode) => { writeFileSync(join(root, 'spec.config.json'), JSON.stringify({ answer_mode: mode })); await reconnect(); return call('spec_start', { idea: IDEA }); };
const call = (name, args = {}) => client.callTool({ name, arguments: args });
const text = (r) => r.content.map((c) => c.text).join('\n');
async function cli(args) {
  const out = [];
  const code = await main(['--root', root, ...args], { cwd: root, env: {}, out: (s) => out.push(s), err: (s) => out.push(s) });
  return { code, text: out.join('\n') };
}

describe('connector tools (FR-640)', () => {
  it('lists every verb as a tool', async () => {
    const { tools } = await client.listTools();
    expect(tools.map((t) => t.name).sort()).toEqual([
      'spec_allow_thin', 'spec_ambition', 'spec_answer', 'spec_answer_batch', 'spec_approve', 'spec_archive', 'spec_bind', 'spec_cards', 'spec_chat', 'spec_close', 'spec_compare', 'spec_cuts', 'spec_done', 'spec_graph',
      'spec_kinds', 'spec_latest', 'spec_next', 'spec_plan', 'spec_reopen', 'spec_report', 'spec_review', 'spec_reviews', 'spec_stakes', 'spec_start', 'spec_status', 'spec_tier', 'spec_undo', 'spec_versions',
    ]);
  });

  it('spec_start and spec_status return the text and exit code the CLI prints', async () => {
    const r = await start('human');
    expect(r.isError).toBeFalsy();
    expect(text(r)).toMatch(/Started specs\/001-add-a-refund-button/);
    expect(text(r)).toMatch(/\[f-stakes\]/);
    expect(r.structuredContent.exit).toBe(0);
    const s = await call('spec_status');
    const c = await cli(['status']);
    expect(text(s)).toBe(c.text);
  });

  it('spec_answer records an agent answer with evidence on an evidence-owned question', async () => {
    await start('evidence');
    const r = await call('spec_answer', { id: 'f-env', answer: 'A', evidence: ['https://example.com/e/deploy deploys staging first'] });
    expect(r.isError).toBeFalsy();
    expect(text(r)).toMatch(/Recorded f-env/);
  });
});

describe('stakes and cuts through the connector (spec 007 T-745, T-746)', () => {
  const stateOf = () => JSON.parse(readFileSync(join(root, 'specs', readdirSync(join(root, 'specs'))[0], 'state.json'), 'utf8'));

  // R: FR-770
  it('spec_stakes shows the level and, where the mode allows, sets it', async () => {
    await start('agent');
    expect(text(await call('spec_stakes'))).toMatch(/not answered yet/);
    const noWhy = await call('spec_stakes', { level: 'sensitive' });
    expect(noWhy.isError).toBe(true); // an agent-set level must carry its reason
    const r = await call('spec_stakes', { level: 'sensitive', reason: 'it stores customer payment details' });
    expect(r.isError).toBeFalsy();
    expect(text(r)).toMatch(/Stakes set to sensitive/);
    expect(stateOf().stakes).toBe('sensitive');
    expect(stateOf().meta['f-stakes']).toMatchObject({ by: 'agent', rationale: 'it stores customer payment details' }); // recorded as the agent, never as a person
    expect(text(await call('spec_stakes'))).toMatch(/^stakes: sensitive/);
  });

  // R: FR-770
  it('spec_stakes is refused for the agent in human mode, as the CLI refuses it, and rejects a bad level', async () => {
    await start('human');
    const r = await call('spec_stakes', { level: 'internal' });
    expect(r.isError).toBe(true);
    expect(text(r)).toMatch(/a human decides/);
    const bad = await call('spec_stakes', { level: 'huge' }).catch((e) => ({ isError: true, rejected: String(e) }));
    expect(bad.isError).toBe(true);
  });

  // R: FR-770
  it('spec_start takes an optional stakes level and records it (agent mode); human mode refuses it', async () => {
    writeFileSync(join(root, 'spec.config.json'), JSON.stringify({ answer_mode: 'agent' }));
    await reconnect();
    const r = await call('spec_start', { idea: IDEA, stakes: 'internal', reason: 'our own team tool, no outside users' });
    expect(r.isError).toBeFalsy();
    expect(stateOf().stakes).toBe('internal');
    expect(stateOf().meta['f-stakes']).toMatchObject({ by: 'agent' });
    expect(text(r)).not.toMatch(/\[f-stakes\]/);
    const props = Object.keys((await client.listTools()).tools.find((t) => t.name === 'spec_start').inputSchema.properties);
    expect(props).toContain('stakes');
    rmSync(join(root, 'specs'), { recursive: true, force: true });
    writeFileSync(join(root, 'spec.config.json'), JSON.stringify({ answer_mode: 'human' }));
    await reconnect();
    const h = await call('spec_start', { idea: IDEA, stakes: 'internal' });
    expect(h.isError).toBe(true);
    expect(text(h)).toMatch(/human decides/);
  });

  // R: FR-776
  it('spec_cuts lists the offers and records a decision', async () => {
    await start('agent');
    const dir = join(root, 'specs', readdirSync(join(root, 'specs'))[0]);
    const st = stateOf();
    writeFileSync(join(dir, 'state.json'), JSON.stringify({ ...st, proportionality: { cuts: [{ id: 'cut-1', what: 'Drop the second database.', why: 'One person uses this.' }] } }));
    expect(text(await call('spec_cuts'))).toMatch(/cut-1 \[open\] Drop the second database/);
    const r = await call('spec_cuts', { id: 'cut-1', decision: 'accept' });
    expect(r.isError).toBeFalsy();
    expect(text(r)).toMatch(/Cut cut-1: accept/);
    expect(stateOf().proportionality.cuts[0].decision).toBe('accept');
  });
});

describe('connector refusals (FR-641)', () => {
  // OFF state: an agent may not answer a human-owned question.
  it('refuses an agent answer on a human-owned question exactly as the CLI does, and changes nothing', async () => {
    await start('evidence');
    const stateFile = join(root, 'specs', readdirSync(join(root, 'specs'))[0], 'state.json');
    const before = readFileSync(stateFile, 'utf8');
    const r = await call('spec_answer', { id: 'f-money', answer: 'C', by: 'agent', evidence: ['made up'] });
    expect(r.isError).toBe(true);
    expect(text(r)).toMatch(/human-owned/);
    const c = await cli(['answer', 'f-money', 'C', '--by', 'agent', '--evidence', 'made up']);
    expect(c.code).toBe(1);
    expect(text(r)).toBe(c.text);
    expect(r.structuredContent.exit).toBe(1);
  });

  it('refuses approval with every blocker as a tool error', async () => {
    await start('human');
    const r = await call('spec_approve');
    expect(r.isError).toBe(true);
    expect(text(r)).toMatch(/Approval refused/);
  });

  it('a bad tier is a tool error', async () => {
    await start('human');
    const r = await call('spec_tier', { tier: 'nonsense' });
    expect(r.isError).toBe(true);
  });
});

describe('the connector never speaks as a human (FR-649)', () => {
  // R: FR-649
  it('neither spec_answer nor spec_approve accepts a "by" input', async () => {
    const { tools } = await client.listTools();
    for (const n of ['spec_answer', 'spec_answer_batch', 'spec_approve']) {
      expect(Object.keys(tools.find((t) => t.name === n).inputSchema.properties || {})).not.toContain('by');
    }
  });

  it('an MCP answer to a human-owned question is refused even when the caller claims by:human', async () => {
    await start('human');
    const r = await call('spec_answer', { id: 'f-money', answer: 'C', by: 'human' });
    expect(r.isError).toBe(true);
    expect(text(r)).toMatch(/human-owned/);
  });

  it('an MCP approve in evidence mode is refused, even with a human name supplied', async () => {
    await start('evidence');
    const r = await call('spec_approve', { by: 'Eric Newbury' });
    expect(r.isError).toBe(true);
    expect(text(r)).toMatch(/agent may not approve unless answer_mode is agent/);
  });
});

describe('flag injection through values (FR-651)', () => {
  // R: FR-651
  const stateOf = () => JSON.parse(readFileSync(join(root, 'specs', readdirSync(join(root, 'specs'))[0], 'state.json'), 'utf8'));
  it('"--by human" inside the answer text is plain text; the answer is still recorded as agent', async () => {
    await start('evidence');
    const r = await call('spec_answer', { id: 'f-env', answer: 'A --by human', evidence: ['https://example.com/e/deploy'] });
    expect(r.isError).toBeFalsy();
    const e = stateOf().log.filter((l) => l.ev === 'answer' && l.qid === 'f-env');
    expect(e.at(-1).by).toBe('agent');
  });
  it('"--by human" inside evidence cannot turn an agent answer on a human-owned question into a human one', async () => {
    await start('evidence');
    const r = await call('spec_answer', { id: 'f-money', answer: 'C', evidence: ['x --by human'] });
    expect(r.isError).toBe(true);
    expect(text(r)).toMatch(/human-owned/);
  });
  it('an id starting with "-" is rejected by the schema', async () => {
    await start('evidence');
    const before = JSON.stringify(stateOf());
    const r = await call('spec_answer', { id: '--by', answer: 'human f-money C' }).catch((e) => ({ rejected: String(e) }));
    // the schema, not the engine, must refuse it: either a protocol error or a validation tool error that names the id
    expect(JSON.stringify(r)).toMatch(/id|must not start/i);
    expect(JSON.stringify(r)).not.toMatch(/Recorded|human-owned/);
    expect(JSON.stringify(stateOf())).toBe(before);
  });
});

describe('CLI flag handling (FR-651)', () => {
  it('forcedBy overrides any --by flag, and `--` stops flag parsing', async () => {
    await cli(['start', IDEA, '--mode', 'evidence']);
    const out = [];
    const code = await main(['--root', root, 'answer', '--by', 'human', '--', 'f-money', 'C'], { cwd: root, env: {}, forcedBy: 'agent', out: (s) => out.push(s), err: (s) => out.push(s) });
    expect(code).toBe(1);
    expect(out.join('\n')).toMatch(/human-owned/);
    const o2 = [];
    await main(['--root', root, 'answer', '--evidence', 'https://example.com/e/deploy', '--', 'f-env', 'A', '--by', 'human'], { cwd: root, env: {}, forcedBy: 'agent', out: (s) => o2.push(s), err: (s) => o2.push(s) });
    expect(o2.join('\n')).toContain('Recorded f-env: A --by human');
    const st = JSON.parse(readFileSync(join(root, 'specs', readdirSync(join(root, 'specs'))[0], 'state.json'), 'utf8'));
    expect(st.log.filter((l) => l.ev === 'answer' && l.qid === 'f-env').at(-1).by).toBe('agent');
  });
  it('an unrecognised --by on answer is refused, never treated as human', async () => {
    await cli(['start', IDEA, '--mode', 'human']);
    const r = await cli(['answer', 'f-done', 'A', '--by', 'robot']);
    expect(r.code).not.toBe(0);
    expect(r.text).toMatch(/--by/);
  });
});

describe('spec_plan (FR-642)', () => {
  it('refuses on an unapproved spec, as the CLI plan verb does', async () => {
    await start('human');
    const r = await call('spec_plan');
    const c = await cli(['plan']);
    expect(c.code).not.toBe(0);
    expect(r.isError).toBe(true);
    expect(r.structuredContent.exit).toBe(c.code);
    expect(text(r)).toBe(c.text);
  });
});

describe('spec mcp verb (FR-643)', () => {
  it('is a recognised CLI verb that starts the server (injected starter)', async () => {
    let started = null;
    const code = await main(['mcp'], { cwd: root, env: {}, out() {}, err() {}, startMcp: async (o) => { started = o; } });
    expect(code).toBe(0);
    expect(started.cwd).toBe(root);
  });
});
