import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { mkdtempSync, rmSync, writeFileSync, readFileSync, realpathSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { main } from '../src/discover/spec-cli.mjs';
import { flatten, jsonSchema } from '../src/config/definition.mjs';
import { settingsDoc } from '../src/config/doc.mjs';

let root; let realFetch;
beforeEach(() => { root = realpathSync(mkdtempSync(join(tmpdir(), 'cfgchk-'))); realFetch = globalThis.fetch; });
afterEach(() => { globalThis.fetch = realFetch; rmSync(root, { recursive: true, force: true }); });
const put = (c) => writeFileSync(join(root, 'spec.config.json'), typeof c === 'string' ? c : JSON.stringify(c));
const cli = async (args, env = {}) => {
  const lines = [];
  const code = await main(['--root', root, ...args], { cwd: root, env, out: (s) => lines.push(String(s)), err: (s) => lines.push(String(s)) });
  return { code, text: lines.join('\n') };
};
const line = (text, path) => text.split('\n').find((l) => l.startsWith(`${path} `));

describe('spec config check (FR-913)', () => {
  it('prints every setting with its value and where it came from: default, file or environment', async () => {
    put({ max_cost_usd: 0.5, model: { provider: 'openai-compatible', base_url: 'http://localhost:1/v1', name: 'file-name', api_key_env: 'SPEC_KEY' }, roles: { writer: { name: 'writer-name' } } });
    const r = await cli(['config', 'check'], { SPEC_MODEL_INTERVIEWER: 'env-name', SPEC_KEY: 'a-value-that-must-not-print' });
    expect(r.code).toBe(0);
    for (const row of flatten().filter((x) => !x.path.includes('[]') && x.type !== 'object')) expect(line(r.text, row.path), row.path).toBeTruthy();
    expect(line(r.text, 'max_model_calls')).toMatch(/150\s+\[default for a self-hosted model \(localhost\)\]/);
    expect(line(r.text, 'max_cost_usd')).toMatch(/0\.5\s+\[file\]/);
    expect(line(r.text, 'roles.writer.name')).toMatch(/"writer-name"\s+\[file\]/);
    expect(line(r.text, 'roles.interviewer.name')).toMatch(/"env-name"\s+\[environment \(SPEC_MODEL_INTERVIEWER\)\]/);
    expect(line(r.text, 'roles.reviewer.name')).toMatch(/"file-name"\s+\[file \(inherited from model\)\]/);
  });

  it('shows a secret as the name of its variable only, never the value', async () => {
    put({ model: { provider: 'openai-compatible', base_url: 'http://localhost:1/v1', name: 'n', api_key_env: 'SPEC_KEY' } });
    const r = await cli(['config', 'check'], { SPEC_KEY: 'a-value-that-must-not-print' });
    expect(line(r.text, 'model.api_key_env')).toMatch(/variable SPEC_KEY \(set\)/);
    expect(r.text).not.toContain('a-value-that-must-not-print');
  });

  it('runs offline: it never touches the network', async () => {
    globalThis.fetch = () => { throw new Error('the network was used'); };
    put({ tracker: { kind: 'linear', team: 't' } });
    expect((await cli(['config', 'check'], { SPEC_FAKE_MODEL: '' })).code).toBe(0);
  });

  it('runs with no file at all, and says so', async () => {
    const r = await cli(['config', 'check']);
    expect(r.code).toBe(0);
    expect(r.text).toMatch(/No spec\.config\.json .*every setting is a default/);
  });

  it('on a wrong file exits 2 with the same message every command gives, listing every problem', async () => {
    put({ max_cost_usdd: 1, model: { provider: 'nope' } });
    const r = await cli(['config', 'check']);
    expect(r.code).toBe(2);
    expect(r.text).toContain('2 problems');
    expect(r.text).toMatch(/Did you mean "max_cost_usd"/);
    const other = await cli(['status']);
    expect(other.text.startsWith(r.text)).toBe(true); // every command gives the same message (plus how to get by with SPEC_SAFE_MODE=1)
    expect(other.text).toMatch(/SPEC_SAFE_MODE=1/);
  });

  it('on a file that is not JSON exits 2 and names the line and column', async () => {
    put('{\n  "a": 1,\n  oops\n}');
    const r = await cli(['config', 'check']);
    expect(r.code).toBe(2);
    expect(r.text).toMatch(/not valid JSON: line 3, column 3/);
  });

  it('SPEC_SAFE_MODE=1 shows the defaults and says the file is ignored', async () => {
    put({ max_cost_usd: 0.5 });
    const r = await cli(['config', 'check'], { SPEC_SAFE_MODE: '1' });
    expect(r.text).toMatch(/SPEC_SAFE_MODE=1/);
    expect(line(r.text, 'max_cost_usd')).toMatch(/2\s+\[default\]/);
  });
});

describe('spec config doc (FR-900, FR-901)', () => {
  it('writes spec.config.schema.json and docs/SETTINGS.md from the one definition', async () => {
    const r = await cli(['config', 'doc']);
    expect(r.code).toBe(0);
    expect(readFileSync(join(root, 'spec.config.schema.json'), 'utf8')).toBe(jsonSchema());
    expect(readFileSync(join(root, 'docs', 'SETTINGS.md'), 'utf8')).toBe(settingsDoc());
  });
  it('an unknown config verb is a usage error', async () => {
    expect((await cli(['config', 'frobnicate'])).code).toBe(2);
  });
});

// R: FR-913
