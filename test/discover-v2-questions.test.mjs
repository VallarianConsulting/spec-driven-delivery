import { describe, it, expect } from 'vitest';
import { renderQuestion, parseAnswer, validateQuestionShape } from '../src/discover/answer-format.mjs';
import { startSpec, v2Questions, FORCED_IDS, nextItem, applyAnswer, approvalBlockers } from '../src/discover/v2.mjs';

const idea = 'Add a refund button to the shop admin so staff can refund an order';

describe('question format (FR-601)', () => {
  // R: FR-601
  it('every question has exactly three options, one Recommended with a reason, plus Custom', () => {
    const state = startSpec({ idea });
    const qs = v2Questions(state);
    expect(qs.length).toBeGreaterThan(9);
    for (const q of qs) {
      expect(validateQuestionShape(q), q.id).toEqual([]);
      expect(q.options).toHaveLength(3);
      expect(q.options.filter((o) => o.key === q.recommended)).toHaveLength(1);
      expect(q.reason.length).toBeGreaterThan(5);
    }
  });

  // R: FR-601
  it('renders A/B/C, marks exactly one Recommended with its reason, and offers D Custom', () => {
    const q = v2Questions(startSpec({ idea })).find((x) => x.id === 'f-money');
    const out = renderQuestion(q);
    expect(out).toMatch(/^\s*A[).:] /m);
    expect(out).toMatch(/^\s*B[).:] /m);
    expect(out).toMatch(/^\s*C[).:] /m);
    expect(out.match(/Recommended/g)).toHaveLength(1);
    expect(out).toMatch(/Recommended[^\n]*because/i);
    expect(out).toMatch(/^\s*D[).:] Custom/m);
  });

  // R: FR-601
  it('rejects a malformed question (two recommended, or two options)', () => {
    const bad = { id: 'x', prompt: 'p', options: [{ key: 'A', text: 'a' }, { key: 'B', text: 'b' }], recommended: 'A', reason: '' };
    expect(validateQuestionShape(bad).length).toBeGreaterThan(0);
  });

  const q = { id: 'x', prompt: 'p', recommended: 'B', reason: 'because',
    options: [{ key: 'A', text: 'alpha' }, { key: 'B', text: 'beta' }, { key: 'C', text: 'gamma' }] };

  // R: FR-601
  it('parses an option letter, "recommended", combinations and free text into the same structure', () => {
    expect(parseAnswer(q, 'A')).toMatchObject({ kind: 'option', keys: ['A'], text: 'alpha' });
    expect(parseAnswer(q, 'recommended')).toMatchObject({ kind: 'option', keys: ['B'], text: 'beta' });
    expect(parseAnswer(q, 'A+C')).toMatchObject({ kind: 'combo', keys: ['A', 'C'] });
    expect(parseAnswer(q, 'A and C').text).toMatch(/alpha.*gamma/);
    expect(parseAnswer(q, 'D: all of the above')).toMatchObject({ kind: 'combo', keys: ['A', 'B', 'C'] });
    expect(parseAnswer(q, 'all of the above')).toMatchObject({ kind: 'combo', keys: ['A', 'B', 'C'] });
    expect(parseAnswer(q, 'D: something else entirely')).toMatchObject({ kind: 'custom', keys: [], text: 'something else entirely' });
    expect(parseAnswer(q, 'A command that proves it works')).toMatchObject({ kind: 'custom' });
    for (const r of ['A', 'A+C', 'free text here']) {
      expect(Object.keys(parseAnswer(q, r)).sort()).toEqual(['keys', 'kind', 'raw', 'text']);
    }
    expect(() => parseAnswer(q, '   ')).toThrow(/empty/i);
  });
});

describe('forced questions (FR-602)', () => {
  // R: FR-602
  it('carries the nine forced questions', () => {
    expect(FORCED_IDS).toHaveLength(9);
    const ids = v2Questions(startSpec({ idea })).map((x) => x.id);
    for (const id of FORCED_IDS) expect(ids).toContain(id);
  });

  // R: FR-602
  it('a pack adds questions on top and they are required too', () => {
    const pack = '- **web-auth**: How do users authenticate?\n  - why: shapes middleware\n';
    const state = startSpec({ idea, packText: pack });
    const ids = v2Questions(state).map((x) => x.id);
    expect(ids).toContain('web-auth');
    expect(FORCED_IDS.every((id) => ids.includes(id))).toBe(true);
    expect(approvalBlockers(state).join('\n')).toMatch(/web-auth/);
  });

  // R: FR-602
  it('approval is refused while a forced question is unanswered', () => {
    let state = startSpec({ idea });
    state = applyAnswer(state, 'f-money', 'A');
    const b = approvalBlockers(state).join('\n');
    for (const id of FORCED_IDS.filter((i) => i !== 'f-money')) expect(b).toContain(id);
    expect(b).not.toMatch(/unanswered[^\n]*f-money/);
  });

  // R: FR-602
  it('final form comes before every other question', () => {
    const state = startSpec({ idea });
    expect(nextItem(state)).toMatchObject({ kind: 'question' });
    expect(nextItem(state).q.id).toBe('fullScope');
  });
});
