// R: FR-2060
// Finding 6: the answer "None personal; chat goes to our model backend as today" scored "secret or regulated data (+2)",
// took the size floor to full and the required count from 66 to 78. A free-text answer that opens with a negation
// (none, no, nothing, not, n/a) never counts as sensitive; a chosen option's key is read before any words.
import { describe, it, expect } from 'vitest';
import { startSpec, applyAnswer, estimateFloor, v2Questions } from '../src/discover/v2.mjs';

const IDEA = 'Move the Laureline chat assistant to the new site';
const fresh = () => startSpec({ idea: IDEA, answerMode: 'human' });
const reqCount = (s) => v2Questions(s).filter((q) => q.required).length;
const data = (s) => estimateFloor(s).reasons.filter((r) => /data/.test(r));

describe('a negated answer is never sensitive', () => {
  it('the exact answer from the Laureline run gives no +2 and leaves the required count and tier alone', () => {
    const s0 = fresh();
    const s1 = applyAnswer(s0, 'f-data', 'None personal; chat goes to our model backend as today');
    expect(data(s1)).toEqual([]);
    expect(estimateFloor(s1).tier).toBe(estimateFloor(s0).tier);
    expect(reqCount(s1)).toBe(reqCount(s0));
  });
  it.each(['None', 'none at all', 'No personal data', 'Nothing sensitive here', 'Not personal, just chat text', 'n/a'])('%s', (t) => {
    expect(data(applyAnswer(fresh(), 'f-data', t))).toEqual([]);
  });
  it('the same holds for money and customer-visible free text', () => {
    const s = applyAnswer(applyAnswer(fresh(), 'f-money', 'None, it moves no money'), 'f-eyes', 'Nobody outside the team sees it');
    expect(estimateFloor(s).reasons.join(' ')).not.toMatch(/money|visible/);
  });
  it('real sensitive free text still gives +2', () => {
    expect(data(applyAnswer(fresh(), 'f-data', 'Card numbers and health records'))).toEqual(['secret or regulated data (+2)']);
  });
  it('the chosen option key wins over the words', () => {
    expect(data(applyAnswer(fresh(), 'f-data', 'A'))).toEqual([]);
    expect(data(applyAnswer(fresh(), 'f-data', 'C'))).toEqual(['secret or regulated data (+2)']);
  });
});
