import { describe, it, expect } from 'vitest';
import { readFileSync, readdirSync, existsSync } from 'node:fs';
import { join } from 'node:path';
import { applyAnswer, skipQuestion, approve } from '../src/discover/v2.mjs';
import { loadState, saveState } from '../src/discover/store.mjs';
import { recordVersion, undo } from '../src/discover/versions.mjs';
import { setKind, syncShapes } from '../src/discover/shapes.mjs';
import { decideCut } from '../src/discover/plain.mjs';
import { chatTurn } from '../src/discover/chat.mjs';
import { setStakes } from '../src/discover/stakes.mjs';
import { closeSpec, reopenSpec, archiveSpec, unarchiveSpec } from '../src/discover/lifecycle.mjs';
import { tmpRoot, makeSpec, treeHash } from './helpers/close-fixture.mjs';

// Spec 008: the closed state in the engine. Red first: none of this exists on main.
const AT = '2026-12-17T10:00:00.000Z';
const person = { by: 'human', name: 'Eric', at: AT };

describe('closing a spec (FR-780)', () => {
  // R: FR-780
  it('is refused unless the spec is approved', () => {
    const { dir } = makeSpec(tmpRoot(), { approved: false });
    expect(() => closeSpec(loadState(dir), dir, person)).toThrow(/approved/i);
  });

  // R: FR-780
  it('is refused when the approved spec has no tickets yet, naming what is missing', () => {
    const { dir } = makeSpec(tmpRoot(), { tasks: 0 });
    expect(() => closeSpec(loadState(dir), dir, person)).toThrow(/tickets/i);
  });

  // R: FR-780
  it('records who closed it, when, and how many tickets it had', () => {
    const { dir } = makeSpec(tmpRoot(), { tasks: 4 });
    const st = closeSpec(loadState(dir), dir, person);
    expect(st.closed).toEqual({ by: 'human', name: 'Eric', at: AT, tickets: 4 });
    expect(st.log.at(-1)).toMatchObject({ ev: 'closed', by: 'human', name: 'Eric', at: AT });
  });

  // R: FR-780
  it('a person must give a name', () => {
    const { dir } = makeSpec(tmpRoot());
    expect(() => closeSpec(loadState(dir), dir, { by: 'human', name: '', at: AT })).toThrow(/name/i);
  });

  // R: FR-780
  it('closing a closed spec is refused', () => {
    const { dir } = makeSpec(tmpRoot());
    const st = closeSpec(loadState(dir), dir, person);
    expect(() => closeSpec(st, dir, person)).toThrow(/already closed/i);
  });
});

describe('who closed it is recorded as agent or person (FR-784)', () => {
  // R: FR-784
  it('the agent may not close outside answer_mode agent', () => {
    const { dir } = makeSpec(tmpRoot());
    expect(() => closeSpec(loadState(dir), dir, { by: 'agent', name: null, at: AT })).toThrow(/agent may not close/i);
  });

  // R: FR-784
  it('in answer_mode agent the agent closes, and it is recorded as the agent', () => {
    const { dir } = makeSpec(tmpRoot(), { mode: 'agent' });
    const st = closeSpec(loadState(dir), dir, { by: 'agent', name: null, at: AT });
    expect(st.closed).toMatchObject({ by: 'agent', name: null });
    expect(st.log.at(-1)).toMatchObject({ ev: 'closed', by: 'agent' });
  });

  // R: FR-784
  it('lead mode keeps closing for a person', () => {
    const { dir } = makeSpec(tmpRoot(), { mode: 'lead' });
    expect(() => closeSpec(loadState(dir), dir, { by: 'agent', name: null, at: AT })).toThrow(/agent may not close/i);
    expect(closeSpec(loadState(dir), dir, person).closed.by).toBe('human');
  });

  // R: FR-784
  it('archive records who did it, person or agent', () => {
    const { dir } = makeSpec(tmpRoot());
    const a = archiveSpec(loadState(dir), { by: 'agent', name: null, at: AT });
    expect(a.archived).toEqual({ by: 'agent', name: null, at: AT });
    expect(a.log.at(-1)).toMatchObject({ ev: 'archived', by: 'agent' });
    const b = archiveSpec(loadState(dir), person);
    expect(b.archived).toMatchObject({ by: 'human', name: 'Eric' });
  });
});

