import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { mkdtempSync, rmSync, readFileSync, readdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { startSpec, runAmbition, runCompare, decideItem } from '../src/discover/v2.mjs';
import { FakeModel } from '../src/discover/model.mjs';
import { main } from '../src/discover/spec-cli.mjs';
import { IDEA } from './fixtures/v2-scenario.mjs';

const idea = 'Tidy the notes for the build script in our small repo please';
const first = ['a1', 'a2', 'a3', 'a4', 'a5'];
const second = ['a1', 'b1', 'b2'];
const cmp1 = { products: [{ name: 'X', gaps: ['x1', 'x2'] }, { name: 'Y', gaps: ['y1'] }] };
const cmp2 = { products: [{ name: 'X', gaps: ['x1', 'x3'] }, { name: 'Z', gaps: ['z1'] }, { name: 'W', gaps: ['w1'] }] };

describe('a re-run never drops a decided item (FR-609)', () => {
  // R: FR-609
  it('ambition run again appends new proposals, keeps every item in place and ignores repeats', async () => {
    let s = await runAmbition(startSpec({ idea }), new FakeModel({ ambition: { proposals: first } }));
    s = decideItem(s, 'ambition', 1, 'accepted', 'yes');
    s = decideItem(s, 'ambition', 2, 'rejected', 'no');
    const before = JSON.stringify(s.ambition.items);
    const again = await runAmbition(s, new FakeModel({ ambition: { proposals: second } }));
    expect(JSON.stringify(again.ambition.items.slice(0, 5))).toBe(before);
    expect(again.ambition.items.map((i) => i.text)).toEqual([...first, 'b1', 'b2']);
    expect(again.ambition.items[0]).toMatchObject({ decision: 'accepted', why: 'yes' });
    expect(again.ambition.items[5]).toMatchObject({ decision: null, by: 'model' });
  });

  // R: FR-609
  it('a skipped or failed ambition re-run leaves a recorded record untouched', async () => {
    let s = await runAmbition(startSpec({ idea }), new FakeModel({ ambition: { proposals: first } }));
    s = decideItem(s, 'ambition', 1, 'accepted', 'yes');
    const skipped = await runAmbition(s, null);
    expect(skipped.ambition).toEqual(s.ambition);
    const failed = await runAmbition(s, new FakeModel({}));
    expect(failed.ambition).toEqual(s.ambition);
    expect(failed.log.at(-1).ev).toBe('ambition-failed');
  });

  // R: FR-609
  it('compare run again keeps decided gaps, adds new gaps, and never names more than three products', async () => {
    let s = await runCompare(startSpec({ idea }), new FakeModel({ compare: cmp1 }));
    s = decideItem(s, 'compare', 1, 'accepted', 'yes');
    s = decideItem(s, 'compare', 3, 'rejected', 'no');
    const before = JSON.stringify(s.compare.items);
    const again = await runCompare(s, new FakeModel({ compare: cmp2 }));
    expect(JSON.stringify(again.compare.items.slice(0, 3))).toBe(before);
    expect(again.compare.items.map((i) => `${i.product}:${i.gap}`)).toEqual(['X:x1', 'X:x2', 'Y:y1', 'X:x3', 'Z:z1']);
    expect(again.compare.products.map((p) => p.name)).toEqual(['X', 'Y', 'Z']);
    const skipped = await runCompare(s, null);
    expect(skipped.compare).toEqual(s.compare);
  });
});

describe('through the CLI, as human and as agent (FR-609)', () => {
  let root;
  beforeEach(() => { root = mkdtempSync(join(tmpdir(), 'spec-rerun-')); });
  afterEach(() => { rmSync(root, { recursive: true, force: true }); });
  const stateOf = () => JSON.parse(readFileSync(join(root, 'specs', readdirSync(join(root, 'specs'))[0], 'state.json'), 'utf8'));

  for (const who of ['human', 'agent']) {
    // R: FR-609
    it(`${who}: decisions survive ambition run and compare run again`, async () => {
      let n = 0;
      const model = new FakeModel({
        ambition: () => ({ proposals: n++ === 0 ? first : second }),
        compare: () => ({ products: n++ < 3 ? cmp1.products : cmp2.products }),
      });
      const run = (argv) => main(['--root', root, ...argv], { cwd: root, env: {}, model, ...(who === 'agent' ? { forcedBy: 'agent' } : {}), out() {}, err() {} });
      const human = (argv) => main(['--root', root, ...argv], { cwd: root, env: {}, model, out() {}, err() {} });
      await human(['start', IDEA, '--mode', 'evidence']);
      await run(['ambition', 'run']);
      await human(['ambition', 'decide', '1', 'accepted', 'owner agreed']);
      await run(['compare', 'run']);
      await human(['compare', 'decide', '1', 'rejected', 'owner says no']);
      await run(['ambition', 'run']);
      await run(['compare', 'run']);
      const st = stateOf();
      expect(st.ambition.items[0]).toMatchObject({ text: 'a1', decision: 'accepted', why: 'owner agreed' });
      expect(st.ambition.items.length).toBe(7);
      expect(st.compare.items[0]).toMatchObject({ decision: 'rejected', why: 'owner says no' });
    });
  }
});
