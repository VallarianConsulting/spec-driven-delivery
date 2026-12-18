import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

// T-1408 (spec 015 FR-1400, FR-1408): the guide and the README say the level question exists. Red first.
const REPO = join(dirname(fileURLToPath(import.meta.url)), '..');
const read = (p) => readFileSync(join(REPO, p), 'utf8');

describe('the guide and the README say how rich a screen is asked (spec 015)', () => {
  // R: FR-1400
  it('the guide says a new screen is asked for Clean, Graphical or Immersive, that the pick sets the front end in the plan and every ticket, and stays inside its limits', () => {
    const g = read('docs/GUIDE.md');
    expect(g).toMatch(/how rich it should be: Clean, Graphical \(the usual choice\) or Immersive/);
    expect(g).toMatch(/sets the front end in the plan and in every ticket of that screen/);
    expect(g.split(/^## /m).slice(1)).toHaveLength(5);
    expect(g.split(/\s+/).filter(Boolean).length).toBeLessThanOrEqual(900);
    expect(g.replace(/\n$/, '').split('\n').length).toBeLessThanOrEqual(120);
  });

  // R: FR-1400
  it('the README says it too, names the three stacks, and says plain HTML is never the answer for a new screen', () => {
    const r = read('README.md');
    const i = r.indexOf('**Screen level.**');
    expect(i).toBeGreaterThan(0);
    const t = r.slice(i, i + 1400);
    for (const must of ['Clean', 'Graphical', 'Immersive', 'React Three Fiber', 'never plain HTML', 'existing look', 'spec 015']) expect(t, must).toContain(must);
  });

  // R: FR-1408
  it('the plan and the tasks of spec 015 exist and are the ones the order of delivery tests read', () => {
    expect(read('specs/015-front-end-level/plan.md')).toMatch(/^# Plan: spec 015/);
    expect(read('specs/015-front-end-level/tasks.md')).toMatch(/T-1408/);
  });
});
