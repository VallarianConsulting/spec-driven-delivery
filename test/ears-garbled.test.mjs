import { describe, it, expect } from 'vitest';
import { deriveRequirements } from '../src/discover/engine.mjs';
import { requirementSentence, predicateOrClause, garbleOf } from '../src/discover/plain.mjs';

// VAL-1463: some written requirement lines (EARS format) come out garbled.
//
// Reproduced on the demo-builder spec's own answers. The composer splices the
// answer in after "the system", which only works when the answer is a VERB
// PHRASE. Two real answers break it:
//
//   "no per-service adapters"     -> "the system no per-service adapters"
//   "a failed job is retried once"-> "the system a failed job is retried once"
//
// The first has no verb at all and the second is a complete sentence with its
// own subject. Both read as garbled to anyone who reads them, and both are
// emitted as though they were fine — which is worse than an obvious failure,
// because a garbled requirement still gets approved and built from.
const req = (answers, extra = {}) => deriveRequirements({ answers, ...extra });

describe('garbled EARS lines (VAL-1463)', () => {
  // R: the reported repro
  it('a noun-phrase answer does not become "the system <noun phrase>"', () => {
    const [fr] = req({ behavior: 'no per-service adapters', goal: 'the person gets what they came for' });
    expect(fr.ears).not.toMatch(/the system no /);
    // And it must not be a sentence with a missing verb either.
    expect(fr.ears).not.toMatch(/the system\s+[a-z-]+\s+adapters/);
  });

  // R: the reported repro
  it('a full sentence with its own subject does not get "the system" spliced in front', () => {
    const [fr] = req({ errors: 'a failed job is retried once', goal: 'the person gets what they came for' });
    expect(fr.ears).not.toMatch(/the system a failed job/);
  });

  // R: the honest outcome for an answer with no verb is a QUESTION, not a garble.
  it('an answer with no verb at all becomes a question rather than a garbled sentence', () => {
    const [fr] = req({ behavior: 'no per-service adapters' });
    // requirementSentence returns null and deriveRequirements marks it.
    expect(fr.ears).toMatch(/needs one plain sentence/);
  });

  // R: a real verb phrase still composes, unchanged.
  it('a verb-phrase answer still composes a correct EARS line', () => {
    const [fr] = req({ behavior: 'records the page and waits for the text', goal: 'the person gets what they came for' });
    expect(fr.ears).toMatch(/^When .+, the system records the page and waits for the text, so that .+\.$/);
  });

  // R: a clause with its own subject cannot hold FR-773's fixed shape, so it
  // becomes a question. This was the WRONG first answer: I initially composed
  // "When X, <clause>, so that Z" without "the system", and the full suite caught
  // that FR-773 holds every requirement to "When X, the system does Y, so that Z".
  // Distorting one requirement to save a garble is worse than asking again.
  it('a clause with its own subject becomes a question rather than breaking the shape', () => {
    const [fr] = req({ errors: 'a failed job is retried once', goal: 'the person gets what they came for' });
    expect(fr.ears).toMatch(/needs one plain sentence/);
    // And it must NOT be the garbled splice.
    expect(fr.ears).not.toMatch(/the system a failed job/);
  });

  // R: the leading "shall/does/will" strip still works, so a pre-framed answer
  // is not doubled up.
  it('an answer beginning "shall" is not emitted as "the system shall shall"', () => {
    const [fr] = req({ behavior: 'shall wait for the text' });
    expect(fr.ears).not.toMatch(/shall shall/);
  });

  // R: nothing regresses for the shape the composer was built for.
  it('a plain answer still yields one plain sentence ending in a full stop', () => {
    for (const answers of [
      { behavior: 'opens the url and waits for the text' },
      { behavior: 'records the page' },
    ]) {
      const [fr] = req(answers);
      expect(fr.ears).toMatch(/\.$/);
      expect(fr.ears).toMatch(/^When /);
    }
  });

  // R: requirementSentence itself, called directly.
  it('requirementSentence returns null rather than a garbled string', () => {
    const state = { answers: { behavior: 'no per-service adapters', goal: 'x' }, idea: 'a demo builder' };
    expect(requirementSentence(state, 'FR-001', 'behavior')).toBeNull();
  });

  // R: the boundary matters. Without a word boundary after the alternation,
  // "annotates the page" matches the prefix "an" and is misread as a non-predicate
  // — so a perfectly good verb phrase becomes a question. This is the test that
  // pins the \b; without it the mutant that drops the boundary survived.
  it('a verb phrase that merely BEGINS with a listed word is still a predicate', () => {
    const [fr] = req({ behavior: 'annotates the page and waits for the text', goal: 'the person gets what they came for' });
    expect(fr.ears).toMatch(/^When .+, the system annotates the page and waits for the text, so that .+\.$/);
    expect(fr.ears).not.toMatch(/needs one plain sentence/);
  });

  // R: stripWhen is part of the classifier's CONTRACT, not an optimisation. The
  // caller asks for text that can follow "the system"; an answer that already
  // begins "When ..." must have its conjunction stripped, or the composed line
  // reads "the system When ...". No composed-line test can see the difference,
  // because the garble guard turns both outcomes into a question — so this pins
  // the contract directly. Without it, the mutant that drops stripWhen survived.
  it('predicateOrClause strips a leading conjunction from the text it returns', () => {
    const p = predicateOrClause('When the run finishes, email the report');
    expect(p.text).not.toMatch(/^when\b/i);
    expect(p.text).toMatch(/^the run finishes/i);
  });

  // R: THE GUARd'S OWN CASE. An imperative goal cannot follow "so that", which
  // needs a clause. The classifier above does NOT catch this — the goal is not
  // the part being classified — so the post-composition guard is the only thing
  // standing between this and "so that make the daily report actionable".
  it('an imperative goal is caught by the guard, not by the classifier', () => {
    const state = {
      answers: { behavior: 'records the page and waits for the text', goal: 'Make the daily report actionable so a merchant can act on it' },
      idea: 'a demo builder',
    };
    // The classifier alone would compose it happily: the behavior IS a predicate.
    expect(predicateOrClause(state.answers.behavior).kind).toBe('predicate');
    const [fr] = req(state.answers);
    expect(fr.ears).not.toMatch(/so that make\b/i);
    expect(fr.ears).toMatch(/needs one plain sentence/);
  });

  // R: the garble is gone from the composed line, not merely tolerated.
  it('no composed line contains "the system" followed by a non-verb', () => {
    const cases = [
      'no per-service adapters',
      'a failed job is retried once',
      'the demo builder',
      'each automation ships a small demo recipe',
    ];
    for (const behavior of cases) {
      const [fr] = req({ behavior, goal: 'the person gets what they came for' });
      // Either a correct sentence, or the question marker. Never both wrong.
      const garbled = /^When .+, the system (no |the |a |each |every )/.test(fr.ears);
      expect(garbled, `garbled for "${behavior}": ${fr.ears}`).toBe(false);
    }
  });
});
