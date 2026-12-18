import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { SYSTEM_PROMPTS } from '../src/discover/model.mjs';

// T-1407 (spec 015 FR-1406): the drafting prompts lean to richer front ends and name the level. Red first.
const doc = readFileSync(new URL('../kit/templates/spec-model.md', import.meta.url), 'utf8');

describe('the spec model is told to lean to richer front ends (FR-1406)', () => {
  // R: FR-1406
  it.each(['arch-draft', 'plan', 'options', 'next-question'])('the %s prompt says lean richer, never plain HTML for a new screen, and name the level', (task) => {
    const p = SYSTEM_PROMPTS[task];
    expect(p).toMatch(/Lean towards a richer front end/);
    expect(p).toMatch(/never as plain HTML/);
    expect(p).toMatch(/Clean[^.]*Graphical[^.]*Immersive/);
    expect(p).toMatch(/Name the level for every screen/);
  });

  // R: FR-1406
  it('the suggestion prompt maps what a screen is for to a level and asks for one reason line', () => {
    const p = SYSTEM_PROMPTS['level-suggest'];
    expect(p).toMatch(/staff table[^.]*Clean/i);
    expect(p).toMatch(/customer-facing[^.]*Graphical/i);
    expect(p).toMatch(/3D[^.]*Immersive/);
    expect(p).toMatch(/"level"/);
    expect(p).toMatch(/never plain HTML/);
  });

  // R: FR-1406
  it('the stack challenge prompt says a decided front end is not to be dropped', () => {
    expect(SYSTEM_PROMPTS['stack-challenge']).toMatch(/"decided"[^.]*never propose dropping React/);
  });

  // R: FR-1406
  it('the model page the install writes says the same, in plain words', () => {
    expect(doc).toMatch(/## Screens/);
    expect(doc).toMatch(/lean towards a richer front end/i);
    expect(doc).toMatch(/never plain HTML/);
    for (const l of ['Clean', 'Graphical', 'Immersive']) expect(doc).toContain(l);
  });
});
