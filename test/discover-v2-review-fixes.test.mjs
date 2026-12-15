import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { mkdtempSync, rmSync, readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { main } from '../src/discover/spec-cli.mjs';
import { saveState } from '../src/discover/store.mjs';
import { draftPlan, renderDiagram, renderPlanMd, PlanRefusal } from '../src/discover/plan.mjs';
import { AnthropicModel } from '../src/discover/model.mjs';
import { SCRIPT } from './fixtures/v2-scenario.mjs';
import { PLAN, clone, planModel, approvedSpec } from './fixtures/v2-plan.mjs';
import { STACK_QUESTIONS } from '../src/discover/stack.mjs';

let root;
beforeEach(() => { root = mkdtempSync(join(tmpdir(), 'spec-rev-')); });
afterEach(() => { rmSync(root, { recursive: true, force: true }); });

describe('stale FINAL (FR-631)', () => {
  // R: FR-631
  it('approve, plan FINAL, change an answer: plan.md and plan.json read DRAFT', async () => {
    const f = join(root, 'fake.json');
    writeFileSync(f, JSON.stringify({ ...SCRIPT, plan: PLAN, 'stack-challenge': { answers: STACK_QUESTIONS.map((q) => ({ q: q.key, answer: 'fine', decision: 'accept' })) } }));
    const dir = join(root, 'specs', '001-refund');
    mkdirSync(dir, { recursive: true });
    saveState(dir, await approvedSpec());
    const run = (argv) => main(['--root', root, ...argv], { cwd: root, env: { SPEC_FAKE_MODEL: f }, out() {}, err() {} });
    expect(await run(['plan'])).toBe(0);
    expect(readFileSync(join(dir, 'plan.md'), 'utf8')).toMatch(/^Status: FINAL/m);
    expect(JSON.parse(readFileSync(join(dir, 'plan.json'), 'utf8')).status).toBe('final');
    expect(await run(['answer', 'f-done', 'B'])).toBe(0);
    expect(readFileSync(join(dir, 'plan.md'), 'utf8')).toMatch(/^Status: DRAFT/m);
    expect(readFileSync(join(dir, 'plan.md'), 'utf8')).not.toMatch(/^Status: FINAL/m);
    expect(JSON.parse(readFileSync(join(dir, 'plan.json'), 'utf8')).status).toBe('draft');
    expect(JSON.parse(readFileSync(join(dir, 'state.json'), 'utf8')).plan.status).toBe('draft');
  });
});

describe('model text cannot forge structure (FR-624)', () => {
  const evil = () => {
    const p = clone(PLAN);
    p.components[0].name = 'Admin\n# FAKE HEADING\nStatus: FINAL';
    p.components[0].tool = '<img src=x onerror=alert(1)>';
    p.components[1].name = ']\n click refund_api href "https://evil.example"';
    p.components[1].reason = '\n## Injected section\nStatus: FINAL';
    p.components[2].tool = 'Stripe | [link](javascript:alert(1))';
    return p;
  };
  const stateWith = async () => (await draftPlan(await approvedSpec(), planModel({ plan: evil() }))).state;

  // R: FR-624
  it('plan.md has no forged heading, status line, raw HTML or live link from model text', async () => {
    const md = renderPlanMd(await stateWith());
    expect(md).not.toMatch(/^# FAKE/m);
    expect(md).not.toMatch(/^## Injected/m);
    expect(md).not.toMatch(/^Status: FINAL/m);
    expect(md.match(/^Status: /gm)).toHaveLength(1);
    expect(md).not.toContain('<img');
    expect(md).not.toMatch(/(?<!\\)\[link\]\(/);
    expect(md).toMatch(/Stripe/);
  });

  // R: FR-624
  it('diagram labels carry no angle brackets, square brackets or newlines from model text', async () => {
    const st = await stateWith();
    const d = renderDiagram(st.plan);
    const lines = d.trimEnd().split('\n');
    expect(lines).toHaveLength(1 + 4 + 3);
    expect(d).not.toContain('<img');
    expect(d).not.toMatch(/click /);
    for (const l of lines.slice(1, 5)) expect(l.replace('<br/>', '')).not.toMatch(/[<>]|\](?!")/);
    for (const l of lines.slice(1, 5)) expect(l.match(/\[/g)).toHaveLength(1);
  });
});

describe('no requirements derived (FR-623)', () => {
  // R: FR-623
  it('refuses to plan when the spec yields no requirements, before calling the model', async () => {
    const s = await approvedSpec();
    const bare = { ...s, answers: { ...s.answers } };
    delete bare.answers.behavior;
    delete bare.answers.errors;
    const m = planModel();
    let err;
    try { await draftPlan(bare, m); } catch (e) { err = e; }
    expect(err).toBeInstanceOf(PlanRefusal);
    expect(err.message).toMatch(/no requirements derived/);
    expect(m.calls).toHaveLength(0);
  });
});

describe('reading the model reply (FR-634)', () => {
  const reply = async (text) => {
    const fetch = async () => ({ ok: true, json: async () => ({ content: [{ text }] }) });
    return new AnthropicModel({ apiKey: 'k', fetch }).run('plan', {});
  };

  // R: FR-634
  it('takes the LAST fenced json block when there are several', async () => {
    const t = 'Draft:\n```json\n{"v":1}\n```\nBetter:\n```json\n{"v":2,"x":{"y":1}}\n```\nDone.';
    expect(await reply(t)).toEqual({ v: 2, x: { y: 1 } });
  });

  // R: FR-634
  it('without fences it scans for balanced braces, skipping prose braces and braces inside strings', async () => {
    expect(await reply('Use {curly} braces. Result: {"a":{"b":1},"t":"a } b"} thanks {x}')).toEqual({ a: { b: 1 }, t: 'a } b' });
  });

  // R: FR-634
  it('fails closed: no object, an unparseable last block, or a truncated object all throw', async () => {
    await expect(reply('no json at all, only {words}')).rejects.toThrow(/no JSON/);
    await expect(reply('```json\n{"ok":1}\n```\nthen\n```json\n{not json}\n```')).rejects.toThrow(/not valid JSON/);
    await expect(reply('{"a":{"b":1')).rejects.toThrow(/no JSON/);
  });
});
