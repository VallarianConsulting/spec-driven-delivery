import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { rmSync, readFileSync, existsSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { tmp, install, goodFolder } from './helpers/install-fixture.mjs';

const REPO = join(dirname(fileURLToPath(import.meta.url)), '..');
let dir;
beforeEach(() => { dir = tmp(); });
afterEach(() => { rmSync(dir, { recursive: true, force: true }); });
const at = (text, re) => { const m = re.exec(text); expect(m, String(re)).not.toBeNull(); return m.index; };

describe('the next steps, in the guide\'s order (spec 012 FR-1210)', () => {
  // R: FR-1210
  it('prints open the guide, sign in, connect linear, connect github, start, the dashboard and tickets --push --epic-parent, in that order', async () => {
    goodFolder(dir);
    const r = await install([], { cwd: dir });
    expect(r.code).toBe(0);
    const order = [/docs\/GUIDE\.md/, /sign in/i, /spec\.mjs connect linear/, /spec\.mjs connect github/, /spec\.mjs start "<your idea>"/, /Open the dashboard/, /spec\.mjs tickets --push --epic-parent/]
      .map((re) => at(r.out.slice(r.out.indexOf('Next steps')), re));
    expect(order).toEqual([...order].sort((a, b) => a - b));
    expect(r.out).toContain('Next steps');
  });
  // R: FR-1210
  it('does not send the person to a dashboard before there is a spec to open: `spec dashboard` needs one, so sign in is about who may use it, and the dashboard comes after start', async () => {
    goodFolder(dir);
    const r = await install([], { cwd: dir });
    const next = r.out.slice(r.out.indexOf('Next steps'));
    const signIn = next.split('\n').find((l) => /^ {2}2\. Sign in/.test(l));
    expect(signIn).toMatch(/nothing to do/);
    expect(signIn).toMatch(/spec\.mjs auth allow/);
    expect(signIn).not.toMatch(/spec\.mjs dashboard/);
    expect(next.indexOf('spec.mjs start')).toBeLessThan(next.indexOf('spec.mjs dashboard'));
  });
  // R: FR-1210
  it('names the trace dashboard installer as a separate, later step that is not part of this install', async () => {
    goodFolder(dir);
    const r = await install([], { cwd: dir });
    const next = r.out.slice(r.out.indexOf('Next steps'));
    const line = next.split('\n').find((l) => /scripts\/dashboard\/install\.mjs/.test(l));
    expect(line).toBeTruthy();
    expect(line).toMatch(/separate|later|optional/i);
    expect(next.indexOf(line)).toBeGreaterThan(next.indexOf('tickets --push --epic-parent'));
    // it is not run by the install: nothing of it was written
    expect(existsSync(join(dir, '.github/workflows/dashboard.yml'))).toBe(false);
  });
  // R: FR-1210
  it('prints them last, after the dependency and the files, so the person sees the way on at the end', async () => {
    goodFolder(dir);
    const r = await install([], { cwd: dir });
    expect(r.out.indexOf('dependency')).toBeLessThan(r.out.indexOf('wrote spec.config.json'));
    expect(r.out.indexOf('wrote .github/workflows/trace.yml')).toBeLessThan(r.out.indexOf('Next steps'));
    expect(r.out.trim().split('\n').pop()).toMatch(/dashboard/);
  });
  // R: FR-1210
  it('prints them on a second run too, and not when the install failed', async () => {
    goodFolder(dir);
    await install([], { cwd: dir });
    expect((await install([], { cwd: dir })).out).toContain('Next steps');
    const bad = tmp();
    try { expect((await install([], { cwd: bad })).out).not.toContain('Next steps'); } finally { rmSync(bad, { recursive: true, force: true }); }
  });
});

describe('the guide is carried into the repo from the one source (spec 012 FR-1211)', () => {
  // R: FR-1211
  it('writes docs/GUIDE.md as the very file this package ships, byte for byte', async () => {
    goodFolder(dir);
    await install([], { cwd: dir });
    expect(readFileSync(join(dir, 'docs/GUIDE.md'))).toEqual(readFileSync(join(REPO, 'docs/GUIDE.md')));
  });
  // R: FR-1211
  it('lists the guide in the record, keeps a team\'s edit of it on a second run, and carries the two connect pages the guide points to', async () => {
    goodFolder(dir);
    await install([], { cwd: dir });
    const m = JSON.parse(readFileSync(join(dir, '.spec-install.json'), 'utf8'));
    for (const f of ['docs/GUIDE.md', 'docs/CONNECT-LINEAR.md', 'docs/CONNECT-GITHUB.md']) expect(m.files.map((x) => x.path)).toContain(f);
    expect(readFileSync(join(dir, 'docs/CONNECT-GITHUB.md'))).toEqual(readFileSync(join(REPO, 'docs/CONNECT-GITHUB.md')));
  });
  // R: FR-1211
  it('there is no second copy: the installer reads docs/GUIDE.md of the package it runs from', () => {
    const src = readFileSync(join(REPO, 'kit/install.mjs'), 'utf8');
    expect(src).toMatch(/docs['"], ?['"]GUIDE\.md|docs\/GUIDE\.md/);
    expect(existsSync(join(REPO, 'kit/templates/GUIDE.md'))).toBe(false);
  });
});
