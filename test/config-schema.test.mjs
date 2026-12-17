import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { mkdtempSync, rmSync, readFileSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { DEFINITION, flatten, jsonSchema, undescribed } from '../src/config/definition.mjs';
import { settingsDoc } from '../src/config/doc.mjs';
import { DEFAULT_BUDGET } from '../src/discover/v2.mjs';
import { DEFAULT_MAX_STACK_ROUNDS, DEFAULT_STACK_CONCURRENCY } from '../src/discover/stack.mjs';
import { init } from '../kit/init.mjs';
import { DEFAULT_IDLE_HOURS, DEFAULT_MAX_DAYS } from '../src/auth/sessions.mjs';

const REPO = join(dirname(fileURLToPath(import.meta.url)), '..');
const read = (p) => readFileSync(join(REPO, p), 'utf8');

// The keys the code reads today, taken from the code (plan.md "Settings: one definition").
const KEYS_THE_CODE_READS = ['answer_mode', 'human_name', 'max_model_calls', 'max_cost_usd', 'price_in_per_mtok', 'price_out_per_mtok', 'max_stack_rounds', 'stack_concurrency', 'evidence_roots', 'notify', 'tracker', 'dashboard', 'model',
  'dashboard.port', 'dashboard.idle_minutes', 'dashboard.persist_token', 'dashboard.public_origin', 'dashboard.status_timeout_ms', 'dashboard.spec_roots', 'dashboard.auth', 'dashboard.auth.idle_hours', 'dashboard.auth.max_days',
  'model.provider', 'model.base_url', 'model.name', 'model.api_key_env', 'model.timeout_ms', 'model.max_tokens', 'model.extra_body', 'model.reasoning_param', 'model.reasoning',
  'tracker.kind', 'tracker.repo', 'tracker.team', 'roles', 'connectors', 'evidence_repos', '$schema'];

// R: FR-1275
describe('the one definition of spec.config.json (FR-900)', () => {
  it('has a type, an allowed-values line and a one-sentence description for every key', () => {
    const rows = flatten();
    expect(rows.length).toBeGreaterThan(40);
    for (const r of rows) {
      expect(r.type, r.path).toBeTruthy();
      expect(r.allowed, r.path).toBeTruthy();
      expect(r.description, r.path).toMatch(/^[^\n]{12,}[.)]$/);
    }
  });

  it('describes every key the code reads', () => {
    const paths = new Set(flatten().map((r) => r.path));
    for (const k of KEYS_THE_CODE_READS) expect(paths.has(k), k).toBe(true);
  });

  it('gives each default the same value the code uses', () => {
    const d = Object.fromEntries(flatten().filter((r) => r.hasDefault).map((r) => [r.path, r.default]));
    expect(d.max_model_calls).toBe(DEFAULT_BUDGET.maxCalls);
    expect(d.max_cost_usd).toBe(DEFAULT_BUDGET.maxCostUsd);
    expect(d.price_in_per_mtok).toBe(DEFAULT_BUDGET.pricing.in);
    expect(d.price_out_per_mtok).toBe(DEFAULT_BUDGET.pricing.out);
    expect(d.max_stack_rounds).toBe(DEFAULT_MAX_STACK_ROUNDS);
    expect(d.stack_concurrency).toBe(DEFAULT_STACK_CONCURRENCY);
    expect(d['tracker.epic_kind']).toBe('issue');
    expect(d['dashboard.auth.idle_hours']).toBe(DEFAULT_IDLE_HOURS); // spec 013 FR-1275: the code and the definition say the same
    expect(d['dashboard.auth.max_days']).toBe(DEFAULT_MAX_DAYS);
  });

  it('the committed spec.config.schema.json is exactly what the definition generates (drift test)', () => {
    expect(existsSync(join(REPO, 'spec.config.schema.json'))).toBe(true);
    expect(read('spec.config.schema.json')).toBe(jsonSchema());
  });

  it('the schema carries a type, a default and a description for each key that has them', () => {
    const s = JSON.parse(jsonSchema());
    expect(s.properties.max_model_calls).toMatchObject({ type: 'integer', default: 200 });
    expect(s.properties.answer_mode.enum).toEqual(['human', 'agent', 'evidence', 'lead']);
    expect(s.properties.model.properties.provider.enum).toEqual(['anthropic', 'openai-compatible']);
    expect(s.additionalProperties).toBe(false);
    for (const r of flatten()) expect(r.description.length).toBeGreaterThan(0);
  });

  it('a key with no description is caught', () => {
    const bad = { type: 'object', props: { thing: { type: 'string', example: 'x' }, ok: { type: 'string', description: 'Says what ok is for.', example: 'x' } } };
    expect(undescribed(bad)).toEqual(['thing']);
    expect(undescribed(DEFINITION)).toEqual([]);
  });
});

describe('docs/SETTINGS.md (FR-901)', () => {
  it('is exactly what the definition renders (drift test), one entry per key', () => {
    expect(read('docs/SETTINGS.md')).toBe(settingsDoc());
    const doc = read('docs/SETTINGS.md');
    for (const r of flatten()) expect(doc, r.path).toContain(`### \`${r.path}\``);
  });

  it('shows each key with its default, allowed values and an example', () => {
    const doc = settingsDoc();
    expect(doc).toMatch(/### `max_stack_rounds`[\s\S]*?- Default: `2`[\s\S]*?- Allowed: a whole number, 1 or more[\s\S]*?- Example: `\{"max_stack_rounds":2\}`/);
  });

  it('the README states the same max_stack_rounds default as the code', () => {
    expect(read('README.md')).toMatch(/max_stack_rounds`[^]*?\(default 2\)/);
  });
});

describe('the kit carries the schema and the settings document (FR-901)', () => {
  let dir;
  beforeEach(() => { dir = mkdtempSync(join(tmpdir(), 'cfg-kit-')); });
  afterEach(() => { rmSync(dir, { recursive: true, force: true }); });
  it('a new install gets both files, identical to the generated ones', () => {
    const r = init({ cwd: dir });
    expect(r.written).toContain('spec.config.schema.json');
    expect(r.written).toContain('docs/SETTINGS.md');
    expect(readFileSync(join(dir, 'spec.config.schema.json'), 'utf8')).toBe(jsonSchema());
    expect(readFileSync(join(dir, 'docs', 'SETTINGS.md'), 'utf8')).toBe(settingsDoc());
  });
});

// R: FR-900
// R: FR-901
