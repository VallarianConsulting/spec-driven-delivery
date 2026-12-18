import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { mkdtempSync, rmSync, readFileSync, readdirSync, statSync, realpathSync, symlinkSync, unlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { ConnectionStore } from '../src/connectors/store.mjs';
import { saveModelKey, modelKeyStatus, readModelKey, removeModelKey, PROVIDERS } from '../src/connectors/model-key.mjs';
import { connectionStatuses } from '../src/connectors/status.mjs';
import { main } from '../src/discover/spec-cli.mjs';
import { findSecrets } from './helpers/secrets.mjs';

let root; let state; let env; let store;
const KEY = ['mk', 'standin', 'secret', 'alpha', '9f3a'].join('-'); // built from parts: a fixture, not a secret
beforeEach(() => { root = realpathSync(mkdtempSync(join(tmpdir(), 'mk-root-'))); state = realpathSync(mkdtempSync(join(tmpdir(), 'mk-state-'))); env = { XDG_STATE_HOME: state }; store = new ConnectionStore({ root, env }); });
afterEach(() => { rmSync(root, { recursive: true, force: true }); rmSync(state, { recursive: true, force: true }); });
const mode = (p) => statSync(p).mode & 0o777;

describe('the model key is one more record of the encrypted connections store (spec 014 FR-1302)', () => {
  // R: FR-1302
  it('saves the provider, the key and the model name encrypted, with the same files and modes as the other connections, and the key is nowhere in plain', () => {
    saveModelKey(store, { provider: 'openrouter', key: KEY, name: 'vendor/some-model' });
    expect(readdirSync(store.dir).sort()).toEqual(['key', 'model.enc']);
    expect(mode(store.dir)).toBe(0o700);
    expect(mode(join(store.dir, 'model.enc'))).toBe(0o600);
    expect(readModelKey(store)).toMatchObject({ service: 'model', provider: 'openrouter', apiKey: KEY, name: 'vendor/some-model' });
    expect(findSecrets([root, store.dir], [KEY], (p) => p.endsWith('/key'))).toEqual([]); // the ciphertext holds it in neither plain nor base64
    expect(readFileSync(join(store.dir, 'model.enc')).subarray(0, 4).toString()).toBe('SPC1');
  });
  // R: FR-1302
  it('is bound to its own name: the file of another record cannot be swapped in for it', () => {
    saveModelKey(store, { provider: 'anthropic', key: KEY });
    store.write('github', { service: 'github', accessToken: 'x'.repeat(30) });
    writeFileSync(join(store.dir, 'model.enc'), readFileSync(join(store.dir, 'github.enc')), { mode: 0o600 });
    expect(() => store.read('model')).toThrow(/cannot be read/);
    expect(modelKeyStatus(store)).toMatchObject({ saved: false, unreadable: true });
    expect(JSON.stringify(modelKeyStatus(store))).not.toContain(KEY);
  });
  // R: FR-1302
  it('never follows a link: a symlinked model.enc is refused, and what it points at is untouched', () => {
    saveModelKey(store, { provider: 'anthropic', key: KEY });
    const real = join(state, 'elsewhere'); writeFileSync(real, 'precious', { mode: 0o600 });
    unlinkSync(join(store.dir, 'model.enc')); symlinkSync(real, join(store.dir, 'model.enc'));
    expect(() => store.read('model')).toThrow(/symlink/);
    expect(() => saveModelKey(store, { provider: 'anthropic', key: KEY })).toThrow();
    expect(readFileSync(real, 'utf8')).toBe('precious');
  });
  // R: FR-1302
  it('refuses a provider it does not know, a key with spaces or control characters, and a model name that is not a name, and stores nothing', () => {
    for (const bad of [{ provider: 'openai', key: KEY }, { provider: 'openrouter', key: `${KEY} two words` }, { provider: 'openrouter', key: `${KEY}\nmore` }, { provider: 'openrouter', key: KEY, name: 'a b; rm -rf' }, { provider: 'openrouter', key: 'x'.repeat(600) }, { provider: 'openrouter' }, { provider: 'openrouter', key: 12345678901234 }]) {
      expect(() => saveModelKey(store, bad), JSON.stringify(bad).slice(0, 80)).toThrow();
    }
    expect(store.exists('model')).toBe(false);
    expect(Object.keys(PROVIDERS).sort()).toEqual(['anthropic', 'openrouter']);
  });
});

describe('write-only: only the last four are ever shown (spec 014 FR-1303)', () => {
  // R: FR-1303
  it('the status holds saved, provider and the last four, and never the key or any other part of it', () => {
    expect(modelKeyStatus(store)).toEqual({ saved: false });
    saveModelKey(store, { provider: 'openrouter', key: KEY, name: 'vendor/some-model' });
    const s = modelKeyStatus(store);
    expect(s).toMatchObject({ saved: true, provider: 'openrouter', label: 'OpenRouter', last4: KEY.slice(-4), name: 'vendor/some-model' });
    expect(Object.keys(s).sort()).toEqual(['label', 'last4', 'name', 'provider', 'saved', 'savedAt']);
    expect(JSON.stringify(s)).not.toContain(KEY.slice(0, -4));
    expect(JSON.stringify(s)).not.toContain(KEY.slice(-5));
  });
  // R: FR-1303
  it('shows the last four only for a key of at least twenty characters; a shorter one shows the provider only', () => {
    saveModelKey(store, { provider: 'anthropic', key: 'a'.repeat(19) });
    expect(modelKeyStatus(store)).toMatchObject({ saved: true, provider: 'anthropic', last4: null });
    saveModelKey(store, { provider: 'anthropic', key: 'b'.repeat(19) + 'z' });
    expect(modelKeyStatus(store).last4).toBe('bbbz');
  });
  // R: FR-1302
  it('a key is printable ASCII only: letters from other alphabets, tabs, non-breaking spaces and zero-width characters are refused', () => {
    for (const bad of ['ключ-ключ-ключ-ключ', 'key-with-é-accent-123', 'key\twith\ttabs-1234', 'key\u00a0nbsp-1234567', 'key\u200bzero-width-1234', 'key-with-\u007f-del-123', '\u{1F511}-emoji-key-123456']) {
      expect(() => saveModelKey(store, { provider: 'anthropic', key: bad }), JSON.stringify(bad)).toThrow(/printable ASCII/);
    }
    expect(store.exists('model')).toBe(false);
    expect(() => saveModelKey(store, { provider: 'anthropic', key: 'sk-or-v1-Abc123!#$%&*+=_~.-xyz' })).not.toThrow();
  });
  // R: FR-1303
  it('a key shorter than twelve characters is refused rather than shown by its last four', () => {
    for (const k of ['', 'a', 'abcd', 'a'.repeat(11)]) expect(() => saveModelKey(store, { provider: 'anthropic', key: k })).toThrow(/at least 12/);
    expect(() => saveModelKey(store, { provider: 'anthropic', key: 'a'.repeat(12) })).not.toThrow();
  });
  // R: FR-1303
  it('replacing keeps one record, with the new key and the new last four', () => {
    saveModelKey(store, { provider: 'openrouter', key: KEY, name: 'a/b' });
    saveModelKey(store, { provider: 'anthropic', key: `${KEY}-second` });
    expect(readdirSync(store.dir).filter((n) => /\.enc$/.test(n))).toEqual(['model.enc']);
    expect(modelKeyStatus(store)).toMatchObject({ provider: 'anthropic', last4: 'cond' });
  });
});

describe('remove, reset and the status text (spec 014 FR-1307)', () => {
  // R: FR-1307
  it('remove deletes the record and nothing else; the key file goes only when no record is left', () => {
    saveModelKey(store, { provider: 'anthropic', key: KEY });
    store.write('linear', { service: 'linear', accessToken: 'y'.repeat(30), workspace: { name: 'w' } });
    removeModelKey(store);
    expect(store.exists('model')).toBe(false);
    expect(store.exists('linear')).toBe(true);
    expect(readdirSync(store.dir).sort()).toEqual(['key', 'linear.enc']);
    store.remove('linear');
    saveModelKey(store, { provider: 'anthropic', key: KEY });
    store.remove('linear'); // the model record still needs its key
    expect(readdirSync(store.dir).sort()).toEqual(['key', 'model.enc']);
    removeModelKey(store);
    expect(readdirSync(store.dir)).toEqual([]);
    expect(() => removeModelKey(store)).not.toThrow();
  });
  // R: FR-1307
  it('the reset command an unreadable record names exists: spec connect reset model deletes only the model record', async () => {
    saveModelKey(store, { provider: 'anthropic', key: KEY });
    store.write('github', { service: 'github', accessToken: 'z'.repeat(30), workspace: { name: 'w' } });
    writeFileSync(join(store.dir, 'model.enc'), Buffer.concat([Buffer.from('SPC1'), Buffer.alloc(80, 7)]), { mode: 0o600 });
    expect(modelKeyStatus(store).note).toContain('spec connect reset model');
    const out = []; const code = await main(['--root', root, 'connect', 'reset', 'model'], { cwd: root, env, out: (s) => out.push(String(s)), err: (s) => out.push(String(s)) });
    expect(code).toBe(0);
    expect(out.join('\n')).toMatch(/Deleted the saved model key/);
    expect(store.exists('model')).toBe(false);
    expect(store.exists('github')).toBe(true);
    expect(modelKeyStatus(store)).toEqual({ saved: false });
  });
  // R: FR-1307
  it('spec connect reset all deletes it with the other connections, and spec connect status does not list it', async () => {
    saveModelKey(store, { provider: 'anthropic', key: KEY });
    const out = []; const run = (a) => main(['--root', root, ...a], { cwd: root, env, out: (s) => out.push(String(s)), err: (s) => out.push(String(s)) });
    expect(await run(['connect', 'status'])).toBe(0);
    expect(out.join('\n')).not.toMatch(/model|anthropic|openrouter/i);
    expect(connectionStatuses(store).map((r) => r.service)).toEqual(['linear', 'github']);
    expect(await run(['connect', 'reset', 'all'])).toBe(0);
    expect(readdirSync(store.dir).filter((n) => /\.enc$|^key$/.test(n))).toEqual([]);
    expect(modelKeyStatus(store)).toEqual({ saved: false });
  });
});
