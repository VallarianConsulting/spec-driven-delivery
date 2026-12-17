import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { rmSync, writeFileSync, realpathSync, readdirSync, mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { startLinear } from './helpers/linear-standin.mjs';
import { ConnectionStore } from '../src/connectors/store.mjs';
import { connectLinear } from '../src/connectors/linear-oauth.mjs';
import { main } from '../src/discover/spec-cli.mjs';
import { standIn, install, goodFolder, snapshot } from './helpers/install-fixture.mjs';

// Spec 012 FR-1218: an install from before the record existed (or a record that was deleted). The uninstall names what it recognises by exact
// equality with the current templates, removes nothing, and says how to reset the connections by hand.
let L; let dir; let state; let env; let store;
beforeEach(async () => {
  L = await startLinear();
  dir = realpathSync(mkdtempSync(join(tmpdir(), 'unr-root-')));
  state = realpathSync(mkdtempSync(join(tmpdir(), 'unr-state-')));
  env = { ...process.env, XDG_STATE_HOME: state, SPEC_CONNECTOR_KEY: 'uninstall-test-key' };
  goodFolder(dir);
  expect((await install([], { cwd: dir })).code).toBe(0);
  store = new ConnectionStore({ root: dir, env });
  await connectLinear({ store, config: {}, env, endpoints: L.endpoints, port: 0, openUrl: async (u) => { await fetch(L.authorize(u)); } });
});
afterEach(async () => { await L.close(); rmSync(dir, { recursive: true, force: true }); rmSync(state, { recursive: true, force: true }); });

const run = async (flags = ['--yes']) => {
  const out = [];
  const code = await main(['uninstall', ...flags], { cwd: dir, env, out: (s) => out.push(String(s)), err: (s) => out.push(String(s)), checkExec: standIn(), ask: async () => 'y' });
  return { code, text: out.join('\n') };
};

describe('an install with no record (spec 012 FR-1218)', () => {
  const noRecord = () => rmSync(join(dir, '.spec-install.json'));
  // R: FR-1218
  it('says there is no record, lists the files it recognises by exact equality with the current templates, removes nothing and prints the same list as the plan', async () => {
    writeFileSync(join(dir, 'docs/spec-model.md'), 'edited: no longer the template');
    noRecord();
    const before = snapshot(dir);
    const r = await run(['--yes', '--discard-edits']);
    expect(r.code).toBe(0);
    expect(r.text).toMatch(/no \.spec-install\.json/i);
    expect(r.text).toMatch(/nothing was removed/i);
    const listed = r.text.split('\n').filter((l) => /^by hand {2}/.test(l)).map((l) => l.split(/\s+/)[2]);
    expect(listed).toEqual(expect.arrayContaining(['spec.config.json', 'scripts/spec.mjs', '.mcp.json', 'docs/GUIDE.md', '.github/workflows/trace.yml']));
    expect(listed).not.toContain('docs/spec-model.md'); // edited: not recognised, so not offered
    expect(snapshot(dir)).toEqual(before);
  });
  // R: FR-1218
  it('a file that merely has the same name is not recognised', async () => {
    noRecord();
    writeFileSync(join(dir, 'scripts/spec.mjs'), 'console.log("mine")');
    const r = await run();
    expect(r.text.split('\n').filter((l) => /^by hand {2}/.test(l)).map((l) => l.split(/\s+/)[2])).not.toContain('scripts/spec.mjs');
  });
  // R: FR-1218
  it('--connections does not reset anything when there is no record: nothing is removed, and it says how to reset by hand', async () => {
    noRecord();
    const before = readdirSync(store.dir).sort();
    const r = await run(['--yes', '--connections']);
    expect(readdirSync(store.dir).sort()).toEqual(before);
    expect(r.text).toContain('spec connect reset all');
  });
});
