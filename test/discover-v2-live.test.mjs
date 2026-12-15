import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { mkdtempSync, rmSync, readFileSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { startSpec, applyAnswer, approvalBlockers, estimateFloor, setTier, effectiveTier } from '../src/discover/v2.mjs';
import { createSpecDir, loadState, saveState, recordAnswer } from '../src/discover/store.mjs';

let root;
beforeEach(() => { root = mkdtempSync(join(tmpdir(), 'spec-v2-')); });
afterEach(() => { rmSync(root, { recursive: true, force: true }); });

const idea = 'Add a refund button to the shop admin so staff can refund an order';

describe('live spec (FR-606)', () => {
  // R: FR-606
  it('writes the spec file as each answer lands, not at the end', () => {
    const { dir } = createSpecDir(root, idea);
    saveState(dir, startSpec({ idea }));
    expect(existsSync(join(dir, 'spec.md'))).toBe(true);
    recordAnswer(dir, 'fullScope', 'D: staff refund whole or partial orders from the admin, with an audit trail and customer email');
    const spec1 = readFileSync(join(dir, 'spec.md'), 'utf8');
    expect(spec1).toMatch(/partial orders from the admin/);
    expect(spec1).toMatch(/DRAFT/);
    recordAnswer(dir, 'f-money', 'C');
    const spec2 = readFileSync(join(dir, 'spec.md'), 'utf8');
    expect(spec2).toMatch(/moves, charges or changes money/i);
    expect(spec2.length).toBeGreaterThan(spec1.length);
    expect(readFileSync(join(dir, 'question-log.md'), 'utf8')).toMatch(/f-money/);
    expect(loadState(dir).answers['f-money']).toBeDefined();
  });

  // R: FR-606
  it('an answer that opens new ground spawns a follow-up that blocks approval until answered; a closed answer spawns none', () => {
    let s = startSpec({ idea });
    s = applyAnswer(s, 'f-data', 'A');
    expect(s.pendingFollowUps).toHaveLength(0);
    s = applyAnswer(s, 'f-money', 'C');
    expect(s.pendingFollowUps.map((f) => f.id)).toEqual(['money-detail']);
    expect(approvalBlockers(s).join('\n')).toMatch(/unanswered: money-detail/);
    s = applyAnswer(s, 'money-detail', 'D: refunds up to the original charge, a manager approves anything over 200, and a kill switch env var disables the endpoint');
    expect(approvalBlockers(s).join('\n')).not.toMatch(/money-detail/);
  });
});

describe('floor and tiers (FR-607)', () => {
  // R: FR-607
  it('payments cannot finish as a paragraph', () => {
    const s = startSpec({ idea });
    expect(estimateFloor(s).tier).toBe('full');
    expect(estimateFloor(s).reasons.join(' ')).toMatch(/money/i);
  });

  // R: FR-607
  it('a one-line internal fix has floor none; user-visible work lifts it to paragraph', () => {
    let s = startSpec({ idea: 'Fix the typo in the footer' });
    expect(estimateFloor(s).tier).toBe('none');
    s = applyAnswer(s, 'f-eyes', 'B');
    expect(estimateFloor(s).tier).toBe('paragraph');
  });

  // R: FR-607
  it('money, sensitive data, irreversibility and breadth each lift the floor', () => {
    let s = startSpec({ idea: 'Rename a variable in the build script and nothing else here' });
    s = applyAnswer(s, 'f-data', 'C');
    expect(estimateFloor(s).tier).toBe('full');
    s = startSpec({ idea: 'Tidy the notes for the build script in our small repo please' });
    s = applyAnswer(s, 'f-failure', 'C');
    expect(estimateFloor(s).tier).toBe('full');
    s = startSpec({ idea: 'Tidy the notes for the build script in our small repo please' });
    s = applyAnswer(s, 'f-env', 'D: the shop, the warehouse system, the email service and the admin');
    expect(estimateFloor(s).tier).toBe('full');
  });

  // R: FR-607
  it('bumping up is free; going below the floor needs a written reason', () => {
    let s = startSpec({ idea });
    expect(effectiveTier(s)).toBe('full');
    s = setTier(s, 'full');
    expect(approvalBlockers(s).join('\n')).not.toMatch(/below the floor/);
    s = setTier(s, 'paragraph');
    expect(approvalBlockers(s).join('\n')).toMatch(/below the floor.*written reason/i);
    s = setTier(s, 'paragraph', 'Owner confirmed the refund endpoint already exists; this only adds a button.');
    expect(approvalBlockers(s).join('\n')).not.toMatch(/below the floor/);
    const low = startSpec({ idea: 'Fix the typo in the footer' });
    expect(approvalBlockers(setTier(low, 'full')).join('\n')).not.toMatch(/below the floor/);
  });

  // R: FR-607
  it('rejects an unknown tier', () => {
    expect(() => setTier(startSpec({ idea }), 'huge')).toThrow(/tier/);
  });
});
