import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { rmSync, writeFileSync, readFileSync, existsSync, mkdirSync, realpathSync, readdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { startLinear } from './helpers/linear-standin.mjs';
import { findSecrets } from './helpers/secrets.mjs';
import { ConnectionStore } from '../src/connectors/store.mjs';
import { connectLinear } from '../src/connectors/linear-oauth.mjs';
import { main } from '../src/discover/spec-cli.mjs';
import { standIn, install, goodFolder, snapshot } from './helpers/install-fixture.mjs';

let L; let dir; let state; let env; let store;
beforeEach(async () => {
  L = await startLinear();
  dir = realpathSync(await import('node:fs').then((fs) => fs.mkdtempSync(join(tmpdir(), 'unc-root-'))));
  state = realpathSync(await import('node:fs').then((fs) => fs.mkdtempSync(join(tmpdir(), 'unc-state-'))));
  env = { ...process.env, XDG_STATE_HOME: state, SPEC_CONNECTOR_KEY: 'uninstall-test-key' };
  goodFolder(dir);
  expect((await install([], { cwd: dir })).code).toBe(0);
  store = new ConnectionStore({ root: dir, env });
  await connectLinear({ store, config: {}, env, endpoints: L.endpoints, port: 0, openUrl: async (u) => { await fetch(L.authorize(u)); } });
});
afterEach(async () => { await L.close(); rmSync(dir, { recursive: true, force: true }); rmSync(state, { recursive: true, force: true }); });

const run = async (flags = ['--yes'], { exec = standIn(), fetch: f } = {}) => {
  const out = []; let fetched = 0;
  const realFetch = globalThis.fetch; globalThis.fetch = (...a) => { fetched++; return realFetch(...a); };
  let code;
  try { code = await main(['uninstall', ...flags], { cwd: dir, env, out: (s) => out.push(String(s)), err: (s) => out.push(String(s)), checkExec: exec, ask: async () => 'y' }); } finally { globalThis.fetch = realFetch; }
  return { code, text: out.join('\n'), fetched };
};

describe('the uninstall leaves the stored connections alone and says how to remove them (spec 012 FR-1217)', () => {
  // R: FR-1217
  it('lists the stored connections and prints the three commands, and does not touch them', async () => {
    const rec = store.read('linear');
    const before = readdirSync(store.dir).sort();
    const r = await run();
    expect(r.code).toBe(0);
    expect(r.text).toMatch(/linear: connected/);
    for (const c of ['spec connect revoke linear', 'spec connect revoke github', 'spec connect reset all']) expect(r.text).toContain(c);
    expect(readdirSync(store.dir).sort()).toEqual(before);
    expect(store.read('linear').accessToken).toBe(rec.accessToken);
    expect(r.fetched).toBe(0); // it never reaches the network to revoke
  });
  // R: FR-1217
  it('with --connections it runs the local reset all, which needs no network, logs it, and still says a revoke needs the network', async () => {
    const r = await run(['--yes', '--connections']);
    expect(r.code).toBe(0);
    expect(r.text).toMatch(/Deleted every stored connection and the connection key on this machine/);
    expect(readdirSync(store.dir).filter((n) => /\.enc$|^key$/.test(n))).toEqual([]);
    expect(readFileSync(join(store.dir, 'connections.log'), 'utf8')).toMatch(/reset all/);
    expect(r.text).toMatch(/spec connect revoke linear/);
    expect(r.fetched).toBe(0);
  });
  // R: FR-1217
  it('a dry run lists them and resets nothing, even with --connections; a no to the question resets nothing either', async () => {
    const before = readdirSync(store.dir).sort();
    const dry = await run(['--dry-run', '--connections']);
    expect(dry.text).toMatch(/would delete every stored connection/i);
    expect(readdirSync(store.dir).sort()).toEqual(before);
    const out = [];
    await main(['uninstall', '--connections'], { cwd: dir, env, out: (s) => out.push(s), err: (s) => out.push(s), checkExec: standIn(), ask: async () => 'n' });
    expect(readdirSync(store.dir).sort()).toEqual(before);
  });
  // R: FR-1217
  it('prints no token, refresh token or key, and says so plainly when there is nothing stored', async () => {
    const rec = store.read('linear');
    const r = await run();
    for (const s of [rec.accessToken, rec.refreshToken, 'uninstall-test-key']) expect(r.text).not.toContain(s);
    store.removeAll();
    const again = await (async () => { rmSync(join(dir, '.spec-install.json'), { force: true }); return run(['--yes']); })();
    expect(again.text).not.toMatch(/linear: connected/);
  });
});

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
