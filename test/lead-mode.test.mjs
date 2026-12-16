import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { mkdtempSync, rmSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { main } from '../src/discover/spec-cli.mjs';
import { FakeModel } from '../src/discover/model.mjs';
import { SCRIPT, IDEA } from './fixtures/v2-scenario.mjs';

// Lead mode (Eric 2026-12-16: two models, the spec model and the lead agent): the spec model draws, asks
// and reviews but never answers itself; the lead agent answers every question through the connector with
// a reason; a person can still overrule; Done stays a person's button.
let root;
beforeEach(() => { root = mkdtempSync(join(tmpdir(), 'lead-')); writeFileSync(join(root, 'spec.config.json'), JSON.stringify({ answer_mode: 'lead' })); });
afterEach(() => { rmSync(root, { recursive: true, force: true }); });
async function spec(args, model, extra = {}) {
  const out = [];
  const code = await main(['--root', root, ...args], { cwd: root, env: {}, model, out: (s) => out.push(s), err: (s) => out.push(s), ...extra });
  return { code, text: out.join('\n') };
}
const agent = (args, m) => spec(args, m, { forcedBy: 'agent', serverAnswerMode: 'lead' });
const dir = () => join(root, 'specs', readdirSync(join(root, 'specs'))[0]);
const read = () => JSON.parse(readFileSync(join(dir(), 'state.json'), 'utf8'));
const mk = () => new FakeModel({ ...SCRIPT, 'arch-draft': () => ({ components: [{ id: 'web', label: 'site' }], edges: [] }) });

describe('lead mode (FR-731)', () => {
  // R: FR-731
  it('the spec model never answers its own questions in lead mode', async () => {
    const m = mk();
    const r = await agent(['start', IDEA], m);
    expect(r.code).toBe(0);
    expect(read().answerMode).toBe('lead');
    expect(m.calls.some((c) => c.task === 'judgment-answer' || c.task === 'evidence-answer')).toBe(false);
    expect(Object.keys(read().answers)).toEqual([]);
  });

  // R: FR-731
  it('the lead agent answers a person-owned question with a reason, recorded as the lead agent with its reason', async () => {
    const m = mk();
    await agent(['start', IDEA], m);
    const r = await agent(['answer', 'fullScope', 'A', '--reason', 'the idea names a staff refund flow end to end'], m);
    expect(r.code).toBe(0);
    const st = read();
    expect(st.answers.fullScope).toBeDefined();
    expect(st.meta.fullScope).toMatchObject({ by: 'agent', rationale: 'the idea names a staff refund flow end to end' });
  });

  // R: FR-731
  it('a lead-agent answer with no reason and no evidence is refused', async () => {
    const m = mk();
    await agent(['start', IDEA], m);
    const r = await agent(['answer', 'fullScope', 'A'], m);
    expect(r.code).not.toBe(0);
    expect(read().answers.fullScope).toBeUndefined();
  });

  // R: FR-731
  it('a person can still overrule the lead agent, and Done stays a person\'s button', async () => {
    const m = mk();
    await agent(['start', IDEA], m);
    await agent(['answer', 'fullScope', 'A', '--reason', 'r'], m);
    const p = await spec(['answer', 'fullScope', 'B'], m);
    expect(p.code).toBe(0);
    expect(read().meta.fullScope.by).toBe('human');
    const d = await agent(['done'], m);
    expect(d.code).toBe(1);
    expect(d.text).toMatch(/agent may not/);
  });
});
