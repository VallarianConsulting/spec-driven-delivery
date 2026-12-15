import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { mkdtempSync, rmSync, readFileSync, writeFileSync, symlinkSync, mkdirSync, readdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { confine } from '../src/connector/server.mjs';
import { main } from '../src/discover/spec-cli.mjs';
import { saveState } from '../src/discover/store.mjs';
import { STACK_QUESTIONS } from '../src/discover/stack.mjs';
import { planModel, approvedSpec } from './fixtures/v2-plan.mjs';

let root, outside;
beforeEach(() => { root = mkdtempSync(join(tmpdir(), 'spec-nit-')); outside = mkdtempSync(join(tmpdir(), 'spec-out-')); });
afterEach(() => { rmSync(root, { recursive: true, force: true }); rmSync(outside, { recursive: true, force: true }); });

describe('stack resolve uses the one identity rule (FR-637)', () => {
  async function capped() {
    const dir = join(root, 'specs', '001-refund');
    mkdirSync(dir, { recursive: true });
    saveState(dir, await approvedSpec());
    writeFileSync(join(root, 'spec.config.json'), JSON.stringify({ max_stack_rounds: 1 }));
    let n = 0;
    const model = planModel({ challenge: (input) => ({ answers: STACK_QUESTIONS.map((q, i) => (i === 0 && input.component.id === 'mailer' ? { q: q.key, answer: 'again', decision: 'add-question', question: `Q ${++n}?` } : { q: q.key, answer: 'ok', decision: 'accept' })) }) });
    const out = [];
    const run = (argv, opts = {}) => main(['--root', root, ...argv], { cwd: root, env: {}, model, out: (s) => out.push(s), err: (s) => out.push(s), ...opts });
    expect(await run(['plan'])).toBe(5);
    return { dir, run, out };
  }

  // R: FR-637
  it('under the forced agent identity, outside agent mode, `stack resolve` is refused with the shared text and logged', async () => {
    const { dir, run, out } = await capped();
    const code = await run(['stack', 'resolve', '--by', 'Eric', '--reason', 'I looked'], { forcedBy: 'agent' });
    expect(code).toBe(1);
    expect(out.join('\n')).toMatch(/Refused: the agent may not stack resolve unless answer_mode is agent/);
    const st = JSON.parse(readFileSync(join(dir, 'state.json'), 'utf8'));
    expect(st.stack.blocker).toBeTruthy();
    expect(st.log.at(-1)).toMatchObject({ ev: 'refused', verb: 'stack resolve', by: 'agent' });
    // a human run resolves it
    expect(await run(['stack', 'resolve', '--by', 'Eric', '--reason', 'owner reviewed'])).toBe(0);
  });

  // R: FR-637
  it('stack.mjs carries no denylist of its own', () => {
    const src = readFileSync(new URL('../src/discover/stack.mjs', import.meta.url), 'utf8');
    expect(src).not.toMatch(/agent\|ai\|claude/i);
    expect(src).toMatch(/agentRefusal/);
  });
});

describe('connector confinement of dangling symlinks (FR-638)', () => {
  // R: FR-638
  it('refuses a dangling symlink inside the working directory, and still allows a plain missing path', () => {
    symlinkSync(join(outside, 'not-there'), join(root, 'dangling'));
    expect(() => confine(root, 'dangling')).toThrow(/outside|dangling|resolve/i);
    expect(() => confine(root, 'dangling/sub/dir')).toThrow(/outside|dangling|resolve/i);
    expect(confine(root, 'new/specs')).toBe(join(root, 'new/specs'));
    symlinkSync(outside, join(root, 'live'));
    expect(() => confine(root, 'live/x')).toThrow(/outside/);
  });
});

describe('README trust note (FR-639)', () => {
  // R: FR-639
  it('says the CLI trusts its caller and the connector is the only agent path', () => {
    const md = readFileSync(new URL('../README.md', import.meta.url), 'utf8');
    expect(md).toMatch(/CLI trusts its caller/);
    expect(md).toMatch(/spec approve/);
    expect(md).toMatch(/connector[^.]*forces[^.]*agent[^.]*only agent path/is);
  });
});
