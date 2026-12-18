import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { mkdtempSync, rmSync, readFileSync, readdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { main } from '../src/discover/spec-cli.mjs';
import { FakeModel } from '../src/discover/model.mjs';
import { v2Questions, approvalBlockers, applyAnswer, OwnershipError } from '../src/discover/v2.mjs';
import { SCRIPT, IDEA } from './fixtures/v2-scenario.mjs';

// T-1402 (spec 015 FR-1402, FR-1407): the level is a person's call, and approval waits for it. Red first.
const ONE = { components: [{ id: 'portal', label: 'customer portal', kind: 'screen', new: true }, { id: 'api', label: 'orders api', kind: 'service' }], edges: [['portal', 'api']] };
const LEVEL = 'shape:portal:screen:level';

let root;
beforeEach(() => { root = mkdtempSync(join(tmpdir(), 'lvl-')); });
afterEach(() => { rmSync(root, { recursive: true, force: true }); });
async function spec(args, model) {
  const out = [];
  const code = await main(['--root', root, ...args], { cwd: root, env: {}, model, out: (s) => out.push(s), err: (s) => out.push(s) });
  return { code, text: out.join('\n') };
}
const dir = () => join(root, 'specs', readdirSync(join(root, 'specs'))[0]);
const state = () => JSON.parse(readFileSync(join(dir(), 'state.json'), 'utf8'));
const mk = () => new FakeModel({ ...SCRIPT, 'arch-draft': ONE });

describe('approval waits for the level of every new screen (FR-1407)', () => {
  // R: FR-1407
  it('a blocker names the screen and the level while the level is open', async () => {
    const m = mk();
    await spec(['start', IDEA, '--stakes', 'customer'], m);
    for (const i of ['users', 'actions', 'signoff']) await spec(['answer', `shape:portal:screen:${i}`, 'R'], m);
    const b = approvalBlockers(state()).filter((x) => /customer portal/.test(x));
    expect(b).toEqual(['box "customer portal" (screen) has 1 open checklist item: level']);
    const r = await spec(['approve', '--by', 'Eric'], m);
    expect(r.code).not.toBe(0);
    expect(r.text).toMatch(/box "customer portal" \(screen\) has 1 open checklist item: level/);
  });

  // R: FR-1407
  it('the blocker clears once the level is answered', async () => {
    const m = mk();
    await spec(['start', IDEA, '--stakes', 'customer'], m);
    for (const i of ['users', 'actions', 'signoff', 'level']) await spec(['answer', `shape:portal:screen:${i}`, 'R'], m);
    expect(approvalBlockers(state()).filter((x) => /customer portal/.test(x))).toEqual([]);
  });
});

describe('the level is human-owned (FR-1402)', () => {
  // R: FR-1402
  it('--by agent on the level is refused through the command line, and nothing is stored', async () => {
    const m = mk();
    await spec(['start', IDEA, '--stakes', 'customer'], m);
    const r = await spec(['answer', LEVEL, 'B', '--by', 'agent', '--evidence', 'https://example.com/e/x a level'], m);
    expect(r.code).not.toBe(0);
    expect(r.text).toMatch(/human/i);
    expect(LEVEL in state().answers).toBe(false);
  });

  // R: FR-1402
  it('is owned by a person in the question list, and applyAnswer refuses an agent answer for it', async () => {
    await spec(['start', IDEA, '--stakes', 'customer'], mk());
    const st = state();
    expect(v2Questions(st).find((q) => q.id === LEVEL).owner).toBe('human');
    expect(() => applyAnswer(st, LEVEL, 'B', { by: 'agent', evidence: ['https://example.com/e/x a level'] })).toThrow(OwnershipError);
  });
});
