import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { runFixture, checkApproval, createInterview, askNext, answer } from '../src/discover/engine.mjs';
import { garbleOf } from '../src/discover/plain.mjs';

const loadFixture = (name) =>
  JSON.parse(readFileSync(new URL(`./fixtures/${name}`, import.meta.url), 'utf8'));

// R: FR-101 — a scripted interview fixture produces a spec.
describe('discovery agent — fixture to spec (FR-101)', () => {
  it('produces a behavior-framed spec with every Build-form section', () => {
    const result = runFixture(loadFixture('interview-complete.json'));

    // Behavior-verb framing ("When <trigger>, the system <does>"), not an
    // implementation noun. A noun-framed spec lets a no-op satisfy it.
    expect(result.spec).toMatch(/When .+ the system /);

    // VAL-1464 follow-up: the shape check above was SUFFICIENT-LOOKING but not
    // sufficient. This fixture's spec used to read "the system When the nightly
    // extraction run finishes, the system emails..." and still satisfied it,
    // because the regex only checks that "the system" appears. Every generated
    // requirement line is now also checked against the garble guard, so this test
    // fails on a garble rather than merely on a missing shape.
    const frLines = result.spec.match(/- \*\*FR-\d+\*\*: .*/g) || [];
    expect(frLines.length).toBeGreaterThan(0);
    for (const line of frLines) expect(garbleOf(line), line).toBeNull();
    // At least one must be a REAL sentence. The guard turns an unclassifiable
    // answer into a question, and a question has no garble either — so without
    // this, "no garble" passes even if the tool gave up on every requirement.
    expect(frLines.filter((l) => !/needs one plain sentence/.test(l) && /When .+ the system .+\.$/.test(l)).length).toBeGreaterThan(0);

    // Every field of the Build form is present, in order.
    const sections = [
      'Behavior',
      'Goal',
      'Who it is for',
      'Full scope',
      'Definition of working',
      'Constraints',
      'Out of scope',
      'Surfaces and dependencies',
      'Build components',
      'Open questions',
    ];
    let cursor = -1;
    for (const section of sections) {
      const at = result.spec.indexOf(section);
      expect(at, `missing section: ${section}`).toBeGreaterThan(-1);
      expect(at).toBeGreaterThan(cursor);
      cursor = at;
    }

    // The spec is substantial, not a stub.
    expect(result.spec.length).toBeGreaterThan(400);
  });

  it('records open decisions for anything not answered with confidence', () => {
    const result = runFixture(loadFixture('interview-complete.json'));
    expect(result.openDecisions).toContain('Open questions');
  });
});

// R: FR-102 — contradictory answers are flagged, not silently resolved.
describe('discovery agent — contradiction detection (FR-102)', () => {
  it('flags a contradiction between two answers', () => {
    const result = runFixture(loadFixture('interview-contradiction.json'));
    expect(result.contradictions.length).toBeGreaterThan(0);
    // The contradiction is surfaced in the spec too, so a human sees it.
    expect(result.spec).toMatch(/Contradiction/i);
  });

  it('does not flag a contradiction on a coherent interview', () => {
    const result = runFixture(loadFixture('interview-complete.json'));
    expect(result.contradictions).toEqual([]);
  });
});

// R: FR-103 — handoff is refused without a human APPROVED marker.
describe('discovery agent — human approval gate (FR-103)', () => {
  it('refuses handoff when the spec is not approved', () => {
    const unapproved = runFixture(loadFixture('interview-complete.json')); // approved:false
    const gate = checkApproval(unapproved);
    expect(gate.approved).toBe(false);
    expect(gate.reason).toMatch(/APPROVED/i);
  });

  it('allows handoff once a human has written the APPROVED marker', () => {
    const approved = runFixture({ ...loadFixture('interview-complete.json'), approved: true });
    expect(checkApproval(approved).approved).toBe(true);
  });
});

// R: FR-104 — the interview itself runs one question at a time and follows up dynamically.
describe('discovery agent — one question at a time (FR-104)', () => {
  it('asks a single question per turn and advances on answer', () => {
    let state = createInterview({ type: 'build' });
    const q1 = askNext(state);
    expect(q1).toBeTruthy();
    expect(typeof q1.prompt).toBe('string');
    expect(q1.id).toBeTruthy();

    state = answer(state, q1.id, 'When the run finishes, the system emails reasons.');
    const q2 = askNext(state);
    expect(q2).toBeTruthy();
    expect(q2.id).not.toBe(q1.id);
  });
});