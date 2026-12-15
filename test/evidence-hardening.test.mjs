import { describe, it, expect } from 'vitest';
import { mkdtempSync, mkdirSync, writeFileSync, symlinkSync, realpathSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { isCitation, startSpec, applyAnswer, checkEvidenceRoots } from '../src/discover/v2.mjs';
import { main } from '../src/discover/spec-cli.mjs';

function repo() {
  const root = realpathSync(mkdtempSync(join(tmpdir(), 'eh-')));
  mkdirSync(join(root, 'src'));
  writeFileSync(join(root, 'src', 'a.js'), 'x');
  mkdirSync(join(root, 'rules'));
  writeFileSync(join(root, 'rules', 'r.md'), 'x');
  const outside = realpathSync(mkdtempSync(join(tmpdir(), 'out-')));
  writeFileSync(join(outside, 'secret.txt'), 's');
  return { root, outside };
}

describe('evidence_roots stay inside the repo (FR-692)', () => {
  // R: FR-692
  it('accepts a root inside the repo, relative or absolute, and returns real paths', () => {
    const { root } = repo();
    expect(checkEvidenceRoots(root, ['rules'])).toEqual([join(root, 'rules')]);
    expect(checkEvidenceRoots(root, [join(root, 'rules')])).toEqual([join(root, 'rules')]);
    expect(checkEvidenceRoots(root, undefined)).toEqual([]);
  });

  // R: FR-692
  it('refuses an outside, escaping, missing or symlinked-out root with an error naming it', () => {
    const { root, outside } = repo();
    symlinkSync(outside, join(root, 'link'));
    for (const bad of [outside, '..', 'link', 'nope', '/']) expect(() => checkEvidenceRoots(root, [bad]), bad).toThrow(new RegExp(`evidence_roots.*${bad.replace(/[.*+?^${}()|[\]\\/]/g, '\\$&')}`));
    expect(() => checkEvidenceRoots(root, 'rules')).toThrow(/evidence_roots must be an array/);
  });

  // R: FR-692
  it('isCitation ignores an outside root rather than trusting it', () => {
    const { root, outside } = repo();
    writeFileSync(join(outside, 'rule-x.md'), 'x');
    expect(isCitation('rule-x.md', { root, evidenceRoots: [outside] })).toBe(false);
  });

  // R: FR-692
  it('the spec CLI refuses a bad evidence_roots config with a clear error', async () => {
    const { root, outside } = repo();
    writeFileSync(join(root, 'spec.config.json'), JSON.stringify({ evidence_roots: [outside] }));
    const out = [];
    const run = (args) => main(['--root', root, ...args], { cwd: root, env: {}, out: (x) => out.push(x), err: (x) => out.push(x) });
    await run(['start', 'Add a refund button to the shop admin', '--mode', 'evidence']);
    const code = await run(['answer', 'f-env', 'A', '--by', 'agent', '--evidence', 'src/a.js']);
    expect(code).not.toBe(0);
    expect(out.join('\n')).toMatch(/evidence_roots/);
  });
});

describe('local path evidence must exist (FR-693)', () => {
  // R: FR-693
  it('counts a relative path, with line and anchor suffixes, only when it exists', () => {
    const { root } = repo();
    for (const good of ['src/a.js', 'src/a.js:1', 'src/a.js:1-3', 'src/', '(src/a.js)', 'rules/r.md#top']) expect(isCitation(good, { root }), good).toBe(true);
    for (const bad of ['src/missing.js:12', 'docs/nope.md', '.github/workflows/deploy.yml:12', 'lib/']) expect(isCitation(bad, { root }), bad).toBe(false);
  });

  // R: FR-693
  it('counts an absolute path only under the repo or an evidence root', () => {
    const { root, outside } = repo();
    expect(isCitation(join(root, 'src', 'a.js'), { root })).toBe(true);
    expect(isCitation(join(outside, 'secret.txt'), { root })).toBe(false);
    expect(isCitation('/etc/passwd', { root })).toBe(false);
    expect(isCitation('/etc/hostname', { root })).toBe(false);
  });

  // R: FR-693
  it('a .. escape and a symlink out do not count', () => {
    const { root, outside } = repo();
    symlinkSync(outside, join(root, 'src', 'link'));
    expect(isCitation('src/../../../etc/passwd', { root })).toBe(false);
    expect(isCitation('src/link/secret.txt', { root })).toBe(false);
    expect(isCitation(`../${outside.split('/').pop()}/secret.txt`, { root })).toBe(false);
  });

  // R: FR-693
  it('a path under an evidence root counts', () => {
    const { root } = repo();
    mkdirSync(join(root, 'rules', 'deep'));
    writeFileSync(join(root, 'rules', 'deep', 'x.md'), 'x');
    expect(isCitation('deep/x.md', { root, evidenceRoots: ['rules'] })).toBe(true);
    expect(isCitation('deep/x.md', { root })).toBe(false);
  });

  // R: FR-693
  it('URLs, ticket ids, numbers and shas are unchanged; prose and n/a stay refused', () => {
    const { root } = repo();
    for (const good of ['https://example.com/p', 'VAL-123', '#42', 'commit a1b2c3d']) expect(isCitation(good, { root }), good).toBe(true);
    for (const bad of ['n/a', 'x', 'trust me', 'example.com']) expect(isCitation(bad, { root }), bad).toBe(false);
  });

  // R: FR-693
  it('an agent answer citing a non-existent path is refused, an existing one recorded', () => {
    const { root } = repo();
    const s = startSpec({ idea: 'Add a refund button to the shop admin', answerMode: 'evidence' });
    expect(() => applyAnswer(s, 'f-env', 'A', { by: 'agent', evidence: ['src/missing.js:1'], root })).toThrow(/evidence/i);
    expect(applyAnswer(s, 'f-env', 'A', { by: 'agent', evidence: ['src/a.js:1'], root }).meta['f-env'].by).toBe('agent');
  });
});
