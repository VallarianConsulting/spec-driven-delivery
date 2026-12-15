import { describe, it, expect } from 'vitest';
import {
  createInterview,
  askNext,
  answer,
  packQuestions,
  questionSet,
  answeredFromContext,
  triageSize,
  checkApproval,
  countNeedsClarification,
  renderBugfixSpec,
} from '../src/discover/engine.mjs';

// R: FR-105 — a question pack (layer 2) changes the question set.
const SHOPIFY_PACK = [
  '# Shopify app question pack',
  '',
  '## Questions',
  '',
  '- **shopify-billing**: Does the app use Shopify Billing?',
  '  - why: billing shapes the data model',
  '- **shopify-extensions**: Does it embed UI extensions?',
  '  - why: it determines where auth lives',
].join('\n');

describe('discovery agent — the three layers of questions', () => {
  // R: FR-105
  it('a pack changes the question set', () => {
    const base = questionSet(null);
    const withPack = questionSet(packQuestions(SHOPIFY_PACK));
    expect(withPack.length).toBe(base.length + 2);
    expect(withPack.some((q) => q.id === 'shopify-billing')).toBe(true);
    expect(withPack.some((q) => q.id === 'shopify-extensions')).toBe(true);
  });

  // R: FR-106
  it('a context file causes a known question to be skipped', () => {
    const context = '# Project context\n\nThe system processes invoices nightly.\n\nanswered: behavior, who\n';
    expect(answeredFromContext(context)).toEqual(['behavior', 'who']);
    const state = createInterview({ type: 'build', contextText: context });
    const q1 = askNext(state);
    expect(q1.id).toBe('goal'); // behavior and who are skipped by the context
  });

  // R: FR-102
  it('a contradiction is flagged', () => {
    let state = createInterview({ type: 'build' });
    state = answer(state, 'fullScope', 'The report lists every reason, with no truncation.');
    state = answer(state, 'constraints', 'Truncate each document to the first three reasons.');
    expect(state.contradictions.some((c) => c.concept === 'truncat')).toBe(true);
  });

  // R: FR-107
  it('[NEEDS CLARIFICATION] markers block approval even when approved', () => {
    let state = createInterview({ type: 'build' });
    state = answer(state, 'behavior', 'When the trigger fires, the system does X [NEEDS CLARIFICATION: which trigger?].');
    state.approved = true;
    expect(countNeedsClarification(state)).toBe(1);
    const gate = checkApproval(state);
    expect(gate.approved).toBe(false);
    expect(gate.reason).toMatch(/BLOCKED|NEEDS CLARIFICATION/i);
  });

  // R: FR-108
  it('the size gate routes a tiny request to the bugfix path', () => {
    expect(triageSize('The report email shows 0 documents.')).toEqual({ size: 'tiny', path: 'bugfix' });
    const large = Array.from({ length: 100 }, (_, i) => `word${i}`).join(' ');
    expect(triageSize(large).size).toBe('large');
  });

  // R: FR-109
  it('the bugfix spec uses the current / expected / must-not-change shape', () => {
    const state = createInterview({ type: 'debug', requestText: 'The report email shows 0 documents.' });
    const filled = answer(answer(answer(state, 'currentBehaviour', 'The email shows 0.'), 'expectedBehaviour', 'The email shows the count.'), 'mustNotChange', 'Extraction is unchanged.');
    const spec = renderBugfixSpec(filled);
    expect(spec).toContain('## Current behaviour');
    expect(spec).toContain('## Expected behaviour');
    expect(spec).toContain('## Behaviour that must not change');
  });
});