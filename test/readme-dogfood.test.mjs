import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';

const readme = readFileSync(new URL('../README.md', import.meta.url), 'utf8');

describe('README documents the dogfood fixes', () => {
  // R: FR-691
  it('covers evidence_roots, the options task with its label, and the bare-filename rule', () => {
    expect(readme).toMatch(/`evidence_roots`/);
    expect(readme).toMatch(/`options` model task/);
    expect(readme).toContain('(generic options: no model configured)');
    expect(readme).toMatch(/bare file name[\s\S]*?counts only if that file exists/);
  });
});
