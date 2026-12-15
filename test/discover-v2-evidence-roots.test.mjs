import { describe, it, expect } from 'vitest';
import { mkdtempSync, mkdirSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { main } from '../src/discover/spec-cli.mjs';
import { isCitation, startSpec, applyAnswer } from '../src/discover/v2.mjs';

const NAME = 'production-means-staging-first-absolute.md';
function repo() {
  const root = mkdtempSync(join(tmpdir(), 'ev-'));
  mkdirSync(join(root, 'docs'));
  writeFileSync(join(root, 'docs', 'in-repo-rule.md'), 'x');
  mkdirSync(join(root, 'src'));
  writeFileSync(join(root, 'src', 'a.js'), 'x');
  mkdirSync(join(root, 'node_modules'));
  writeFileSync(join(root, 'node_modules', 'hidden.md'), 'x');
  // inside the repo (FR-692) but under node_modules, which the plain root search skips
  const rules = join(root, 'node_modules', 'vendored-rules');
  mkdirSync(rules);
  writeFileSync(join(rules, NAME), 'rule');
  return { root, rules };
}

describe('bare-filename evidence', () => {
  // R: FR-685
  it('accepts a bare rule filename that exists under the repo root', () => {
    const { root } = repo();
    expect(isCitation('in-repo-rule.md', { root })).toBe(true);
    expect(isCitation('in-repo-rule.md:4', { root })).toBe(true);
    expect(isCitation('(in-repo-rule.md)', { root })).toBe(true);
  });

  // R: FR-685
  it('refuses a bare filename that resolves nowhere, and a name only in node_modules', () => {
    const { root } = repo();
    expect(isCitation(NAME, { root })).toBe(false);
    expect(isCitation('made-up.json', { root })).toBe(false);
    expect(isCitation('a.mjs', { root })).toBe(false);
    expect(isCitation('hidden.md', { root })).toBe(false);
  });

  // R: FR-685
  it('still refuses n/a, x and prose, and a traversal dressed as a name', () => {
    const { root, rules } = repo();
    for (const bad of ['n/a', 'x', 'trust me', 'none', '..md', '.md']) expect(isCitation(bad, { root, evidenceRoots: [rules] }), bad).toBe(false);
  });

  // R: FR-686
  it('accepts a bare name that resolves under a configured evidence root, absolute or relative', () => {
    const { root, rules } = repo();
    expect(isCitation(NAME, { root, evidenceRoots: [rules] })).toBe(true);
    mkdirSync(join(root, 'rules'));
    writeFileSync(join(root, 'rules', 'rel-rule.md'), 'r');
    expect(isCitation('rel-rule.md', { root, evidenceRoots: ['rules'] })).toBe(true);
    expect(isCitation(NAME, { root, evidenceRoots: [] })).toBe(false);
    expect(isCitation(NAME, { root })).toBe(false);
  });

  // R: FR-685
  it('paths with a slash and other citations are unchanged', () => {
    const { root } = repo();
    for (const good of ['src/a.js:1', 'https://example.com/p', 'VAL-123', '#42', 'commit a1b2c3d', 'docs/in-repo-rule.md']) expect(isCitation(good, { root }), good).toBe(true);
  });

  // R: FR-686
  it('applyAnswer takes the roots, so an agent answer citing a rule file is recorded; unresolved is refused', () => {
    const { root, rules } = repo();
    const s = startSpec({ idea: 'Add a refund button to the shop admin', answerMode: 'evidence' });
    const ok = applyAnswer(s, 'f-env', 'A', { by: 'agent', evidence: [NAME], root, evidenceRoots: [rules] });
    expect(ok.meta['f-env'].by).toBe('agent');
    expect(() => applyAnswer(s, 'f-env', 'A', { by: 'agent', evidence: [NAME], root })).toThrow(/evidence/i);
  });

  // R: FR-686
  it('the spec CLI passes the repo root and config evidence_roots to the check', async () => {
    const { root, rules } = repo();
    const run = async (args) => { const out = []; const code = await main(['--root', root, ...args], { cwd: root, env: {}, out: (x) => out.push(x), err: (x) => out.push(x) }); return { code, text: out.join('\n') }; };
    await run(['start', 'Add a refund button to the shop admin', '--mode', 'evidence']);
    const before = await run(['answer', 'f-env', 'A', '--by', 'agent', '--evidence', NAME]);
    expect(before.code).not.toBe(0);
    writeFileSync(join(root, 'spec.config.json'), JSON.stringify({ evidence_roots: [rules] }));
    const after = await run(['answer', 'f-env', 'A', '--by', 'agent', '--evidence', NAME]);
    expect(after.code, after.text).toBe(0);
  });
});
