import { describe, it, expect } from 'vitest';
import { startSpec, findQuestion, ensureOptions, applyAnswer } from '../src/discover/v2.mjs';
import { renderQuestion } from '../src/discover/answer-format.mjs';
import { FakeModel } from '../src/discover/model.mjs';

const idea = 'Add a refund button to the shop admin so staff can refund an order';
const good = { options: ['Full refund', 'Line items', 'Webhook only'], recommended: 'B', reason: 'common' };

describe('option text is plain (FR-694)', () => {
  // R: FR-694
  it('strips *, _ and backticks and a leading Recommended, so the label comes only from the real letter', async () => {
    const reply = { options: ['(Recommended) **Full** refund via `order_page`', 'Recommended: Line _items_', 'RECOMMENDED - Webhook only'], recommended: 'B', reason: 'common' };
    const { state } = await ensureOptions(startSpec({ idea }), new FakeModel({ options: () => reply }), {}, 'goal');
    const q = findQuestion(state, 'goal');
    expect(q.options.map((o) => o.text)).toEqual(['Full refund via orderpage', 'Line items', 'Webhook only']);
    const shown = renderQuestion(q);
    expect(shown.match(/Recommended/g).length).toBe(1);
  });

  // R: FR-694
  it('an option that is only the label becomes empty and the reply is refused', async () => {
    const reply = { options: ['(Recommended)', 'b', 'c'], recommended: 'A', reason: 'r' };
    const { state } = await ensureOptions(startSpec({ idea }), new FakeModel({ options: () => reply }), {}, 'goal');
    expect(state.optionsCache?.goal).toBeUndefined();
  });
});

describe('a failed options reply is not re-billed (FR-696)', () => {
  // R: FR-696
  it('marks the failure, makes no second call, and the next answer clears the mark', async () => {
    const model = new FakeModel({ options: () => ({ nonsense: true }) });
    let { state } = await ensureOptions(startSpec({ idea }), model, {}, 'goal');
    expect(state.optionsFailed).toEqual({ goal: true });
    ({ state } = await ensureOptions(state, model, {}, 'goal'));
    expect(model.calls.length).toBe(2); // the first ask and its one retry (FR-774); no third
    state = applyAnswer(state, 'goal', 'A');
    expect(state.optionsFailed ?? {}).toEqual({});
    const m2 = new FakeModel({ options: () => good });
    const r = await ensureOptions(state, m2, {}, 'who');
    expect(m2.calls.length).toBe(1);
    expect(r.state.optionsCache.who.recommended).toBe('B');
  });

  // R: FR-696
  it('a model error is marked too; a budget stop is not', async () => {
    const err = new FakeModel({ options: () => { throw new Error('HTTP 500'); } });
    const a = await ensureOptions(startSpec({ idea }), err, {}, 'goal');
    expect(a.state.optionsFailed).toEqual({ goal: true });
    const b = await ensureOptions(startSpec({ idea }), new FakeModel({ options: () => good }), { maxCalls: 0 }, 'goal');
    expect(b.state.optionsFailed).toBeUndefined();
  });
});
