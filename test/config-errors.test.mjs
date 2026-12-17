import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { mkdtempSync, rmSync, writeFileSync, readFileSync, realpathSync, mkdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { main } from '../src/discover/spec-cli.mjs';
import { loadConfig, loadConfigOrThrow, ConfigError } from '../src/config/load.mjs';
import { validateConfig, formatProblems } from '../src/config/validate.mjs';
import { loadNotifyConfig } from '../src/notify/index.mjs';
import { createServer } from '../src/connector/server.mjs';
import { startDashboard } from '../src/dashboard/server.mjs';
import { makeRepo } from './helpers/dash-fixture.mjs';

let root;
beforeEach(() => { root = realpathSync(mkdtempSync(join(tmpdir(), 'cfgerr-'))); });
afterEach(() => { rmSync(root, { recursive: true, force: true }); });
const put = (text) => writeFileSync(join(root, 'spec.config.json'), typeof text === 'string' ? text : JSON.stringify(text));
const cli = async (args, env = {}) => {
  const lines = [];
  const code = await main(['--root', root, ...args], { cwd: root, env, out: (s) => lines.push(String(s)), err: (s) => lines.push(String(s)) });
  return { code, text: lines.join('\n'), lines };
};

// built from pieces so no secret scanner mistakes a test value for a real one
const SECRET = ['sk', 'live', 'abcdefghijklmnopqrstuvwx0123456789'].join('-');
const BAD = { max_cost_usdd: 3, roles: { writer: { provider: 'carrier-pigeon' } }, model: { name: 'm', api_key_env: SECRET } };

describe('every problem at once (FR-902)', () => {
  it('names each problem with its key path, what was found and what is allowed, and suggests the closest key', () => {
    const p = validateConfig({ max_cost_usdd: 3, roles: { writer: { provider: 'carrier-pigeon' } }, max_model_calls: 'many' });
    const msg = formatProblems(p);
    expect(p).toHaveLength(3);
    expect(msg).toContain('3 problems');
    expect(msg).toMatch(/max_cost_usdd: found an unknown key.*Did you mean "max_cost_usd"\?/);
    expect(msg).toMatch(/roles\.writer\.provider: found "carrier-pigeon"; allowed: anthropic or openai-compatible/);
    expect(msg).toMatch(/max_model_calls: found "many"; allowed: a whole number, 1 or more/);
  });

  it('a typo, a bad provider in one role and a secret-shaped value are refused once, all three named, by the CLI with exit 2', async () => {
    put(BAD);
    const r = await cli(['status']);
    expect(r.code).toBe(2);
    expect(r.lines.filter((l) => /problems?:/.test(l))).toHaveLength(1); // one message, not three
    expect(r.text).toContain('3 problems');
    expect(r.text).toMatch(/max_cost_usdd/);
    expect(r.text).toMatch(/roles\.writer\.provider/);
    expect(r.text).toMatch(/model\.api_key_env/);
    expect(r.text).not.toContain(SECRET);
    expect(r.text).not.toMatch(/\bat .*\.mjs:\d+/); // no stack trace
  });

  it('refuses an unknown key at any depth', () => {
    const p = validateConfig({ dashboard: { prot: 8080 }, tracker: { kind: 'linear', tema: 'x' } });
    expect(p.map((x) => x.path).sort()).toEqual(['dashboard.prot', 'tracker.tema']);
    expect(p.find((x) => x.path === 'dashboard.prot').hint).toBe('port');
    expect(p.find((x) => x.path === 'tracker.tema').hint).toBe('team');
  });

  it('accepts what the repo already accepted: the repo config, the kit template and every documented key', () => {
    expect(validateConfig(JSON.parse(readFileSync(new URL('../spec.config.json', import.meta.url), 'utf8')))).toEqual([]);
    expect(validateConfig(JSON.parse(readFileSync(new URL('../kit/templates/spec.config.json', import.meta.url), 'utf8')))).toEqual([]);
    expect(validateConfig({ answer_mode: 'lead', human_name: 'A', max_model_calls: 5, max_cost_usd: 0.5, price_in_per_mtok: 0, price_out_per_mtok: 0, max_stack_rounds: 3, stack_concurrency: 1,
      evidence_roots: ['docs'], evidence_repos: ['acme/app@main', 'acme/other'], notify: [{ type: 'email', to: 'a@b.c', from: 'd@e.f', hostEnv: 'SPEC_H', portEnv: 'SPEC_P', userEnv: 'SPEC_U', passEnv: 'SPEC_PW' }],
      tracker: { kind: 'linear', team: 't', project: 'p', epic: 'ENG-1', epic_kind: 'project' }, dashboard: { port: 0, idle_minutes: 5, persist_token: true, public_origin: 'https://x.example', status_timeout_ms: 100, spec_roots: ['..'] },
      model: { provider: 'openai-compatible', base_url: 'http://localhost:1/v1', name: 'n', api_key_env: 'SPEC_K', timeout_ms: { plan: 5 }, max_tokens: { plan: 100 }, extra_body: { top_p: 1 }, reasoning_param: 'openrouter', reasoning: { plan: 'high' } },
      roles: { reviewer: { name: 'x', price_in_per_mtok: 1 } }, connectors: { linear: { client_id: 'abcd1234' }, github: { client_id: 'Iv1.abcd1234' } } })).toEqual([]);
  });

  it('keeps the rule that a key variable must start with SPEC_', () => {
    const p = validateConfig({ model: { api_key_env: 'AWS_SECRET_ACCESS_KEY' }, notify: [{ type: 'email', passEnv: 'HOME' }] });
    expect(p.map((x) => x.path)).toEqual(['model.api_key_env', 'notify[0].passEnv']);
  });
});

describe('a file that is not JSON (FR-903)', () => {
  it('says so with the line and column of the first error and no stack trace', async () => {
    put('{\n  "answer_mode": "human",\n  "max_model_calls": ,\n}\n');
    const r = await cli(['status']);
    expect(r.code).toBe(2);
    expect(r.text).toMatch(/spec\.config\.json is not valid JSON: line 3, column 22/);
    expect(r.text).not.toMatch(/SyntaxError|\bat .*:\d+:\d+/);
    const l = loadConfig(root);
    expect(l.jsonError).toMatchObject({ line: 3, column: 22 });
  });
  it('names the end of the file for a truncated file', () => {
    put('{"a": 1');
    expect(loadConfig(root).error).toMatch(/line 1, column 8/);
  });
});

describe('a secret in the file (FR-904)', () => {
  it('refuses a key named like a secret and never prints its value', () => {
    const p = validateConfig({ model: { api_key: SECRET }, github_token: 'x', dashboard: { password: 'hunter2hunter2' }, tracker: { kind: 'linear', client_secret: 'abc' } });
    const msg = formatProblems(p);
    expect(p.every((x) => x.secret)).toBe(true);
    expect(p).toHaveLength(4);
    expect(msg).not.toContain(SECRET);
    expect(msg).not.toContain('hunter2');
    expect(msg).toMatch(/environment variable/);
  });
  it('refuses a token-shaped value in any slot, and never prints it', () => {
    for (const v of ['ghp_' + 'a'.repeat(30), 'lin_api_' + 'b'.repeat(30), ['xox', 'b-1234-5678-abcdef'].join(''), ['eyJhbGciOi', 'eyJzdWIiOi', 'abc'].join('.'), 'a1'.repeat(30), ['https://user', 'pw12345@example.com/x'].join(':')]) {
      const p = validateConfig({ human_name: v });
      expect(p, v).toHaveLength(1);
      expect(formatProblems(p)).not.toContain(v);
    }
  });
  it('does not refuse names that only point at a secret or count tokens', () => {
    expect(validateConfig({ model: { api_key_env: 'SPEC_KEY', max_tokens: { plan: 4000 } } })).toEqual([]);
  });
});

describe('every way in loads the file the same way (FR-902)', () => {
  it('the MCP connector refuses to start on a wrong file, naming the problems', () => {
    put(BAD);
    expect(() => createServer({ cwd: root, env: {} })).toThrowError(ConfigError);
    try { createServer({ cwd: root, env: {} }); } catch (e) { expect(e.exit).toBe(2); expect(e.message).toContain('3 problems'); expect(e.message).not.toContain(SECRET); }
  });
  it('the dashboard refuses to start on a wrong config object', async () => {
    const { root: r2, dir } = makeRepo();
    await expect(startDashboard({ root: r2, specDir: dir, config: { max_cost_usdd: 1 }, env: {} })).rejects.toThrow(/max_cost_usdd/);
    rmSync(r2, { recursive: true, force: true });
  });
  it('the dashboard reads the file itself when it is given no config', async () => {
    const { root: r2, dir } = makeRepo();
    writeFileSync(join(r2, 'spec.config.json'), '{"nope": 1}');
    await expect(startDashboard({ root: r2, specDir: dir, env: {} })).rejects.toThrow(/nope/);
    rmSync(r2, { recursive: true, force: true });
  });
  it('notify reads the same file and never takes a run down: a wrong file means no plug-ins', () => {
    put(BAD);
    expect(loadNotifyConfig(join(root, 'spec.config.json'))).toEqual([]);
    put({ notify: [{ type: 'stdout' }] });
    expect(loadNotifyConfig(join(root, 'spec.config.json'))).toEqual([{ type: 'stdout' }]);
  });
  it('loadConfigOrThrow returns the config of a good file', () => {
    put({ answer_mode: 'agent' });
    expect(loadConfigOrThrow(root)).toEqual({ answer_mode: 'agent' });
  });
  it('a missing file is an empty config, not an error', async () => {
    expect(loadConfig(root).ok).toBe(true);
    mkdirSync(join(root, 'specs'));
    const r = await cli(['status']);
    expect(r.text).not.toMatch(/problem/);
  });
});

// R: FR-902
// R: FR-903
// R: FR-904
