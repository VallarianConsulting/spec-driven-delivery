import { describe, it, expect } from 'vitest';
import { mkdtempSync, readFileSync, readdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { main } from '../src/discover/spec-cli.mjs';
import { startSpec, findQuestion, ensureOptions, applyAnswer, FORCED_IDS } from '../src/discover/v2.mjs';
import { renderQuestion, validateQuestionShape } from '../src/discover/answer-format.mjs';
import { FakeModel, SYSTEM_PROMPTS } from '../src/discover/model.mjs';

const idea = 'Add a refund button to the shop admin so staff can refund an order';
const good = { options: ['Refund the full order from the order page', 'Refund single line items with a reason code', 'Refund through the payment provider webhook only'], recommended: 'B', reason: 'staff refund partial orders most often' };
const CORE = ['fullScope', 'v1slice', 'goal', 'behavior', 'who', 'trigger', 'definitionOfWorking', 'constraints', 'outOfScope', 'surfaces'];

describe('model-generated options', () => {
  // R: FR-682
  it('has its own system prompt for the options task', () => {
    expect(SYSTEM_PROMPTS.options).toMatch(/three|3/i);
    expect(SYSTEM_PROMPTS.options).not.toBe(SYSTEM_PROMPTS['evidence-answer']);
  });

  // R: FR-682
  it('shows three idea-specific options with one Recommended for every core question', async () => {
    for (const id of CORE) {
      const model = new FakeModel({ options: () => good });
      const s0 = startSpec({ idea });
      const { state } = await ensureOptions(s0, model, {}, id);
      const q = findQuestion(state, id);
      expect(q.options.map((o) => o.text), id).toEqual(good.options);
      expect(q.recommended).toBe('B');
      expect(q.reason).toBe(good.reason);
      expect(validateQuestionShape(q)).toEqual([]);
      expect(model.calls[0].task).toBe('options');
      expect(JSON.stringify(model.calls[0].input)).toContain('refund');
      expect(model.calls[0].input.question.id).toBe(id);
      expect(renderQuestion(q)).not.toMatch(/generic options/);
    }
  });

  // R: FR-683
  it('caches the accepted options in state, so a second ensure makes no call and a reload still shows them', async () => {
    const model = new FakeModel({ options: () => good });
    let { state } = await ensureOptions(startSpec({ idea }), model, {}, 'goal');
    ({ state } = await ensureOptions(state, model, {}, 'goal'));
    expect(model.calls.length).toBe(1);
    const reloaded = JSON.parse(JSON.stringify(state));
    expect(findQuestion(reloaded, 'goal').options[1].text).toBe(good.options[1]);
    // the answer still parses against the generated text
    expect(applyAnswer(reloaded, 'goal', 'B').answers.goal).toBe(good.options[1]);
  });

  // R: FR-683
  it('refuses a malformed reply and falls back to the generic options, caching nothing', async () => {
    const long = 'y'.repeat(241);
    const bad = [
      { ...good, options: good.options.slice(0, 2) },
      { ...good, options: [...good.options, 'a fourth'] },
      { ...good, recommended: undefined },
      { ...good, recommended: 'D' },
      { ...good, options: ['one', '   ', 'three'] },
      { ...good, reason: '' },
      { options: good.options.map((text, i) => ({ text, recommended: true })), reason: 'r' },
      'not an object', null,
    ];
    for (const reply of bad) {
      const model = new FakeModel({ options: () => reply });
      const { state, events } = await ensureOptions(startSpec({ idea }), model, {}, 'goal');
      const q = findQuestion(state, 'goal');
      expect(q.options[0].text, JSON.stringify(reply)).toMatch(/Keep it as the idea describes/);
      expect(state.optionsCache?.goal).toBeUndefined();
      expect(events.length).toBe(1);
    }
  });

  // R: FR-683
  it('accepts the {text, recommended} object form with exactly one recommended', async () => {
    const reply = { options: good.options.map((text, i) => ({ text, recommended: i === 2 })), reason: 'why' };
    const { state } = await ensureOptions(startSpec({ idea }), new FakeModel({ options: () => reply }), {}, 'who');
    expect(findQuestion(state, 'who').recommended).toBe('C');
  });

  // R: FR-683
  it('sanitizes the texts as plain text: control characters, newlines, angle brackets', async () => {
    const reply = { options: ['<img src=x onerror=alert(1)>Refund\u0000 all\nnow', 'B‮ two', 'three   spaced'], recommended: 'A', reason: 'ok\r\nreason' };
    const { state } = await ensureOptions(startSpec({ idea }), new FakeModel({ options: () => reply }), {}, 'goal');
    const q = findQuestion(state, 'goal');
    for (const o of q.options) expect(o.text).not.toMatch(/[<>\u0000-\u001f‮]/);
    expect(q.options[0].text).toBe('img src=x onerror=alert(1)Refund all now');
    expect(q.options[2].text).toBe('three spaced');
    expect(q.reason).toBe('ok reason');
  });

  // R: FR-683
  it('counts the call against max_model_calls and stops at the cap, falling back to generic', async () => {
    const model = new FakeModel({ options: () => good });
    const { state, events } = await ensureOptions(startSpec({ idea }), model, { maxCalls: 0 }, 'goal');
    expect(model.calls.length).toBe(0);
    expect(findQuestion(state, 'goal').options[0].text).toMatch(/Keep it as the idea describes/);
    expect(events[0].type).toBe('budget');
    const r = await ensureOptions(startSpec({ idea }), new FakeModel({ options: () => good }, { usage: { input_tokens: 10, output_tokens: 10 } }), {}, 'goal');
    expect(r.state.usage.calls).toBe(1);
  });

  // R: FR-683
  it('a model error falls back to generic and does not throw', async () => {
    const model = new FakeModel({ options: () => { throw new Error('HTTP 500'); } });
    const { state, events } = await ensureOptions(startSpec({ idea }), model, {}, 'goal');
    expect(findQuestion(state, 'goal').options[0].text).toMatch(/Keep it as the idea describes/);
    expect(events[0].message).toMatch(/500/);
  });

  // R: FR-684
  it('with no model the question keeps the generic options and says so in its rendering', async () => {
    const s = startSpec({ idea });
    const { state, events } = await ensureOptions(s, null, {}, 'goal');
    expect(state).toBe(s);
    expect(events).toEqual([]);
    const q = findQuestion(state, 'goal');
    expect(q.options[0].text).toMatch(/Keep it as the idea describes/);
    expect(renderQuestion(q, { noModel: true })).toContain('(generic options: no model configured)');
    expect(renderQuestion(q, { noModel: false })).not.toContain('no model configured');
  });

  // R: FR-684
  it('forced questions keep their fixed options and never carry the label, and are never sent to the model', async () => {
    const model = new FakeModel({ options: () => good });
    let s = startSpec({ idea });
    for (const id of FORCED_IDS) {
      const r = await ensureOptions(s, model, {}, id);
      s = r.state;
      expect(renderQuestion(findQuestion(s, id), { noModel: true }), id).not.toContain('generic options');
    }
    expect(model.calls.length).toBe(0);
    expect(findQuestion(s, 'f-env').options[0].text).not.toBe(good.options[0]);
  });

  async function cli(root, args, model) {
    const out = [];
    const code = await main(['--root', root, ...args], { cwd: root, env: {}, model, out: (x) => out.push(x), err: (x) => out.push(x) });
    return { code, text: out.join('\n') };
  }

  // R: FR-682
  it('spec start shows the first core question with the model options and saves them in state.json', async () => {
    const root = mkdtempSync(join(tmpdir(), 'opt-'));
    const model = new FakeModel({ options: () => good });
    const r = await cli(root, ['start', idea, '--stakes', 'customer'], model);
    expect(r.text).toContain('Refund single line items with a reason code');
    expect(r.text).not.toContain('generic options');
    expect(r.text).toMatch(/B\) Refund single line items[\s\S]*Recommended because staff refund partial orders/);
    const dir = join(root, 'specs', readdirSync(join(root, 'specs'))[0]);
    expect(JSON.parse(readFileSync(join(dir, 'state.json'), 'utf8')).optionsCache.fullScope.options[0].text).toBe(good.options[0]);
    await cli(root, ['next'], model);
    // options are asked once and cached; start also draws the graph (FR-713), a separate task
    expect(model.calls.filter((c) => c.task === 'options').length).toBe(1);
  });

  // R: FR-684
  it('spec start with no model labels the generic options', async () => {
    const root = mkdtempSync(join(tmpdir(), 'opt-'));
    const r = await cli(root, ['start', idea, '--stakes', 'customer'], null);
    expect(r.text).toContain('(generic options: no model configured)');
    expect(r.text).toMatch(/Keep it as the idea describes/);
  });
});
