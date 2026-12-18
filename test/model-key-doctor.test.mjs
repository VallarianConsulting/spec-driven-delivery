import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { mkdtempSync, rmSync, writeFileSync, realpathSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { main } from '../src/discover/spec-cli.mjs';
import { ConnectionStore } from '../src/connectors/store.mjs';
import { saveModelKey } from '../src/connectors/model-key.mjs';
import { standIn, install, goodFolder, snapshot } from './helpers/install-fixture.mjs';

const KEY = ['mk', 'doctor', 'key', 'three', 'beef'].join('-');
const ENVKEY = ['mk', 'doctor', 'env', 'four', 'cafe'].join('-');
let dir; let state; let env;
beforeEach(async () => { dir = realpathSync(mkdtempSync(join(tmpdir(), 'mkd-root-'))); state = realpathSync(mkdtempSync(join(tmpdir(), 'mkd-state-'))); env = { ...process.env, XDG_STATE_HOME: state }; delete env.ANTHROPIC_API_KEY; delete env.SPEC_FAKE_MODEL; goodFolder(dir); await install([], { cwd: dir }); });
afterEach(() => { rmSync(dir, { recursive: true, force: true }); rmSync(state, { recursive: true, force: true }); });
const doctor = async (e = env) => { const out = []; const code = await main(['doctor'], { cwd: dir, env: e, out: (s) => out.push(String(s)), err: (s) => out.push(String(s)), checkExec: standIn() }); return { code, text: out.join('\n'), lines: out.join('\n').split('\n') }; };
const modelLine = (r) => r.lines.filter((l) => /^model key:/.test(l));

describe('spec doctor says which key a model step uses, and never prints one (spec 014 FR-1305)', () => {
  // R: FR-1305
  it('says none when there is no key anywhere', async () => {
    const r = await doctor();
    expect(r.code).toBe(0);
    expect(modelLine(r)).toEqual(['model key: none (a model step is skipped; save one in the dashboard, or see docs/GUIDE.md, section 4)']);
  });
  // R: FR-1305
  it('says the saved key, by provider and the last four, when that is the one used', async () => {
    saveModelKey(new ConnectionStore({ root: dir, env }), { provider: 'openrouter', key: KEY, name: 'vendor/some-model' });
    const r = await doctor();
    expect(modelLine(r)).toEqual([`model key: the saved OpenRouter key (ends …${KEY.slice(-4)})`]);
    expect(r.text).not.toContain(KEY);
    expect(r.text).not.toContain(KEY.slice(0, -4));
  });
  // R: FR-1305
  it('shows the model it resolves to and whether the settings file\'s extra_body applies: for a saved key the saved name wins and extra_body is ignored', async () => {
    saveModelKey(new ConnectionStore({ root: dir, env }), { provider: 'openrouter', key: KEY, name: 'vendor/saved-model' });
    writeFileSync(join(dir, 'spec.config.json'), JSON.stringify({ model: { provider: 'openai-compatible', base_url: 'https://openrouter.ai/api/v1', name: 'repo/costly-model', extra_body: { provider: { order: ['x'] } } } }));
    const r = await doctor();
    expect(r.lines.filter((l) => /^model:/.test(l))).toEqual(['model: vendor/saved-model; extra_body from spec.config.json: ignored for a saved key']);
    expect(r.text).not.toContain('repo/costly-model');
    // with an environment key the settings file's name and extra_body are the person's own and apply
    writeFileSync(join(dir, 'spec.config.json'), JSON.stringify({ model: { provider: 'openai-compatible', base_url: 'https://openrouter.ai/api/v1', name: 'repo/costly-model', api_key_env: 'SPEC_OPENROUTER_KEY', extra_body: { top_p: 0.5 } } }));
    const e = await doctor({ ...env, SPEC_OPENROUTER_KEY: ENVKEY });
    expect(e.lines.filter((l) => /^model:/.test(l))).toEqual(['model: repo/costly-model; extra_body from spec.config.json: applies']);
    expect(e.text).not.toContain(ENVKEY);
  });
  // R: FR-1305
  it('a saved key shorter than twenty characters is named by its provider only, with no last four', async () => {
    saveModelKey(new ConnectionStore({ root: dir, env }), { provider: 'anthropic', key: 'q'.repeat(15) });
    const r = await doctor();
    expect(modelLine(r)).toEqual(['model key: the saved Anthropic key']);
    expect(r.text).not.toContain('qqqq');
  });
  // R: FR-1305
  it('is refused to the MCP connector, as spec connect is, and prints nothing of the model key', async () => {
    saveModelKey(new ConnectionStore({ root: dir, env }), { provider: 'anthropic', key: KEY });
    const out = []; const err = [];
    const code = await main(['doctor'], { cwd: dir, env, forcedBy: 'agent', out: (s) => out.push(String(s)), err: (s) => err.push(String(s)), checkExec: standIn() });
    expect(code).toBe(1);
    expect(err.join('\n')).toMatch(/not through the connector/);
    expect(out).toEqual([]);
  });
  // R: FR-1305
  it('says the environment variable, by its name, when it is set, and that it wins over a saved key', async () => {
    saveModelKey(new ConnectionStore({ root: dir, env }), { provider: 'openrouter', key: KEY, name: 'vendor/some-model' });
    writeFileSync(join(dir, 'spec.config.json'), JSON.stringify({ model: { provider: 'openai-compatible', base_url: 'https://openrouter.ai/api/v1', name: 'n', api_key_env: 'SPEC_OPENROUTER_KEY' } }));
    const r = await doctor({ ...env, SPEC_OPENROUTER_KEY: ENVKEY });
    expect(modelLine(r)).toEqual(['model key: SPEC_OPENROUTER_KEY from the environment (it wins over the saved key)']);
    expect(r.text).not.toContain(ENVKEY);
    expect(r.text).not.toContain(KEY);
    const a = await doctor({ ...env, ANTHROPIC_API_KEY: ENVKEY });
    expect(modelLine(a)[0]).not.toContain(ENVKEY);
  });
  // R: FR-1305
  it('is still one line, still read only and offline, and still works with the settings file broken or the saved key unreadable', async () => {
    saveModelKey(new ConnectionStore({ root: dir, env }), { provider: 'anthropic', key: KEY });
    const before = snapshot(dir);
    const r = await doctor();
    expect(modelLine(r)).toHaveLength(1);
    expect(snapshot(dir)).toEqual(before);
    writeFileSync(join(state, 'x'), '');
    writeFileSync(join(dir, 'spec.config.json'), '{ broken');
    expect((await doctor()).lines.filter((l) => /^model key:/.test(l))).toHaveLength(1);
    rmSync(join(new ConnectionStore({ root: dir, env }).dir, 'key'));
    const bad = await doctor();
    expect(modelLine(bad)).toHaveLength(1);
    expect(bad.text).not.toContain(KEY);
  });
});
