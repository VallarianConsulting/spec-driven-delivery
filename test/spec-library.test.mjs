import { describe, it, expect } from 'vitest';
import { mkdirSync, symlinkSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { listLibrary, resolveSpecId } from '../src/discover/library.mjs';
import { tmpRoot, makeSpec, GOAL } from './helpers/close-fixture.mjs';

// Spec 008: the library across roots, and the order of its rows. Red first.
const names = (l) => l.specs.map((s) => s.title);

describe('the library lists every root (FR-787)', () => {
  // R: FR-787
  it('lists the dashboard root and every dashboard.spec_roots root', () => {
    const a = tmpRoot('libA-'); const b = tmpRoot('libB-'); const c = tmpRoot('libC-');
    makeSpec(a, { idea: 'alpha tool', approved: false });
    makeSpec(b, { idea: 'bravo tool', approved: false });
    makeSpec(b, { idea: 'bravo two', approved: false });
    makeSpec(c, { idea: 'charlie tool', approved: false });
    const l = listLibrary({ root: a, config: { dashboard: { spec_roots: [b] } } });
    expect(l.specs.map((s) => s.name).sort()).toEqual(['001-alpha-tool', '001-bravo-tool', '002-bravo-two']);
    expect(l.specs.every((s) => !s.name.includes('charlie'))).toBe(true);
    expect(new Set(l.specs.map((s) => s.id)).size).toBe(3);
  });

  // R: FR-787
  it('an id is stable between listings and resolves only through the list', () => {
    const a = tmpRoot(); const b = tmpRoot();
    makeSpec(a); makeSpec(b);
    const cfg = { dashboard: { spec_roots: [b] } };
    const one = listLibrary({ root: a, config: cfg }); const two = listLibrary({ root: a, config: cfg });
    expect(one.specs.map((s) => s.id).sort()).toEqual(two.specs.map((s) => s.id).sort());
    const s = one.specs[0];
    expect(resolveSpecId(one, s.id).dir).toBe(s.dir);
    for (const bad of ['../etc', '/etc/passwd', 'zz', '', null, undefined, `${s.id}/../x`, s.id + 'x']) expect(resolveSpecId(one, bad)).toBeNull();
  });

  // R: FR-787
  it('a folder with no state file, a missing root and a symlink out of the root are left out', () => {
    const a = tmpRoot(); const elsewhere = tmpRoot('elsewhere-');
    makeSpec(a, { idea: 'real one' });
    mkdirSync(join(a, 'specs', '009-no-state'));
    const stray = makeSpec(elsewhere, { idea: 'stray one' });
    symlinkSync(stray.dir, join(a, 'specs', '010-linked'));
    const l = listLibrary({ root: a, config: { dashboard: { spec_roots: ['/definitely/not/here', 42, null] } } });
    expect(names(l)).toEqual(['real one']);
  });

  // R: FR-787
  it('a root named in a config path is realpathed and read only from the config, never an argument', () => {
    const a = tmpRoot(); const b = tmpRoot();
    makeSpec(b, { idea: 'in b' });
    expect(names(listLibrary({ root: a, config: {} }))).toEqual([]);
    expect(names(listLibrary({ root: a, config: { dashboard: { spec_roots: [b] } } }))).toEqual(['in b']);
    expect(listLibrary.length).toBe(1); // one argument: {root, config}; nothing else can add a root
  });
});

describe('status and order (FR-788)', () => {
  const build = () => {
    const a = tmpRoot(); const b = tmpRoot();
    makeSpec(a, { idea: 'needs older', approved: false, ageMin: 120 });
    makeSpec(a, { idea: 'needs newer', approved: false, ageMin: 60 });
    makeSpec(b, { idea: 'agent running', approved: false, mode: 'agent', ageMin: 10 });
    makeSpec(a, { idea: 'approved one', ageMin: 5 });
    makeSpec(b, { idea: 'closed older', closed: { at: '2026-12-10T10:00:00.000Z' }, ageMin: 1 });
    makeSpec(a, { idea: 'closed newer', closed: { at: '2026-12-15T10:00:00.000Z' }, ageMin: 99999 });
    makeSpec(b, { idea: 'archived one', archived: {}, ageMin: 0 });
    return listLibrary({ root: a, config: { dashboard: { spec_roots: [b] } } });
  };

  // R: FR-788
  it('gives each spec one of Needs you, Interview running, Approved, Closed, Archived', () => {
    const st = Object.fromEntries(build().specs.map((s) => [s.title, s.status]));
    expect(st).toEqual({ 'needs older': 'needs-you', 'needs newer': 'needs-you', 'agent running': 'interview-running', 'approved one': 'approved', 'closed older': 'closed', 'closed newer': 'closed', 'archived one': 'archived' });
    expect(Object.fromEntries(build().specs.map((s) => [s.title, s.statusLabel]))).toMatchObject({ 'needs newer': expect.stringMatching(/^Needs you/), 'agent running': 'Interview running', 'approved one': 'Approved', 'closed older': 'Closed', 'archived one': 'Archived' });
  });

  // R: FR-788
  it('orders Needs you, Interview running, Approved (newest change first in each), then Closed (newest close first), then Archived', () => {
    expect(names(build())).toEqual(['needs newer', 'needs older', 'agent running', 'approved one', 'closed newer', 'closed older', 'archived one']);
  });

  // R: FR-788
  it('counts live, closed and archived for the filters', () => {
    expect(build().counts).toEqual({ live: 4, closed: 2, archived: 1 });
  });

  // R: FR-788
  it('each row carries title, answered of total, stakes, last change and ticket progress where there is one', () => {
    const a = tmpRoot();
    makeSpec(a, { idea: 'with tickets', tasks: 5, ageMin: 30 });
    makeSpec(a, { idea: 'no tickets', tasks: 0, approved: false });
    const [w, n] = ['with tickets', 'no tickets'].map((t) => listLibrary({ root: a, config: {} }).specs.find((s) => s.title === t));
    expect(w).toMatchObject({ stakes: 'internal', stakesLabel: 'Internal', tickets: { total: 5, done: null } });
    expect(typeof w.answered).toBe('number'); expect(w.total).toBeGreaterThan(5);
    expect(Math.abs(Date.parse(w.lastChange) - (Date.now() - 30 * 60000))).toBeLessThan(120000);
    expect(n.tickets).toBeNull();
    expect(n.stakes).toBe('internal');
  });

  // R: FR-788
  it('a closed row carries who closed it and when, and the goal for its summary', () => {
    const a = tmpRoot();
    makeSpec(a, { idea: 'done thing', closed: { at: '2026-12-12T10:00:00.000Z' } });
    const s = listLibrary({ root: a, config: {} }).specs[0];
    expect(s.closed).toMatchObject({ by: 'human', name: 'Eric', at: '2026-12-12T10:00:00.000Z' });
    expect(s.summary).toBe(GOAL);
  });
});
