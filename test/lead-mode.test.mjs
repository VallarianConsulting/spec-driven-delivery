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

describe('lead mode fills the written spec (FR-733)', () => {
  // R: FR-733
  it('a lead-agent answer to an AI question fills the checklist sections it covers', async () => {
    const m = new FakeModel({ ...SCRIPT, 'arch-draft': () => ({ components: [{ id: 'web', label: 'site' }], edges: [] }),
      'next-question': () => ({ question: 'What ships in v1?', why: 'v1 unsettled', piece: 'web', covers: ['v1slice'], options: [{ text: 'All of the loop ships in v1, the rest later' }, { text: 'Only the recorder ships first' }, { text: 'Nothing ships until the final form' }], recommended: 'A', reason: 'the loop is the value' }) });
    await agent(['start', IDEA], m);
    const ai = Object.keys(read().aiMeta || {})[0];
    expect(read().aiMeta[ai].covers).toContain('v1slice');
    const r = await agent(['answer', ai, 'A', '--reason', 'the whole loop is the value'], m);
    expect(r.code).toBe(0);
    const st = read();
    expect(st.answers.v1slice).toMatch(/All of the loop/);
    expect(st.meta.v1slice).toMatchObject({ by: 'agent', coveredBy: ai });
    expect(readFileSync(join(dir(), 'spec.md'), 'utf8')).not.toMatch(/## v1 slice\n_\(not named yet\)_/);
  });

  // R: FR-733
  it('a later AI answer covering the same section adds to it, and a person\'s own answer is never overwritten', async () => {
    const m = new FakeModel({ ...SCRIPT, 'arch-draft': () => ({ components: [{ id: 'web', label: 'site' }], edges: [] }),
      'next-question': (() => { let n = 0; return () => ({ question: n++ ? 'Which parts of the product arrive in the very first release?' : 'What ships?', why: 'w', piece: 'web', covers: ['v1slice', 'goal'], options: [{ text: 'The recorder and the cut ship first' }, { text: 'Only the recorder' }, { text: 'Nothing yet' }], recommended: 'A', reason: 'r' }); })() });
    await agent(['start', IDEA], m);
    await spec(['answer', 'goal', 'Make demos without anyone pressing go'], m);
    await agent(['answer', 'ai-q1', 'A', '--reason', 'first'], m);
    await agent(['next'], m); // T-2070: answers only record; `next` runs the model work they owe
    const second = Object.keys(read().aiMeta).find((k) => k !== 'ai-q1');
    expect(second).toBeDefined();
    await agent(['answer', second, 'Per-language versions come after the loop', '--reason', 'second'], m);
    const st = read();
    expect(st.answers.v1slice).toMatch(/recorder and the cut/);
    expect(st.answers.v1slice).toMatch(/Per-language/);
    expect(st.answers.goal).toBe('Make demos without anyone pressing go');
    expect(st.meta.goal.by).toBe('human');
    expect(st.log.filter((e) => e.ev === 'reopen')).toEqual([]);
  });

  // R: FR-733
  it('adding to an AI-filled section reopens nothing that depends on it', async () => {
    const m = new FakeModel({ ...SCRIPT, 'arch-draft': () => ({ components: [{ id: 'web', label: 'site' }], edges: [] }),
      'next-question': (() => { let n = 0; return () => ({ question: n++ ? 'Beyond version one, where does this product end up?' : 'What is the final form?', why: 'w', piece: 'web', covers: ['fullScope'], options: [{ text: 'A recipe catalogue that re-runs demos on every merge' }, { text: 'One video per product, forever' }, { text: 'Nothing beyond v1' }], recommended: 'A', reason: 'r' }); })() });
    await agent(['start', IDEA], m);
    await agent(['answer', 'ai-q1', 'A', '--reason', 'first'], m);
    await agent(['next'], m); // T-2070: answers only record; `next` runs the model work they owe
    expect(read().answers.fullScope).toMatch(/recipe catalogue/);
    const v1 = await spec(['answer', 'v1slice', 'The single recorded loop ships first, catalogue later'], m);
    expect(v1.code).toBe(0);
    const second = Object.keys(read().aiMeta).find((k) => k !== 'ai-q1');
    await agent(['answer', second, 'Per-language versions belong in the final form too', '--reason', 'second'], m);
    const st = read();
    expect(st.answers.fullScope).toMatch(/Per-language/);
    expect(st.answers.v1slice).toBe('The single recorded loop ships first, catalogue later');
    expect(st.log.filter((e) => e.ev === 'reopen')).toEqual([]);
  });

  // R: FR-733
  it('applyCoverage: an append still runs the gates and clears approval', async () => {
    const { applyCoverage } = await import('../src/discover/ai-question.mjs');
    const m = mk();
    await agent(['start', IDEA], m);
    const base = read();
    const st = {
      ...base, approved: true,
      answers: { ...base.answers, fullScope: 'A recipe catalogue that re-runs demos on every merge', 'ai-q9': 'Per-language versions too' },
      meta: { ...base.meta, fullScope: { by: 'agent', coveredBy: 'ai-q1' }, 'ai-q9': { by: 'agent', rationale: 'r' } },
      aiMeta: { ...(base.aiMeta || {}), 'ai-q9': { covers: ['fullScope'] } },
      followUpMeta: { ...base.followUpMeta, 'ai-q9': 'ai' },
      pendingFollowUps: [...base.pendingFollowUps, { id: 'ai-q9', prompt: 'x' }],
    };
    const lead = applyCoverage(st, 'ai-q9', { by: 'agent' });
    expect(lead.answers.fullScope).toMatch(/Per-language/);
    expect(lead.approved).toBe(false);
    const human = applyCoverage({ ...st, answerMode: 'human' }, 'ai-q9', { by: 'agent' });
    expect(human.answers.fullScope).toBe(st.answers.fullScope);
  });
});

describe('lead mode Done ratifies the lead agent answers (FR-743)', () => {
  // R: FR-743
  it('agent answers to person-owned questions do not block a person approving in lead mode, and approval records the ratification', async () => {
    const { approvalBlockers, approve } = await import('../src/discover/v2.mjs');
    const m = mk();
    await agent(['start', IDEA], m);
    await agent(['answer', 'fullScope', 'A', '--reason', 'r'], m);
    const st = read();
    expect(approvalBlockers(st).some((b) => /fullScope is a human-owned question answered by an agent/.test(b))).toBe(false);
    expect(approvalBlockers({ ...st, answerMode: 'human' }).some((b) => /fullScope is a human-owned question answered by an agent/.test(b))).toBe(true);
    const r = approve({ ...st, ...{} }, 'Eric');
    if (r.approved) { expect(r.state.ratifiedBy).toBe('Eric'); expect(r.state.ratified).toContain('fullScope'); }
    else expect(r.blockers.some((b) => /human-owned question answered by an agent/.test(b))).toBe(false);
    expect(approve(st, 'agent').approved).toBe(false);
  });
});

describe('lead mode: the lead decides, a person still presses Done (FR-744)', () => {
  // R: FR-744
  it('allows the lead agent to decide and allow-thin in lead mode, but never to press done or undo', async () => {
    const { agentRefusal } = await import('../src/discover/identity.mjs');
    const lead = { answerMode: 'lead' };
    for (const v of ['ambition decide', 'compare decide', 'allow-thin', 'stack resolve']) expect(agentRefusal(lead, v, 'agent')).toBeNull();
    expect(agentRefusal(lead, 'press done', 'agent')).toMatch(/a human decides/);
    expect(agentRefusal(lead, 'undo', 'agent')).toMatch(/a human decides/);
    expect(agentRefusal({ answerMode: 'human' }, 'ambition decide', 'agent')).toMatch(/a human decides/);
    expect(agentRefusal(lead, 'ambition decide', 'human')).toBeNull();
  });
});
