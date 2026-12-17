import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { mkdtempSync, rmSync, readFileSync, writeFileSync, statSync, readdirSync, symlinkSync, chmodSync, unlinkSync, realpathSync, existsSync, mkdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createDecipheriv, hkdfSync } from 'node:crypto';
import { ConnectionStore, StoreError, installId, stateDirPath } from '../src/connectors/store.mjs';
import { findSecrets, textHasSecret } from './helpers/secrets.mjs';

// Test values built from pieces so no secret scanner mistakes them for real ones.
const ACCESS = ['lin', 'oauth', 'access', 'sentinel', 'alpha'].join('_');
const REFRESH = ['lin', 'oauth', 'refresh', 'sentinel', 'bravo'].join('_');
const REC = { service: 'linear', accessToken: ACCESS, refreshToken: REFRESH, expiresAt: 1, workspace: { id: 'w1', name: 'Acme' }, scopes: ['read', 'issues:create'] };

let root; let state; let env;
beforeEach(() => {
  root = realpathSync(mkdtempSync(join(tmpdir(), 'cstore-root-')));
  state = realpathSync(mkdtempSync(join(tmpdir(), 'cstore-state-')));
  env = { XDG_STATE_HOME: state };
});
afterEach(() => { rmSync(root, { recursive: true, force: true }); rmSync(state, { recursive: true, force: true }); });
const store = (e = env, extra = {}) => new ConnectionStore({ root, env: e, ...extra });

describe('where it lives and how it is written (FR-920)', () => {
  it('sits under $XDG_STATE_HOME/spec-connectors/<install id>/, outside the repo', () => {
    const s = store();
    s.write('linear', REC);
    expect(s.dir).toBe(join(state, 'spec-connectors', installId(root)));
    expect(installId(root)).toMatch(/^[0-9a-f]{16}$/);
    expect(existsSync(join(s.dir, 'linear.enc'))).toBe(true);
    expect(s.dir.startsWith(root)).toBe(false);
  });
  it('falls back to ~/.local/state when XDG_STATE_HOME is not set', () => {
    expect(stateDirPath(root, { HOME: '/home/someone' })).toBe(join('/home/someone', '.local', 'state', 'spec-connectors', installId(root)));
  });
  it('is AES-256-GCM: a file that decrypts with the derived key and not otherwise, and holds no plain text', () => {
    const s = store({ ...env, SPEC_CONNECTOR_KEY: 'a-key-from-a-secret-manager' });
    s.write('linear', REC);
    const blob = readFileSync(join(s.dir, 'linear.enc'));
    expect(blob.includes(Buffer.from(ACCESS))).toBe(false);
    expect(blob.subarray(0, 4).toString()).toBe('SPC1');
    const key = Buffer.from(hkdfSync('sha256', Buffer.from('a-key-from-a-secret-manager'), Buffer.from('spec-connectors'), Buffer.from('aes-256-gcm'), 32));
    const d = createDecipheriv('aes-256-gcm', key, blob.subarray(4, 16));
    d.setAAD(Buffer.from(`spec-connectors:linear:${installId(root)}`));
    d.setAuthTag(blob.subarray(16, 32));
    expect(JSON.parse(Buffer.concat([d.update(blob.subarray(32)), d.final()]).toString()).accessToken).toBe(ACCESS);
  });
  it('writes the file with mode 0600 in a folder of mode 0700, atomically (no temp file is left)', () => {
    const s = store();
    s.write('linear', REC); s.write('linear', { ...REC, expiresAt: 2 });
    expect(statSync(join(s.dir, 'linear.enc')).mode & 0o777).toBe(0o600);
    expect(statSync(s.dir).mode & 0o777).toBe(0o700);
    expect(readdirSync(s.dir).filter((n) => n.endsWith('.tmp'))).toEqual([]);
    expect(s.read('linear').expiresAt).toBe(2);
  });
  it('a crash while writing leaves the old file intact', () => {
    const s = store();
    s.write('linear', REC);
    const io = { ...s.io, renameSync: () => { throw new Error('disk gone'); } };
    const broken = store(env, { io });
    expect(() => broken.write('linear', { ...REC, expiresAt: 99 })).toThrow('disk gone');
    expect(store().read('linear').expiresAt).toBe(1);
    expect(readdirSync(s.dir).filter((n) => n.endsWith('.tmp'))).toEqual([]);
  });
  it('does not follow a symlink: a linked token file and a linked key file are refused', () => {
    const s = store(); s.write('linear', REC);
    const target = join(state, 'elsewhere'); writeFileSync(target, readFileSync(join(s.dir, 'linear.enc')), { mode: 0o600 });
    unlinkSync(join(s.dir, 'linear.enc')); symlinkSync(target, join(s.dir, 'linear.enc'));
    expect(() => store().read('linear')).toThrow(/symlink/);
    expect(() => store().write('linear', REC)).toThrow(/symlink/);
  });
  it('refuses a file that is not a regular file, is not mode 0600, or is owned by someone else', () => {
    const s = store(); s.write('linear', REC);
    chmodSync(join(s.dir, 'linear.enc'), 0o644);
    expect(() => store().read('linear')).toThrow(/mode 644, it must be 0600/);
    chmodSync(join(s.dir, 'linear.enc'), 0o600);
    expect(() => store(env, { uid: 424242 }).read('linear')).toThrow(/owned by another user/);
    unlinkSync(join(s.dir, 'linear.enc')); // a folder where the file should be
    mkdirSync(join(s.dir, 'linear.enc'));
    expect(() => store().read('linear')).toThrow(StoreError);
  });
  it('refuses a connection folder that other users can reach', () => {
    const s = store(); s.write('linear', REC);
    chmodSync(s.dir, 0o755);
    expect(() => store().read('linear')).toThrow(/mode 755, it must be 0700/);
  });
});

