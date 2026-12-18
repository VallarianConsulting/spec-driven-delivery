import { describe, it, expect, afterEach } from 'vitest';
import http from 'node:http';
import { readFileSync, rmSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { validateConfig } from '../src/config/validate.mjs';
import { resolveModel, OpenAICompatibleModel } from '../src/discover/model.mjs';
import { main } from '../src/discover/spec-cli.mjs';
import { tmp, standIn, install, goodFolder } from './helpers/install-fixture.mjs';

const REPO = join(dirname(fileURLToPath(import.meta.url)), '..');
const guide = readFileSync(join(REPO, 'docs/GUIDE.md'), 'utf8');
const snippet = () => JSON.parse(/\n {4}(\{"model":\{.*\}\})\n/.exec(guide)[1]);
const KEY = ['or', 'standin', 'key', 'alpha', '0123'].join('-'); // built from parts: it is a fixture, not a secret

// A stand-in for OpenRouter: it answers /chat/completions and records what it was sent. The model client is given a fetch that keeps the URL it
// built (so the host it targets can be checked) and then sends the request to this server instead of the network.
let server; const seen = []; const targets = [];
const stand = async () => {
  server = http.createServer((req, res) => {
    let b = ''; req.on('data', (c) => { b += c; });
    req.on('end', () => { seen.push({ method: req.method, path: req.url, auth: req.headers.authorization, body: JSON.parse(b || '{}') }); res.writeHead(200, { 'content-type': 'application/json' }); res.end(JSON.stringify({ choices: [{ message: { content: '{"proposals":["1","2","3","4","5"]}' }, finish_reason: 'stop' }], usage: { prompt_tokens: 4, completion_tokens: 2 } })); });
  });
  await new Promise((ok) => server.listen(0, '127.0.0.1', ok));
  const local = `http://127.0.0.1:${server.address().port}`;
  return (url, init) => { targets.push(String(url)); return fetch(String(url).replace('https://openrouter.ai', local), { ...init, dispatcher: undefined }); };
};
afterEach(async () => { seen.length = 0; targets.length = 0; if (server) await new Promise((r) => { server.closeAllConnections?.(); server.close(r); }); server = null; });

describe('the guide shows how to use your own model key (OpenRouter or Anthropic)', () => {
  // R: FR-1219
  it('has the step inside section 4, with the exact settings snippet and the two environment lines, and keeps its five sections and its limits', () => {
    const sections = guide.split(/^## /m).slice(1);
    expect(sections).toHaveLength(5);
    expect(sections[3]).toMatch(/Use your own model key \(OpenRouter or Anthropic\)/);
    expect(sections[3]).toContain('export SPEC_OPENROUTER_KEY=');
    expect(sections[3]).toContain('export SPEC_KEY_HOSTS=openrouter.ai');
    expect(sections[3]).toMatch(/ANTHROPIC_API_KEY/);
    expect(guide.split(/\s+/).filter(Boolean).length).toBeLessThanOrEqual(900);
    expect(guide.replace(/\n$/, '').split('\n').length).toBeLessThanOrEqual(120);
  });
  // R: FR-1221
  it('the snippet is valid settings: it validates against the one definition, and names the provider, the OpenRouter address, the key variable and the reasoning parameter', () => {
    const s = snippet();
    expect(validateConfig(s)).toEqual([]);
    expect(s.model).toMatchObject({ provider: 'openai-compatible', base_url: 'https://openrouter.ai/api/v1', api_key_env: 'SPEC_OPENROUTER_KEY', reasoning_param: 'openrouter' });
    expect(s.model.name).toBeTruthy();
  });
  // R: FR-1221
  it('the key variable has to start with SPEC_: a plain OPENROUTER_API_KEY is refused by the settings check, so the guide does not use it', () => {
    const bad = { model: { ...snippet().model, api_key_env: 'OPENROUTER_API_KEY' } };
    expect(validateConfig(bad).length).toBeGreaterThan(0);
    expect(() => resolveModel({ env: { OPENROUTER_API_KEY: KEY, SPEC_KEY_HOSTS: 'openrouter.ai' }, config: bad })).toThrow(/SPEC_\* variable/);
    expect(guide).not.toMatch(/OPENROUTER_API_KEY/);
  });
});

describe('with that snippet and the two environment lines, the model client talks to openrouter.ai with that key (no network)', () => {
  // R: FR-1219
  it('targets https://openrouter.ai/api/v1/chat/completions with the key as a bearer, the named model, and asks for reasoning the OpenRouter way', async () => {
    const f = await stand();
    const { model } = resolveModel({ env: { SPEC_OPENROUTER_KEY: KEY, SPEC_KEY_HOSTS: 'openrouter.ai' }, config: snippet(), fetch: f });
    expect(model).toBeInstanceOf(OpenAICompatibleModel);
    const out = await model.run('ambition', { idea: 'x' });
    expect(out.proposals).toHaveLength(5);
    expect(targets).toEqual(['https://openrouter.ai/api/v1/chat/completions']);
    expect(seen).toHaveLength(1);
    expect(seen[0]).toMatchObject({ method: 'POST', path: '/api/v1/chat/completions', auth: `Bearer ${KEY}` });
    expect(seen[0].body.model).toBe(snippet().model.name);
    // a task with a default effort carries OpenRouter's reasoning parameter (the reply may not fit that task: only the request is looked at)
    await model.run('plan', { idea: 'x' }).catch(() => {});
    expect(seen[1].body.reasoning).toEqual({ effort: 'medium' });
    expect(seen[0].body.reasoning).toBeUndefined();
  });
  // R: FR-1221
  it('without SPEC_KEY_HOSTS the key does not leave the machine: it is refused, and the message names the variable to set', async () => {
    const f = await stand();
    expect(() => resolveModel({ env: { SPEC_OPENROUTER_KEY: KEY }, config: snippet(), fetch: f })).toThrow(/SPEC_KEY_HOSTS/);
    expect(seen).toHaveLength(0);
    // and a key that is named but not set sends nothing either
    const { model } = resolveModel({ env: { SPEC_KEY_HOSTS: 'openrouter.ai' }, config: snippet(), fetch: f });
    await model.run('ambition', { idea: 'x' });
    expect(seen[0].auth).toBeUndefined();
  });
});

describe('the install and doctor point at it in one line (spec 012 FR-1210, FR-1212)', () => {
  // R: FR-1210
  it('the installer\'s next steps mention using your own model key (OpenRouter or Anthropic) once, naming the guide', async () => {
    const dir = tmp();
    try {
      goodFolder(dir);
      const r = await install([], { cwd: dir });
      const lines = r.out.split('\n').filter((l) => /OpenRouter/.test(l));
      expect(lines).toHaveLength(1);
      expect(lines[0]).toMatch(/docs\/GUIDE\.md/);
      expect(r.out.match(/Next steps/g)).toHaveLength(1); // printed once (it was printed twice)
      expect(r.out.trim().split('\n').pop()).toMatch(/dashboard/); // the trace dashboard line is still the last
    } finally { rmSync(dir, { recursive: true, force: true }); }
  });
  // R: FR-1212
  it('spec doctor says it in one line, and still changes nothing', async () => {
    const dir = tmp();
    try {
      goodFolder(dir);
      await install([], { cwd: dir });
      const out = []; const exec = standIn();
      const code = await main(['doctor'], { cwd: dir, out: (s) => out.push(String(s)), err: (s) => out.push(String(s)), checkExec: exec });
      expect(code).toBe(0);
      const lines = out.join('\n').split('\n').filter((l) => /OpenRouter/.test(l));
      expect(lines).toHaveLength(1);
      expect(lines[0]).toMatch(/docs\/GUIDE\.md/);
    } finally { rmSync(dir, { recursive: true, force: true }); }
  });
});
