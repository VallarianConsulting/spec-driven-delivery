import { describe, it, expect } from 'vitest';
import { mkdtempSync, readdirSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { startSpec, autoAnswer, applyAnswer, renderV2, findQuestion, OwnershipError } from '../src/discover/v2.mjs';
import { FakeModel, SYSTEM_PROMPTS } from '../src/discover/model.mjs';
import { main } from '../src/discover/spec-cli.mjs';

const idea = 'Add a refund button to the shop admin so staff can refund an order';
const opts = { options: ['Full refunds from the order page', 'Line-item refunds with a reason code', 'Webhook-only refunds'], recommended: 'B', reason: 'common' };

describe('judgment-answer in agent mode (FR-698)', () => {
  // R: FR-698
  it('has its own system prompt with the three rules', () => {
    const p = SYSTEM_PROMPTS['judgment-answer'];
    expect(p).toBeTruthy();
    expect(p).not.toBe(SYSTEM_PROMPTS['evidence-answer']);
    expect(p).toMatch(/one letter|A, B or C/i);
    expect(p).toMatch(/rationale/i);
    expect(p).toMatch(/never invent/i);
    expect(p).toMatch(/assum/i);
  });

  // R: FR-698
  it('answers fullScope through judgment-answer, by agent, with a rationale and no evidence call for it', async () => {
    const model = new FakeModel({ options: () => opts, 'judgment-answer': (i) => (i.question.id === 'fullScope' ? { choice: 'B', rationale: 'Staff refund single lines most.' } : { answerable: false }), 'evidence-answer': {} });
    const { state, events } = await autoAnswer(startSpec({ idea, answerMode: 'agent' }), model, {});
    expect(state.answers.fullScope).toBe(opts.options[1]);
    expect(state.meta.fullScope).toMatchObject({ by: 'agent', rationale: 'Staff refund single lines most.', evidence: [] });
    expect(events.find((e) => e.qid === 'fullScope')).toMatchObject({ type: 'agent-answered', judgment: true });
    const jc = model.calls.find((c) => c.task === 'judgment-answer');
    expect(jc.input.question.options.map((o) => o.text)).toEqual(opts.options);
    expect(model.calls.some((c) => c.task === 'evidence-answer' && c.input.question.id === 'fullScope')).toBe(false);
    expect(state.log.find((l) => l.ev === 'answer' && l.qid === 'fullScope')).toMatchObject({ by: 'agent' });
    expect(renderV2(state)).toMatch(/answered by agent \(judgment\), because: Staff refund single lines most\./);
  });

  // R: FR-698
  it('takes a custom answer, and flags assumed facts in the recorded rationale', async () => {
    const model = new FakeModel({ options: () => opts, 'judgment-answer': (i) => (i.question.id === 'goal' ? { text: 'Cut refund handling time for support staff', rationale: 'Implied by the idea.', assumptions: ['support staff are the only users'] } : { choice: 'A', rationale: 'x' }) });
    const { state } = await autoAnswer(startSpec({ idea, answerMode: 'agent' }), model, {});
    expect(state.answers.goal).toBe('Cut refund handling time for support staff');
    expect(state.meta.goal.rationale).toMatch(/Implied by the idea\./);
    expect(state.meta.goal.rationale).toMatch(/ASSUMED[^]*support staff are the only users/);
  });

  // R: FR-698
  it('refuses a judgment with no rationale or no answer, and the question goes to a human', async () => {
    for (const reply of [{ choice: 'A' }, { choice: 'A', rationale: '  ' }, { rationale: 'x' }, null]) {
      const model = new FakeModel({ options: () => opts, 'judgment-answer': () => reply });
      const { state, events } = await autoAnswer(startSpec({ idea, answerMode: 'agent' }), model, {});
      expect(state.answers.fullScope, JSON.stringify(reply)).toBeUndefined();
      expect(events[0]).toMatchObject({ qid: 'fullScope', type: 'agent-declined' });
    }
  });

  // R: FR-698
  it('applyAnswer takes a rationale instead of evidence only in agent mode', () => {
    const a = startSpec({ idea, answerMode: 'agent' });
    expect(applyAnswer(a, 'goal', 'A', { by: 'agent', rationale: 'because' }).meta.goal.rationale).toBe('because');
    expect(() => applyAnswer(a, 'goal', 'A', { by: 'agent' })).toThrow(/evidence/i);
    const e = startSpec({ idea, answerMode: 'evidence' });
    expect(() => applyAnswer(e, 'goal', 'A', { by: 'agent', rationale: 'because' })).toThrow(OwnershipError);
    expect(() => applyAnswer(e, 'f-env', 'A', { by: 'agent', rationale: 'because' })).toThrow(/evidence/i);
  });

  // R: FR-698
  it('the dashboard answer log shows the rationale as the reason', async () => {
    const { buildView } = await import('../src/dashboard/view.mjs');
    const model = new FakeModel({ options: () => opts, 'judgment-answer': (i) => (i.question.id === 'goal' ? { choice: 'A', rationale: 'why A' } : { choice: 'A', rationale: 'x' }) });
    const { state } = await autoAnswer(startSpec({ idea, answerMode: 'agent' }), model, {});
    const root = mkdtempSync(join(tmpdir(), 'jv-'));
    const v = buildView({ root, dir: root, state, config: {}, human: null, arch: {}, rows: [] });
    expect(v.answerLog.find((r) => r.qid === 'goal')).toMatchObject({ by: 'agent', because: 'why A' });
  });

  // R: FR-698
  it('the CLI prints the rationale when the agent answers on its own judgment', async () => {
    const root = mkdtempSync(join(tmpdir(), 'jc-'));
    const out = [];
    const model = new FakeModel({ options: () => opts, 'judgment-answer': (i) => (i.question.id === 'fullScope' ? { choice: 'A', rationale: 'whole thing' } : { answerable: false }) });
    await main(['--root', root, 'start', idea, '--mode', 'agent', '--stakes', 'customer'], { cwd: root, env: {}, model, out: (x) => out.push(x), err: (x) => out.push(x) });
    expect(out.join('\n')).toMatch(/\[agent\] fullScope answered by agent \(judgment\), because: whole thing/);
  });
});

describe('evidence mode is unchanged (FR-699)', () => {
  // R: FR-699
  it('never calls judgment-answer: a human-owned question waits for a human, an unprovable evidence question stays declined', async () => {
    const model = new FakeModel({ options: () => opts, 'judgment-answer': () => ({ choice: 'A', rationale: 'x' }), 'evidence-answer': {} });
    const { state, events } = await autoAnswer(startSpec({ idea, answerMode: 'evidence' }), model, {});
    expect(model.calls.some((c) => c.task === 'judgment-answer')).toBe(false);
    expect(state.answers.fullScope).toBeUndefined();
    expect(state.answers['f-env']).toBeUndefined();
    expect(events.some((e) => e.qid === 'f-env' && e.type === 'agent-declined')).toBe(false); // f-env is behind human questions in order
  });
});