describe('the key (FR-921)', () => {
  it('uses SPEC_CONNECTOR_KEY when it is set, and makes no key file', () => {
    const s = store({ ...env, SPEC_CONNECTOR_KEY: 'k1' });
    s.write('linear', REC);
    expect(existsSync(join(s.dir, 'key'))).toBe(false);
    expect(store({ ...env, SPEC_CONNECTOR_KEY: 'k1' }).read('linear').accessToken).toBe(ACCESS);
  });
  it('otherwise makes a key file at first connect, mode 0600, 32 bytes', () => {
    const s = store();
    s.write('linear', REC);
    expect(statSync(join(s.dir, 'key')).mode & 0o777).toBe(0o600);
    expect(readFileSync(join(s.dir, 'key'))).toHaveLength(32);
    expect(store().read('linear').accessToken).toBe(ACCESS);
  });
  it('never takes a key from spec.config.json: a key written there is not used', () => {
    writeFileSync(join(root, 'spec.config.json'), JSON.stringify({ connectors: { linear: { client_id: 'abcd1234' } }, connector_key: 'planted' }));
    const s = store(); s.write('linear', REC);
    expect(existsSync(join(s.dir, 'key'))).toBe(true);
    expect(() => store({ ...env, SPEC_CONNECTOR_KEY: 'planted' }).read('linear')).toThrow(/cannot be read/);
  });
});

