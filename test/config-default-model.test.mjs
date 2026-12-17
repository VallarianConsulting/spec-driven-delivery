import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { resolveModel, AnthropicModel, OpenAICompatibleModel, DEFAULT_ANTHROPIC_MODEL, NO_MODEL_MESSAGE } from '../src/discover/model.mjs';
import { validateConfig } from '../src/config/validate.mjs';
import { flatten } from '../src/config/definition.mjs';

const REPO = join(dirname(fileURLToPath(import.meta.url)), '..');
const readJson = (p) => JSON.parse(readFileSync(join(REPO, p), 'utf8'));

// FR-911 (Eric, 2026-12-16): once testing is done, this repo's own spec.config.json and the kit's template name Fable explicitly
// instead of the test model. Eric has NOT said testing is done, so this repo's file is NOT flipped (T-942 waits). These tests prove
// what is true today and prove the switch works, on copies, without touching this repo's model.
describe('the default model is Fable, and this repo has not been switched yet (FR-911)', () => {
  it('the schema default and the code default are already Fable: with a key and no model every role uses it', () => {
    expect(DEFAULT_ANTHROPIC_MODEL).toBe('claude-fable-5-2');
    expect(DEFAULT_ANTHROPIC_MODEL).toMatch(/fable/);
    expect(resolveModel({ env: { ANTHROPIC_API_KEY: 'k' }, config: {} }).model.model).toBe(DEFAULT_ANTHROPIC_MODEL);
    expect(resolveModel({ env: { ANTHROPIC_API_KEY: 'k' }, config: { roles: { writer: {} } }, fetch: async () => ({}) }).model.models.writer.model).toBe(DEFAULT_ANTHROPIC_MODEL);
    expect(resolveModel({ env: {}, config: {} })).toEqual({ model: null, note: NO_MODEL_MESSAGE });
  });

  it('until Eric says testing is done, this repo\'s spec.config.json keeps the test model on the Mithra server', () => {
    const cfg = readJson('spec.config.json');
    expect(cfg.model).toEqual({ provider: 'openai-compatible', base_url: 'http://mithra:8000/v1', name: 'deepseek-v4-flash-0731' });
    const m = resolveModel({ env: {}, config: cfg, fetch: async () => ({}) }).model;
    expect(m).toBeInstanceOf(OpenAICompatibleModel);
    expect(m.name).toBe('deepseek-v4-flash-0731');
  });

  it('the kit template names no model today, so a new install falls to the Fable default when a key is set', () => {
    const tpl = readJson('kit/templates/spec.config.json');
    expect(tpl.model).toBeUndefined();
    expect(validateConfig(tpl)).toEqual([]);
    expect(resolveModel({ env: { ANTHROPIC_API_KEY: 'k' }, config: tpl }).model).toBeInstanceOf(AnthropicModel);
  });

  it('the switch works: naming Fable explicitly in either file validates and resolves to Fable, without a key variable or host from the test model', () => {
    const flip = (cfg) => ({ ...cfg, model: { provider: 'anthropic', name: DEFAULT_ANTHROPIC_MODEL } });
    for (const file of ['spec.config.json', 'kit/templates/spec.config.json']) {
      const flipped = flip(readJson(file));
      expect(validateConfig(flipped), file).toEqual([]);
      const m = resolveModel({ env: { ANTHROPIC_API_KEY: 'k' }, config: flipped }).model;
      expect(m, file).toBeInstanceOf(AnthropicModel);
      expect(m.model, file).toBe(DEFAULT_ANTHROPIC_MODEL);
      expect(JSON.stringify(flipped), file).not.toMatch(/mithra|deepseek/);
    }
    // and the real files are still as they were: the flip above was on copies
    expect(readJson('spec.config.json').model.name).toBe('deepseek-v4-flash-0731');
  });

  it('the settings document and schema say Fable is the default model, and the model-setup note for a new install says so', () => {
    expect(readFileSync(join(REPO, 'kit', 'templates', 'spec-model.md'), 'utf8')).toMatch(/Suggested default: Fable/);
    const provider = flatten().find((r) => r.path === 'model.provider');
    expect(provider.allowed).toBe('anthropic or openai-compatible');
    expect(readFileSync(join(REPO, 'docs', 'SETTINGS.md'), 'utf8')).toMatch(/### `model\.name`\n\n[^\n]*the default is Fable \(claude-fable-5-2\)/);
  });
});

// R: FR-911
