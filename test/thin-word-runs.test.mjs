// FR-749: one note per thin word, fewer false hits, and the gate still blocks a silent cut.
import { describe, it, expect } from 'vitest';
import { startSpec, applyAnswer, allowThin, thinFindings, approvalBlockers } from '../src/discover/v2.mjs';

const idea = 'a notes tool for the team';
const withAnswers = (a, meta = {}) => {
  let s = startSpec({ idea });
  for (const [k, v] of Object.entries(a)) s = applyAnswer(s, k, v);
  return { ...s, meta: { ...s.meta, ...meta } };
};
const terms = (s) => thinFindings(s).map((f) => `${f.term}:${f.where.join('+')}`);

describe('FR-749 one note per word', () => {
  // R: FR-749
  it('a note with no --answer covers every current occurrence and records the ids', () => {
    let s = withAnswers({ goal: 'D: we add search later', behavior: 'D: export comes later', who: 'D: staff, reports later' });
    expect(terms(s)).toEqual(['later:goal+behavior+who']);
    s = allowThin(s, 'later', 'tracked as one slice', 'VAL-9');
    expect(thinFindings(s)).toEqual([]);
    expect(s.log.at(-1).qids).toEqual(['goal', 'behavior', 'who']);
  });
  // R: FR-749
  it('a note does not pre-approve a NEW later added afterwards', () => {
    let s = withAnswers({ goal: 'D: we add search later' });
    s = allowThin(s, 'later', 'tracked', 'VAL-9');
    s = applyAnswer(s, 'behavior', 'D: and we add export later');
    expect(terms(s)).toEqual(['later:behavior']);
    expect(approvalBlockers(s).some((b) => /thin word "later" in behavior/.test(b))).toBe(true);
  });
  // R: FR-749
  it('a real silent cut with no note still blocks approval', () => {
    const s = withAnswers({ behavior: 'D: users list notes, we will add sharing later' });
    expect(approvalBlockers(s).some((b) => /thin word "later" in behavior/.test(b))).toBe(true);
  });
});

describe('FR-749 fewer false hits', () => {
  // R: FR-749
  it('v1 is not thin in v1slice, fullScope, or answers that cover them', () => {
    const s = withAnswers(
      { v1slice: 'D: the v1 is notes only', fullScope: 'D: the full tool; v1 is first', goal: 'D: define the v1 slice as notes' },
      { v1slice: { coveredBy: ['goal'] } },
    );
    expect(terms(s)).toEqual([]);
    const t = withAnswers({ goal: 'D: ship v1', behavior: 'D: v1 flow' }, { goal: { coveredBy: ['v1slice'] } });
    expect(terms(t)).toEqual(['v1:behavior']);
    const u = withAnswers({ goal: 'D: ship v2' }, { goal: { coveredBy: ['fullScope'] } });
    expect(terms(u)).toEqual([]);
  });
  // R: FR-749
  it('todo as a queue noun is not thin, but todo: / TODO / left as todo is', () => {
    for (const ok of ['an agent opens a todo for the owner', 'the todo queue is shown', 'a todo for each owner agent', 'each todo list is sorted']) {
      expect(terms(withAnswers({ behavior: `D: ${ok}` })), ok).toEqual([]);
    }
    for (const bad of ['todo: finish export', 'sharing is left as todo', 'TODO sharing', 'a todo queue and todo: finish X']) {
      expect(terms(withAnswers({ behavior: `D: ${bad}` })), bad).toEqual(['todo:behavior']);
    }
  });
  // R: FR-749
  it('later stays thin everywhere', () => {
    expect(terms(withAnswers({ v1slice: 'D: search later' }))).toEqual([]); // v1slice is the slice itself: unchanged rule
    expect(terms(withAnswers({ goal: 'D: search later' }))).toEqual(['later:goal']);
  });
});
