import { describe, it, expect } from 'vitest';
import { createInterview, answer, renderSpec, deriveRequirements, pathsFromContext } from '../src/discover/engine.mjs';

// R: FR-020 — requirements are derived from the answers as EARS FR-### statements.
describe('discovery agent — FR-### requirements in the locked format', () => {
  // R: FR-020
  it('derives a stable EARS FR-### from the behavior answer', () => {
    let state = createInterview({ type: 'build' });
    state = answer(state, 'behavior', 'When the nightly run finishes, the system emails the report.');
    const frs = deriveRequirements(state);
    expect(frs.length).toBe(1);
    expect(frs[0].id).toBe('FR-001');
    expect(frs[0].ears).toMatch(/When .+ the system /);
  });

  // R: FR-021
  it('numbering is stable — a later answer adds, never renumbers', () => {
    let state = createInterview({ type: 'build' });
    state = answer(state, 'behavior', 'When the run finishes, the system emails the report.');
    const before = deriveRequirements(state).map((f) => f.id);
    state = answer(state, 'errors', 'The system alerts the owner if the email fails.');
    const after = deriveRequirements(state).map((f) => f.id);
    expect(before).toEqual(['FR-001']);
    expect(after).toEqual(['FR-001', 'FR-002']); // FR-001 unchanged, FR-002 added
  });

  // R: FR-022
  it('the spec carries frontmatter paths: and a Requirements section', () => {
    let state = createInterview({ type: 'build', repoContext: 'src/report', paths: 'docs' });
    state = answer(state, 'behavior', 'When the run finishes, the system emails the report.');
    const spec = renderSpec(state);
    expect(spec).toMatch(/^---\npaths: src\/report, docs\n---/);
    expect(spec).toContain('## Requirements');
    expect(spec).toContain('**FR-001**');
  });

  // R: FR-023
  it('paths: comes from repoContext plus any area the PO names', () => {
    expect(pathsFromContext({ repoContext: 'src/report', paths: 'docs' })).toBe('src/report, docs');
    expect(pathsFromContext({ repoContext: null, paths: null })).toMatch(/not set/);
  });
});