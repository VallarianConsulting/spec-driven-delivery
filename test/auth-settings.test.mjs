import { describe, it, expect, afterEach } from 'vitest';
import { readFileSync, existsSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { DEFINITION, flatten, jsonSchema } from '../src/config/definition.mjs';
import { validateConfig } from '../src/config/validate.mjs';
import { settingsDoc } from '../src/config/doc.mjs';
import { DEFAULT_IDLE_HOURS, DEFAULT_MAX_DAYS, Sessions } from '../src/auth/sessions.mjs';
import { AccessList } from '../src/auth/access.mjs';
import { startAuth } from './helpers/auth-fixture.mjs';

const REPO = join(dirname(fileURLToPath(import.meta.url)), '..');
const open = [];
afterEach(async () => { while (open.length) await open.pop().close(); });
const H = 3600 * 1000; const D = 24 * H;
const rows = () => Object.fromEntries(flatten().map((r) => [r.path, r]));

describe('the two session settings are in the one definition (spec 013 FR-1275)', () => {
  // R: FR-1275
  it('dashboard.auth.idle_hours: default 8, at least 1, at most 24; dashboard.auth.max_days: default 7, at least 1, at most 30; and the code uses the same defaults', () => {
    const r = rows();
    expect(r['dashboard.auth.idle_hours']).toMatchObject({ type: 'integer', default: 8, hasDefault: true });
    expect(r['dashboard.auth.max_days']).toMatchObject({ type: 'integer', default: 7, hasDefault: true });
    expect(r['dashboard.auth.idle_hours'].allowed).toBe('a whole number from 1 to 24');
    expect(r['dashboard.auth.max_days'].allowed).toBe('a whole number from 1 to 30');
    expect(DEFAULT_IDLE_HOURS).toBe(8);
    expect(DEFAULT_MAX_DAYS).toBe(7);
    for (const k of ['dashboard.auth.idle_hours', 'dashboard.auth.max_days']) expect(r[k].description).toMatch(/^[^\n]{12,}[.)]$/);
  });
  // R: FR-1275
  it('the validator takes the whole numbers inside the limits and refuses the rest, naming the key', () => {
    for (const ok of [{ idle_hours: 1 }, { idle_hours: 24 }, { max_days: 1 }, { max_days: 30 }, { idle_hours: 8, max_days: 7 }]) expect(validateConfig({ dashboard: { auth: ok } }), JSON.stringify(ok)).toEqual([]);
    for (const [k, v] of [['idle_hours', 0], ['idle_hours', 25], ['idle_hours', 1.5], ['idle_hours', '8'], ['idle_hours', -1], ['max_days', 0], ['max_days', 31], ['max_days', 7.5], ['max_days', null]]) {
      const p = validateConfig({ dashboard: { auth: { [k]: v } } });
      expect(p.length, `${k}=${v}`).toBe(1);
      expect(p[0].path).toBe(`dashboard.auth.${k}`);
    }
  });
  // R: FR-1275
  it('the schema file and docs/SETTINGS.md are regenerated from it and carry both keys (the drift tests of spec 009 compare them with the definition)', () => {
    const schema = JSON.parse(readFileSync(join(REPO, 'spec.config.schema.json'), 'utf8'));
    const auth = schema.properties.dashboard.properties.auth;
    expect(auth.additionalProperties).toBe(false);
    expect(Object.keys(auth.properties)).toEqual(['idle_hours', 'max_days']);
    expect(auth.properties.idle_hours).toMatchObject({ type: 'integer', minimum: 1, maximum: 24, default: 8 });
    expect(auth.properties.max_days).toMatchObject({ type: 'integer', minimum: 1, maximum: 30, default: 7 });
    expect(readFileSync(join(REPO, 'spec.config.schema.json'), 'utf8')).toBe(jsonSchema());
    const doc = readFileSync(join(REPO, 'docs/SETTINGS.md'), 'utf8');
    expect(doc).toBe(settingsDoc());
    expect(doc).toContain('### `dashboard.auth.idle_hours`');
    expect(doc).toContain('### `dashboard.auth.max_days`');
    expect(doc).toContain('a whole number from 1 to 24');
  });
  // R: FR-1275
  it('there is no key to turn sign-in off or to add a person: dashboard.auth holds the two session keys and nothing else', () => {
    const keys = Object.keys(DEFINITION.props.dashboard.props.auth.props);
    expect(keys).toEqual(['idle_hours', 'max_days']);
    expect(flatten().map((r) => r.path).filter((p) => /(^|\.)(auth|signin|sign_in|access|allow|login|people|users)/i.test(p))).toEqual(['dashboard.auth', 'dashboard.auth.idle_hours', 'dashboard.auth.max_days']);
    for (const bad of [{ enabled: false }, { off: true }, { disabled: true }, { allow: ['ada'] }, { people: ['ada'] }, { idle_hours: 8, extra: 1 }]) expect(validateConfig({ dashboard: { auth: bad } }).length, JSON.stringify(bad)).toBeGreaterThan(0);
  });
});

describe('the two settings do what they say (spec 013 FR-1260, FR-1275)', () => {
  // R: FR-1275
  it('idle_hours: 1 ends a session after one idle hour, where the default would keep it', async () => {
    const a = await startAuth({ config: { dashboard: { auth: { idle_hours: 1 } } } }); open.push(a);
    await new AccessList(a.dir).allow('ada');
    const { value } = await new Sessions(a.dir, { now: () => a.clock.t }).create({ login: 'ada', id: 1 });
    a.clock.t += 59 * 60 * 1000;
    expect((await a.pub('/api/view', { session: value })).status).toBe(200);
    a.clock.t += 61 * 60 * 1000;
    expect((await a.pub('/api/view', { session: value })).status).toBe(401);
  });
  // R: FR-1275
  it('max_days: 1 ends a session a day after it began, however busy; idle_hours: 24 lets a quiet day pass', async () => {
    const a = await startAuth({ config: { dashboard: { auth: { max_days: 1, idle_hours: 24 } } } }); open.push(a);
    await new AccessList(a.dir).allow('ada');
    const { value } = await new Sessions(a.dir, { now: () => a.clock.t }).create({ login: 'ada', id: 1 });
    for (let i = 0; i < 3; i++) { a.clock.t += 7 * H; expect((await a.pub('/api/view', { session: value })).status).toBe(200); }
    a.clock.t += 4 * H; // 25 hours since the sign-in
    expect((await a.pub('/api/view', { session: value })).status).toBe(401);
  });
  // R: FR-1275
  it('with neither set the lifetimes are 8 hours idle and 7 days, as the defaults say', async () => {
    const a = await startAuth(); open.push(a);
    await new AccessList(a.dir).allow('ada');
    const { value } = await new Sessions(a.dir, { now: () => a.clock.t }).create({ login: 'ada', id: 1 });
    a.clock.t += 7 * H + 59 * 60 * 1000;
    expect((await a.pub('/api/view', { session: value })).status).toBe(200);
    a.clock.t += 8 * H + 1000;
    expect((await a.pub('/api/view', { session: value })).status).toBe(401);
  });
  // R: FR-1275
  it('a setting changes nothing about the local door: with the strictest values a local request is exactly as it was', async () => {
    const a = await startAuth({ config: { dashboard: { auth: { idle_hours: 1, max_days: 1 } } } }); open.push(a);
    expect((await a.local('/api/view')).status).toBe(200);
    expect((await a.local('/api/view', { token: false })).status).toBe(401);
    expect(existsSync(join(REPO, 'docs/SETTINGS.md'))).toBe(true);
  });
});