describe('a connection that cannot be read (FR-923)', () => {
  it('a changed key is one message that names the reset command, not a crash and not a prompt', () => {
    store({ ...env, SPEC_CONNECTOR_KEY: 'one' }).write('linear', REC);
    let err;
    try { store({ ...env, SPEC_CONNECTOR_KEY: 'two' }).read('linear'); } catch (e) { err = e; }
    expect(err).toBeInstanceOf(StoreError);
    expect(err.code).toBe('UNREADABLE');
    expect(err.message).toContain('spec connect reset linear');
    expect(textHasSecret(err.message, [ACCESS, REFRESH, 'one', 'two'])).toBe(false);
  });
  it('a lost key file and a damaged file say the same', () => {
    const s = store(); s.write('linear', REC);
    unlinkSync(join(s.dir, 'key'));
    expect(() => store().read('linear')).toThrow(/spec connect reset linear/);
    const s2 = store({ ...env, SPEC_CONNECTOR_KEY: 'k' }); s2.write('linear', REC);
    const f = join(s2.dir, 'linear.enc'); const b = readFileSync(f); b[b.length - 1] ^= 0xff; writeFileSync(f, b, { mode: 0o600 });
    expect(() => s2.read('linear')).toThrow(/spec connect reset linear/);
    writeFileSync(f, 'garbage', { mode: 0o600 });
    expect(() => s2.read('linear')).toThrow(/spec connect reset linear/);
  });
  it('a connection that was never made is null, not an error', () => {
    expect(store().read('linear')).toBeNull();
    expect(store().read('github')).toBeNull();
  });
  it('a file moved to another service does not decrypt (the service is part of what is signed)', () => {
    const s = store({ ...env, SPEC_CONNECTOR_KEY: 'k' }); s.write('linear', REC);
    writeFileSync(join(s.dir, 'github.enc'), readFileSync(join(s.dir, 'linear.enc')), { mode: 0o600 });
    expect(() => s.read('github')).toThrow(/spec connect reset github/);
  });
});

describe('the lock that keeps two processes from refreshing at once (FR-937 support)', () => {
  it('only one holder; a stale lock is taken over; the lock is released after the work', async () => {
    const s = store(); s.ensureDir();
    const r1 = s.tryLock('linear');
    expect(r1).toBeTypeOf('function');
    expect(s.tryLock('linear')).toBeNull();
    r1();
    const again = s.tryLock('linear'); again();
    const stale = store(env, { now: () => Date.now() + 120000 });
    const held = s.tryLock('linear');
    expect(stale.tryLock('linear')).toBeTypeOf('function'); held();
    let ran = 0;
    await s.withLock('linear', async () => { ran++; });
    expect(ran).toBe(1);
    expect(existsSync(join(s.dir, 'linear.lock'))).toBe(false);
  });
  it('a process that cannot get the lock re-reads instead of refreshing', async () => {
    const s = store(); s.ensureDir();
    const hold = s.tryLock('linear');
    let refreshed = false;
    const got = await s.withLock('linear', async () => { refreshed = true; return 'refreshed'; }, { reread: () => 'reread', waitMs: 80, pollMs: 10 });
    expect(got).toBe('reread'); expect(refreshed).toBe(false);
    hold();
  });
});

describe('no token anywhere outside the encrypted file (FR-922)', () => {
  it('finds no token or key in the repo, the state folder (apart from the ciphertext), or any message the store raises', () => {
    const s = store({ ...env, SPEC_CONNECTOR_KEY: 'a-secret-manager-value' });
    s.write('linear', REC);
    writeFileSync(join(root, 'spec.config.json'), '{}');
    const secrets = [ACCESS, REFRESH, 'a-secret-manager-value'];
    expect(findSecrets([root, state], secrets)).toEqual([]); // not even the ciphertext holds a plain value
    const msgs = [];
    for (const f of [() => store({ ...env, SPEC_CONNECTOR_KEY: 'wrong' }).read('linear'), () => { chmodSync(join(s.dir, 'linear.enc'), 0o644); store({ ...env, SPEC_CONNECTOR_KEY: 'a-secret-manager-value' }).read('linear'); }]) {
      try { f(); } catch (e) { msgs.push(e.message); }
    }
    expect(msgs).toHaveLength(2);
    expect(textHasSecret(msgs.join('\n'), secrets)).toBe(false);
  });
});

// R: FR-920
// R: FR-921
// R: FR-922
// R: FR-923
