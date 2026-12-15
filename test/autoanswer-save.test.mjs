import { describe, it, expect } from 'vitest';
import { mkdtempSync, readFileSync, readdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { startSpec, autoAnswer } from '../src/discover/v2.mjs';
import { FakeModel } from '../src/discover/model.mjs';
import { main } from '../src/discover/spec-cli.mjs';

const idea = 'Add a refund button to the shop admin so staff can refund an order';
const answeredCount = (st) => Object.keys(st.answers).length;

describe('state is saved after every agent step (FR-704)', () => {
  // R: FR-704
  it('autoAnswer hands the state to save after each answer, in order', async () => {
    const seen = [];
    const model = new FakeModel({ options: () => null, 'judgment-answer': () => ({ choice: 'A', rationale: 'r' }) });
    const r = await autoAnswer(startSpec({ idea, answerMode: 'agent' }), model, { maxCalls: 12 }, { save: (st) => seen.push(answeredCount(st)) });
    expect(seen.length).toBeGreaterThan(3);
    for (let i = 1; i < seen.length; i++) expect(seen[i]).toBeGreaterThanOrEqual(seen[i - 1]);
    expect(seen.at(-1)).toBeGreaterThanOrEqual(answeredCount(r.state) - 1);
    expect(new Set(seen).size).toBeGreaterThan(3);
  });

  // R: FR-704
  it('a crash part-way through the CLI run loses nothing already answered', async () => {
    const root = mkdtempSync(join(tmpdir(), 'sv-'));
    let n = 0;
    const model = new FakeModel({
      options: () => null,
      'judgment-answer': () => { n++; if (n === 4) return { get choice() { throw new Error('boom'); }, rationale: 'r' }; return { choice: 'A', rationale: 'r' }; },
    });
    const out = [];
    const code = await main(['--root', root, 'start', idea, '--mode', 'agent'], { cwd: root, env: {}, model, out: (x) => out.push(x), err: (x) => out.push(x) });
    expect(code).not.toBe(0);
    expect(out.join('\n')).toMatch(/boom/);
    const dir = join(root, 'specs', readdirSync(join(root, 'specs'))[0]);
    const st = JSON.parse(readFileSync(join(dir, 'state.json'), 'utf8'));
    expect(answeredCount(st)).toBe(3);
    expect(readFileSync(join(dir, 'spec.md'), 'utf8')).toMatch(/answered by agent \(judgment\)/);
  });
});
