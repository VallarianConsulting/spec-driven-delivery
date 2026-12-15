import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { mkdtempSync, rmSync, readFileSync, writeFileSync, readdirSync, mkdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { main } from '../src/discover/spec-cli.mjs';
import { saveState } from '../src/discover/store.mjs';
import { SCRIPT } from './fixtures/v2-scenario.mjs';
import { PLAN, planModel, approvedSpec, challengeScript } from './fixtures/v2-plan.mjs';
import { STACK_QUESTIONS } from '../src/discover/stack.mjs';

let root, lines;
beforeEach(() => { root = mkdtempSync(join(tmpdir(), 'spec-plan-cli-')); lines = []; });
afterEach(() => { rmSync(root, { recursive: true, force: true }); });

function fakeFile(script) {
  const f = join(root, 'fake.json');
  writeFileSync(f, JSON.stringify(script));
  return f;
}
const SCRIPT_OK = { ...SCRIPT, plan: PLAN, 'stack-challenge': { answers: STACK_QUESTIONS.map((q) => ({ q: q.key, answer: 'fine', decision: 'accept' })) } };

async function spec(args, env = { SPEC_FAKE_MODEL: fakeFile(SCRIPT_OK) }) {
  const out = [];
  const code = await main(['--root', root, ...args], { cwd: root, env, out: (s) => out.push(s), err: (s) => out.push(s) });
  return { code, text: out.join('\n') };
}
async function seed(approved = true) {
  const s = approved ? await approvedSpec() : (await import('./fixtures/v2-scenario.mjs')).completeSpec && (await (await import('./fixtures/v2-scenario.mjs')).completeSpec());
  const dir = join(root, 'specs', '001-refund');
  mkdirSync(dir, { recursive: true });
  saveState(dir, s);
  return dir;
}

describe('spec plan and stack verbs (FR-632)', () => {
  // R: FR-632
  it('plan on an unapproved spec exits 1 listing blockers and writes no plan file', async () => {
    const dir = await seed(false);
    const r = await spec(['plan']);
    expect(r.code).toBe(1);
    expect(r.text).toMatch(/not APPROVED/i);
    expect(readdirSync(dir)).not.toContain('plan.md');
  });

  // R: FR-632
  it('plan on an approved spec drafts, challenges to quiescence, writes the four files and exits 0', async () => {
    const dir = await seed();
    const r = await spec(['plan']);
    expect(r.code).toBe(0);
    expect(r.text).toMatch(/quiescent after 1 round/);
    expect(readdirSync(dir)).toEqual(expect.arrayContaining(['plan.md', 'plan.json', 'stack.json', 'diagram.mmd']));
    const st = await spec(['status']);
    expect(st.text).toMatch(/stack: .*plan FINAL/);
    expect((await spec(['stack', 'status'])).code).toBe(0);
  });

  // R: FR-632
  it('plan with no model configured exits 4 and says skipped loudly', async () => {
    await seed();
    const r = await spec(['plan'], {});
    expect(r.code).toBe(4);
    expect(r.text).toMatch(/skipped: no model configured/);
  });

  // R: FR-632
  it('a malformed model plan exits 1 with the defects and writes nothing', async () => {
    const dir = await seed();
    const bad = { ...SCRIPT_OK, plan: { ...PLAN, assumptions: [] } };
    const r = await spec(['plan'], { SPEC_FAKE_MODEL: fakeFile(bad) });
    expect(r.code).toBe(1);
    expect(r.text).toMatch(/assumptions/);
    expect(readdirSync(dir)).not.toContain('plan.json');
  });

  // R: FR-632
  it('max_stack_rounds from spec.config.json caps the loop; the capped run exits 5 and the blocker shows in status', async () => {
    await seed();
    writeFileSync(join(root, 'spec.config.json'), JSON.stringify({ max_stack_rounds: 2 }));
    let n = 0;
    const m = planModel({ challenge: (input) => ({ answers: STACK_QUESTIONS.map((q, i) => (i === 0 && input.component.id === 'mailer' ? { q: q.key, answer: 'again', decision: 'add-question', question: `Q ${++n}?` } : { q: q.key, answer: 'ok', decision: 'accept' })) }) });
    const out = [];
    const code = await main(['--root', root, 'plan'], { cwd: root, env: {}, model: m, out: (s) => out.push(s), err: (s) => out.push(s) });
    expect(code).toBe(5);
    expect(out.join('\n')).toMatch(/max_stack_rounds \(2\)/);
    const st = await spec(['status'], {});
    expect(st.text).toMatch(/max_stack_rounds/);
  });

  // R: FR-632
  it('stack resolve needs a reason and --by', async () => {
    await seed();
    await spec(['plan']);
    expect((await spec(['stack', 'resolve'])).code).toBe(2);
  });
});

describe('docs (FR-633)', () => {
  // R: FR-633
  it('README and the usage text document spec plan, the stack verbs, the files and the challenge loop', async () => {
    const readme = readFileSync(new URL('../README.md', import.meta.url), 'utf8');
    for (const w of ['spec plan', 'spec stack', 'plan.md', 'stack.json', 'diagram.mmd', 'max_stack_rounds', 'quiescence']) expect(readme).toContain(w);
    const r = await spec(['bogus']);
    expect(r.text).toMatch(/plan/);
    expect(r.text).toMatch(/stack/);
  });
});
