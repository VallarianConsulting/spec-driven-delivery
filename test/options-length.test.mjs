import { describe, it, expect } from 'vitest';
import { startSpec, findQuestion, ensureOptions, validateOptionsReply } from '../src/discover/v2.mjs';
import { SYSTEM_PROMPTS, FakeModel } from '../src/discover/model.mjs';

const idea = 'Add a refund button to the shop admin so staff can refund an order';
const words = (n) => Array.from({ length: n }, (_, i) => `word${i}`).join(' ');

describe('long options are trimmed, not rejected (FR-697)', () => {
  // R: FR-697
  it('accepts the captured shape: plain strings, one about 265 characters, recommended B, a reason', async () => {
    const long = `${'abcde '.repeat(60).slice(0, 264)}z`;
    expect(long.length).toBe(265);
    const reply = { options: ['Short A', long, 'Short C'], recommended: 'B', reason: 'It fits the idea best' };
    const { state, events } = await ensureOptions(startSpec({ idea }), new FakeModel({ options: () => reply }), {}, 'goal');
    const q = findQuestion(state, 'goal');
    expect(q.options[1].text).toBe(long);
    expect(q.recommended).toBe('B');
    expect(state.optionsFailed).toBeUndefined();
    expect(events.map((e) => e.type)).toEqual(['options-generated']);
  });

  // R: FR-697
  it('trims text over 400 at a word boundary with an ellipsis, in an option and in the reason', () => {
    const v = validateOptionsReply({ options: [words(120), 'b', 'c'], recommended: 'A', reason: words(120) });
    for (const t of [v.options[0].text, v.reason]) {
      expect(t.length).toBeLessThanOrEqual(400);
      expect(t.endsWith('…')).toBe(true);
      const last = t.slice(0, -1).split(' ').pop();
      expect(last).toMatch(/^word\d+$/);
      expect(words(120).startsWith(t.slice(0, -1))).toBe(true);
    }
  });

  // R: FR-697
  it('still refuses a wrong count, an empty text and a bad letter', () => {
    const ok = { options: ['a', 'b', 'c'], recommended: 'A', reason: 'r' };
    expect(validateOptionsReply(ok)).not.toBeNull();
    expect(validateOptionsReply({ ...ok, options: ['a', 'b'] })).toBeNull();
    expect(validateOptionsReply({ ...ok, options: ['a', 'b', 'c', 'd'] })).toBeNull();
    expect(validateOptionsReply({ ...ok, options: ['a', '  ', 'c'] })).toBeNull();
    expect(validateOptionsReply({ ...ok, recommended: 'D' })).toBeNull();
    expect(validateOptionsReply({ ...ok, reason: '' })).toBeNull();
  });

  // R: FR-697
  it('the prompt asks for under 300 characters', () => {
    expect(SYSTEM_PROMPTS.options).toMatch(/under 300 characters/);
  });
});
