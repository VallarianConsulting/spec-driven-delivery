import { describe, it, expect } from 'vitest';
import { createInterview, answer, renderSpec, deriveRequirements, pathsFromContext } from '../src/discover/engine.mjs';
import { garbleOf } from '../src/discover/plain.mjs';

// R: FR-110 — requirements are derived from the answers as EARS FR-### statements.
describe('discovery agent — FR-### requirements in the locked format', () => {
  // R: FR-110
  it('derives a stable EARS FR-### from the behavior answer', () => {
    let state = createInterview({ type: 'build' });
    state = answer(state, 'behavior', 'When the nightly run finishes, the system emails the report.');
    const frs = deriveRequirements(state);
    expect(frs.length).toBe(1);
    expect(frs[0].id).toBe('FR-001');
    expect(frs[0].ears).toMatch(/When .+ the system /);
    // VAL-1464 follow-up: shape alone was not enough. This answer is already an
    // EARS sentence, and the composer used to splice the WHOLE thing in after
    // "the system" — "the system When the nightly run finishes, the system emails
    // the..." — which satisfies the regex above and reads as garbage.
    expect(garbleOf(frs[0].ears), frs[0].ears).toBeNull();
    // And it must be a REAL sentence, not the question marker. This is what makes
    // the assertion above bite: the garble guard turns an unclassifiable answer
    // into a question, and a question also has no garble — so "no garble" alone
    // passes whether the line is good or the tool gave up on it.
    // A real requirement, in one of the two shapes the tool emits: the composed
    // "When X, the system Y, so that Z." or an already-EARS answer used verbatim.
    // NOT the question marker — that is the tool giving up, and it also has no
    // garble, so "no garble" alone would pass on it.
    expect(frs[0].ears).not.toMatch(/needs one plain sentence/);
    expect(frs[0].ears).toMatch(/^When .+ the system .+\.$/);
  });

  // R: FR-111
  it('numbering is stable — a later answer adds, never renumbers', () => {
    let state = createInterview({ type: 'build' });
    state = answer(state, 'behavior', 'When the run finishes, the system emails the report.');
    const before = deriveRequirements(state).map((f) => f.id);
    state = answer(state, 'errors', 'The system alerts the owner if the email fails.');
    const after = deriveRequirements(state).map((f) => f.id);
    expect(before).toEqual(['FR-001']);
    expect(after).toEqual(['FR-001', 'FR-002']); // FR-001 unchanged, FR-002 added
  });

  // R: FR-112
  it('the spec carries frontmatter paths: and a Requirements section', () => {
    let state = createInterview({ type: 'build', repoContext: 'src/report', paths: 'docs' });
    state = answer(state, 'behavior', 'When the run finishes, the system emails the report.');
    const spec = renderSpec(state);
    expect(spec).toMatch(/^---\npaths: src\/report, docs\n---/);
    expect(spec).toContain('## Requirements');
    expect(spec).toContain('**FR-001**');
  });

  // R: FR-113
  it('paths: comes from repoContext plus any area the PO names', () => {
    expect(pathsFromContext({ repoContext: 'src/report', paths: 'docs' })).toBe('src/report, docs');
    expect(pathsFromContext({ repoContext: null, paths: null })).toMatch(/not set/);
  });
});