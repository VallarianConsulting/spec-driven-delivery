import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

// VAL-1492 — the workflow the kit installs into user repos carries the same ratchet:
// the PR baseline is the base sha, and a push to the trunk is keyed against the before-sha.
//
// R: FR-006  — 'the installed trace.yml invokes --baseline for PRs and --baseline --trunk for pushes'

const TEMPLATE = readFileSync(fileURLToPath(new URL('../kit/templates/trace.yml', import.meta.url)), 'utf8');

describe('VAL-1492 the kit trace.yml template is a ratchet too', () => {
  it('a pull request passes --baseline with the base sha', () => {
    expect(TEMPLATE).toMatch(/--baseline "\$\{\{ github\.event\.pull_request\.base\.sha \}\}"/);
  });
  it('a push to the trunk passes --baseline with the before-sha and --trunk', () => {
    expect(TEMPLATE).toMatch(/push:\s*\n\s*branches:/);
    expect(TEMPLATE).toMatch(/--baseline "\$\{\{ github\.event\.before \}\}" --trunk/);
  });
  it('still runs the installed devDependency copy, never the registry', () => {
    expect(TEMPLATE).toContain('node_modules/@vallarian/spec-driven-delivery/scripts/trace/collect.mjs');
    expect(TEMPLATE).not.toMatch(/npx\s+(?!--no-install)/);
  });
});