describe('a closed spec is locked (FR-781)', () => {
  const closed = () => { const s = makeSpec(tmpRoot()); const st = closeSpec(loadState(s.dir), s.dir, person); saveState(s.dir, st); recordVersion(s.dir, { by: 'Eric', trigger: 'closed' }); return { ...s, st }; };

  // R: FR-781
  it('an answer is refused with a message that says closed, by whom and when', () => {
    const { st } = closed();
    expect(() => applyAnswer(st, 'goal', 'something else', { by: 'human' })).toThrow(/closed by Eric on 2026-12-17.*reopen/is);
  });

  // R: FR-781
  it('an agent answer is refused too', () => {
    const { st } = closed();
    expect(() => applyAnswer(st, 'goal', 'x', { by: 'agent', evidence: ['#12'] })).toThrow(/closed/i);
  });

  // R: FR-781
  it('skip, kind, stakes, cut, tier and approval are refused', () => {
    const { st } = closed();
    expect(() => skipQuestion(st, 'goal')).toThrow(/closed/i);
    expect(() => setKind(syncShapes(st, [{ id: 'web', label: 'web', kind: 'service' }]), 'web', 'agent')).toThrow(/closed/i);
    expect(() => setStakes(st, 'customer')).toThrow(/closed/i);
    expect(() => decideCut({ ...st, proportionality: { cuts: [{ id: 'cut-1', what: 'x', why: 'y' }] } }, 'cut-1', 'accept')).toThrow(/closed/i);
    expect(approve(st, 'Eric')).toMatchObject({ approved: false, blockers: [expect.stringMatching(/closed/i)] });
  });

  // R: FR-781
  it('a chat message is refused', async () => {
    const { st } = closed();
    await expect(chatTurn(st, { text: 'hello', from: 'human', who: 'Eric', model: null, budget: {}, dir: null })).rejects.toThrow(/closed/i);
  });

  // R: FR-781
  it('undo can never open a closed spec', () => {
    const { dir } = closed();
    expect(() => undo(dir, { to: 1, by: 'Eric', save: (s) => saveState(dir, s) })).toThrow(/closed/i);
    expect(loadState(dir).closed).not.toBeNull();
  });

  // R: FR-781
  it('an open spec still answers (the lock is only for closed specs)', () => {
    const { dir } = makeSpec(tmpRoot());
    expect(applyAnswer(loadState(dir), 'goal', 'a new goal', { by: 'human' }).answers.goal).toBe('a new goal');
  });
});

describe('reopening makes a new version (FR-782)', () => {
  // R: FR-782
  it('creates <name>-v2 with the same state, unlocked, pointing back; the closed folder is byte for byte untouched', () => {
    const root = tmpRoot();
    const { dir, name } = makeSpec(root);
    saveState(dir, closeSpec(loadState(dir), dir, person));
    recordVersion(dir, { by: 'Eric', trigger: 'closed' });
    const before = treeHash(dir);
    const r = reopenSpec(dir, { by: 'human', name: 'Priya', at: '2026-12-18T09:00:00.000Z' });
    expect(r.name).toBe(`${name}-v2`);
    expect(r.dir).toBe(join(root, 'specs', `${name}-v2`));
    expect(treeHash(dir)).toBe(before);
    const a = loadState(dir); const b = loadState(r.dir);
    expect(b.closed).toBeNull();
    expect(b.answers).toEqual(a.answers);
    expect(b.idea).toBe(a.idea);
    expect(b.approved).toBe(a.approved);
    expect(b.version).toBe(2);
    expect(b.reopenedFrom).toBe(name);
    expect(b.log.at(-1)).toMatchObject({ ev: 'reopened', by: 'human', name: 'Priya', from: name });
    expect(existsSync(join(r.dir, 'plan.json'))).toBe(true);
    expect(readdirSync(join(r.dir, 'versions')).length).toBe(1); // its own history starts fresh
    expect(applyAnswer(b, 'goal', 'changed in v2', { by: 'human' }).answers.goal).toBe('changed in v2');
  });

  // R: FR-782
  it('reopening again takes the next free number', () => {
    const root = tmpRoot();
    const { dir, name } = makeSpec(root);
    saveState(dir, closeSpec(loadState(dir), dir, person));
    expect(reopenSpec(dir, person).name).toBe(`${name}-v2`);
    expect(reopenSpec(dir, person).name).toBe(`${name}-v3`);
  });

  // R: FR-782
  it('a spec that is not closed cannot be reopened', () => {
    const { dir } = makeSpec(tmpRoot());
    expect(() => reopenSpec(dir, person)).toThrow(/not closed/i);
  });

  // R: FR-782, FR-784
  it('the agent may reopen only in answer_mode agent', () => {
    const a = makeSpec(tmpRoot());
    saveState(a.dir, closeSpec(loadState(a.dir), a.dir, person));
    expect(() => reopenSpec(a.dir, { by: 'agent', name: null, at: AT })).toThrow(/agent may not reopen/i);
    const b = makeSpec(tmpRoot(), { mode: 'agent' });
    saveState(b.dir, closeSpec(loadState(b.dir), b.dir, { by: 'agent', name: null, at: AT }));
    expect(loadState(reopenSpec(b.dir, { by: 'agent', name: null, at: AT }).dir).log.at(-1)).toMatchObject({ ev: 'reopened', by: 'agent' });
  });
});

describe('archive (FR-783)', () => {
  // R: FR-783
  it('archive sets the flag, unarchive clears it, both are logged', () => {
    const { dir } = makeSpec(tmpRoot());
    const a = archiveSpec(loadState(dir), person);
    expect(a.archived).toMatchObject({ by: 'human', name: 'Eric' });
    const u = unarchiveSpec(a, { by: 'human', name: 'Eric', at: AT });
    expect(u.archived).toBeNull();
    expect(u.log.map((l) => l.ev).slice(-2)).toEqual(['archived', 'unarchived']);
  });

  // R: FR-783
  it('archiving an archived spec, or unarchiving a spec that is not, is refused', () => {
    const { dir } = makeSpec(tmpRoot());
    expect(() => unarchiveSpec(loadState(dir), person)).toThrow(/not archived/i);
    expect(() => archiveSpec(archiveSpec(loadState(dir), person), person)).toThrow(/already archived/i);
  });

  // R: FR-783
  it('an archived closed spec stays closed and locked', () => {
    const { dir } = makeSpec(tmpRoot());
    const st = archiveSpec(closeSpec(loadState(dir), dir, person), person);
    expect(st.closed).not.toBeNull();
    expect(() => applyAnswer(st, 'goal', 'x', { by: 'human' })).toThrow(/closed/i);
  });
});
