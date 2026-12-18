// Spec 009 FR-920..FR-923: where a connection's tokens live. Outside the repo, encrypted, written atomically with mode
// 0600 in a directory of mode 0700, opened without following symlinks, and refused if the file is not a regular file owned by
// the current user. The key is SPEC_CONNECTOR_KEY when set, else a key file made at first connect: never spec.config.json.
//
// The key file sits next to the ciphertext, so it protects against the repo, logs, backups and other accounts, not against a
// person or program running as the same user (docs/CONNECT-LINEAR.md says so). SPEC_CONNECTOR_KEY from a secret manager
// is the stronger choice.
import * as nodeFs from 'node:fs';
import { join, dirname } from 'node:path';
import { homedir, userInfo } from 'node:os';
import { createHash, createCipheriv, createDecipheriv, randomBytes, hkdfSync } from 'node:crypto';

const { constants: C } = nodeFs;
const MAGIC = Buffer.from('SPC1');
export const SERVICES = ['linear', 'github'];
// Spec 014: the model key is one more encrypted record under the same key, but it is not a connection to a workspace, so it is not in SERVICES
// (SERVICES drives `connect status`, the Connections rows and the reset commands' wording).
export const RECORDS = [...SERVICES, 'model'];

export class StoreError extends Error {
  constructor(message, code) { super(message); this.name = 'StoreError'; this.code = code; this.exit = 2; }
}

/** One repo checkout is one install: the first 16 hex characters of the SHA-256 of its real path (as the dashboard token does). */
export const installId = (realRoot) => createHash('sha256').update(realRoot).digest('hex').slice(0, 16);

export function stateDirPath(realRoot, env = process.env) {
  const base = env.XDG_STATE_HOME || join(env.HOME || homedir(), '.local', 'state');
  return join(base, 'spec-connectors', installId(realRoot));
}

const RESET = (service) => `spec connect reset ${service}`;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

export class ConnectionStore {
  // io and uid are injectable for tests (a file owned by someone else cannot be made without root).
  constructor({ root, env = process.env, io = nodeFs, uid = typeof process.getuid === 'function' ? process.getuid() : null, now = () => Date.now() } = {}) {
    this.real = io.realpathSync(root);
    this.env = env;
    this.io = io;
    this.uid = uid;
    this.now = now;
    this.dir = stateDirPath(this.real, env);
  }

  // The folder: made with mode 0700 where it does not exist, and refused where it exists with another owner or wider rights.
  ensureDir() {
    const { io } = this;
    io.mkdirSync(dirname(this.dir), { recursive: true, mode: 0o700 });
    try { io.mkdirSync(this.dir, { mode: 0o700 }); } catch (e) { if (e.code !== 'EEXIST') throw e; }
    const st = io.lstatSync(this.dir);
    if (st.isSymbolicLink() || !st.isDirectory()) throw new StoreError(`the connection folder ${this.dir} is not a plain folder: remove it, then connect again`, 'UNSAFE');
    if (this.uid !== null && st.uid !== this.uid) throw new StoreError(`the connection folder ${this.dir} is owned by another user: refusing to use it`, 'UNSAFE');
    if ((st.mode & 0o777) !== 0o700) throw new StoreError(`the connection folder ${this.dir} has mode ${(st.mode & 0o777).toString(8)}, it must be 0700: fix it with chmod 700, or run ${RESET('all')}`, 'UNSAFE');
    return this.dir;
  }

  file(name) { return join(this.dir, name); }

  // Open without following a symlink; the file must be a regular file owned by this user with mode exactly 0600.
  readSafe(name) {
    const { io } = this;
    const file = this.file(name);
    let fd;
    try { fd = io.openSync(file, C.O_RDONLY | C.O_NOFOLLOW); } catch (e) {
      if (e.code === 'ENOENT') return null;
      if (e.code === 'ELOOP') throw new StoreError(`${file} is a symlink: refusing to use it`, 'UNSAFE');
      throw e;
    }
    try {
      const st = io.fstatSync(fd);
      if (!st.isFile()) throw new StoreError(`${file} is not a regular file: refusing to use it`, 'UNSAFE');
      if (this.uid !== null && st.uid !== this.uid) throw new StoreError(`${file} is owned by another user: refusing to use it`, 'UNSAFE');
      if ((st.mode & 0o777) !== 0o600) throw new StoreError(`${file} has mode ${(st.mode & 0o777).toString(8)}, it must be 0600`, 'UNSAFE');
      return io.readFileSync(fd);
    } finally { io.closeSync(fd); }
  }

  // Temp file (O_EXCL, O_NOFOLLOW, 0600) in the same folder, fsynced, renamed over the target.
  writeSafe(name, buf) {
    const { io } = this;
    this.ensureDir();
    const file = this.file(name);
    let st = null;
    try { st = io.lstatSync(file); } catch (e) { if (e.code !== 'ENOENT') throw e; }
    if (st && st.isSymbolicLink()) throw new StoreError(`${file} is a symlink: refusing to write it`, 'UNSAFE');
    const tmp = join(this.dir, `.${name}.${randomBytes(8).toString('hex')}.tmp`);
    const fd = io.openSync(tmp, C.O_WRONLY | C.O_CREAT | C.O_EXCL | C.O_NOFOLLOW, 0o600);
    try {
      try {
        io.fchmodSync(fd, 0o600);
        let off = 0;
        while (off < buf.length) off += io.writeSync(fd, buf, off, buf.length - off);
        io.fsyncSync(fd);
      } finally { io.closeSync(fd); }
      io.renameSync(tmp, file);
      try { const d = io.openSync(this.dir, C.O_RDONLY); try { io.fsyncSync(d); } finally { io.closeSync(d); } } catch { /* best effort */ }
    } catch (e) { try { io.unlinkSync(tmp); } catch { /* gone */ } throw e; }
  }

  // The 32-byte key. SPEC_CONNECTOR_KEY when set (stretched with HKDF, so any secret-manager value works); otherwise the key
  // file, made with `create` at first connect. Never read from spec.config.json.
  key({ create = false } = {}) {
    const fromEnv = this.env.SPEC_CONNECTOR_KEY;
    if (fromEnv) return Buffer.from(hkdfSync('sha256', Buffer.from(fromEnv, 'utf8'), Buffer.from('spec-connectors'), Buffer.from('aes-256-gcm'), 32));
    this.ensureDir();
    const have = this.readSafe('key');
    if (have) {
      if (have.length !== 32) throw new StoreError(`the connection key file is damaged: run ${RESET('all')} and connect again`, 'UNREADABLE');
      return have;
    }
    if (!create) return null;
    const k = randomBytes(32);
    try {
      const fd = this.io.openSync(this.file('key'), C.O_WRONLY | C.O_CREAT | C.O_EXCL | C.O_NOFOLLOW, 0o600);
      try { this.io.fchmodSync(fd, 0o600); this.io.writeSync(fd, k, 0, 32); this.io.fsyncSync(fd); } finally { this.io.closeSync(fd); }
    } catch (e) {
      if (e.code === 'EEXIST') return this.key({ create: false }); // another process made it a moment ago
      throw e;
    }
    return k;
  }

  aad(service) { return Buffer.from(`spec-connectors:${service}:${installId(this.real)}`); }

  /** Encrypt one connection's record (a plain object) with AES-256-GCM and write it atomically. */
  write(service, record) {
    if (!RECORDS.includes(service)) throw new Error(`unknown connection "${service}"`);
    const key = this.key({ create: true });
    const iv = randomBytes(12);
    const c = createCipheriv('aes-256-gcm', key, iv);
    c.setAAD(this.aad(service));
    const body = Buffer.concat([c.update(JSON.stringify(record), 'utf8'), c.final()]);
    this.writeSafe(`${service}.enc`, Buffer.concat([MAGIC, iv, c.getAuthTag(), body]));
  }

  /** The record, or null when there is no connection. A lost key or a damaged file is one StoreError naming the reset command (FR-923). */
  read(service) {
    this.ensureDirIfPresent();
    const blob = this.readSafe(`${service}.enc`);
    if (!blob) return null;
    const bad = () => new StoreError(`The stored ${service} connection cannot be read (the key was lost or changed, or the file is damaged). Run \`${RESET(service)}\` and connect again.`, 'UNREADABLE');
    let key;
    try { key = this.key({ create: false }); } catch { throw bad(); }
    if (!key || blob.length < MAGIC.length + 12 + 16 || !blob.subarray(0, 4).equals(MAGIC)) throw bad();
    try {
      const d = createDecipheriv('aes-256-gcm', key, blob.subarray(4, 16));
      d.setAAD(this.aad(service));
      d.setAuthTag(blob.subarray(16, 32));
      return JSON.parse(Buffer.concat([d.update(blob.subarray(32)), d.final()]).toString('utf8'));
    } catch { throw bad(); }
  }

  ensureDirIfPresent() { if (this.io.existsSync(this.dir)) this.ensureDir(); }

  exists(service) { return this.io.existsSync(this.file(`${service}.enc`)); }

  /** Delete one stored connection (and the key file, when no connection is left and the key came from the file). */
  remove(service) {
    for (const f of [`${service}.enc`]) { try { this.io.unlinkSync(this.file(f)); } catch (e) { if (e.code !== 'ENOENT') throw e; } }
    if (!RECORDS.some((s) => this.exists(s))) { try { this.io.unlinkSync(this.file('key')); } catch (e) { if (e.code !== 'ENOENT') throw e; } }
  }

  /**
   * FR-961: the operator path is authorized only by owning the operating-system account that owns the state folder. A folder
   * that is missing is fine (nothing to reset); one owned by another account is refused, and nothing in spec.config.json can
   * change that.
   */
  assertOwned() {
    let st;
    try { st = this.io.lstatSync(this.dir); } catch (e) { if (e.code === 'ENOENT') return; throw e; }
    if (st.isSymbolicLink() || !st.isDirectory()) throw new StoreError(`the connection folder ${this.dir} is not a plain folder: remove it by hand`, 'UNSAFE');
    if (this.uid !== null && st.uid !== this.uid) throw new StoreError(`the connection folder ${this.dir} belongs to another account: only that account can reset or revoke it`, 'NOT_OWNER');
  }

  /** FR-962: one line per reset, revoke and safe-mode start in connections.log: the time, the operating-system user, what was done. Never a secret. */
  appendLog(action, detail = '') {
    try {
      this.ensureDir();
      const user = (() => { try { return userInfo().username; } catch { return String(this.uid ?? 'unknown'); } })();
      const clean = (x) => String(x).replace(/[\r\n]+/g, ' ').slice(0, 200);
      const fd = this.io.openSync(this.file('connections.log'), C.O_WRONLY | C.O_CREAT | C.O_APPEND | C.O_NOFOLLOW, 0o600);
      try { this.io.writeSync(fd, `${new Date(this.now()).toISOString()} user=${clean(user)} ${clean(action)}${detail ? ` ${clean(detail)}` : ''}\n`); } finally { this.io.closeSync(fd); }
      return true;
    } catch { return false; } // a log that cannot be written never stops the operator's way in
  }

  /** Delete every stored connection and the key file. */
  removeAll() {
    for (const s of RECORDS) { try { this.io.unlinkSync(this.file(`${s}.enc`)); } catch (e) { if (e.code !== 'ENOENT') throw e; } }
    try { this.io.unlinkSync(this.file('key')); } catch (e) { if (e.code !== 'ENOENT') throw e; }
  }

  // -- the refresh lock (FR-937): one process refreshes at a time ------------------------------------------------
  /** Take `<service>.lock` with O_EXCL; null when another process holds it (a lock older than staleMs is taken over). */
  tryLock(service, { staleMs = 30000 } = {}) {
    const { io } = this;
    this.ensureDir();
    const file = this.file(`${service}.lock`);
    for (let attempt = 0; attempt < 2; attempt++) {
      try {
        const fd = io.openSync(file, C.O_WRONLY | C.O_CREAT | C.O_EXCL | C.O_NOFOLLOW, 0o600);
        try { io.writeSync(fd, `${process.pid} ${this.now()}\n`); } finally { io.closeSync(fd); }
        return () => { try { io.unlinkSync(file); } catch { /* already gone */ } };
      } catch (e) {
        if (e.code !== 'EEXIST') throw e;
        let age = 0;
        try { age = this.now() - io.lstatSync(file).mtimeMs; } catch { continue; }
        if (age > staleMs) { try { io.unlinkSync(file); } catch { /* raced */ } continue; }
        return null;
      }
    }
    return null;
  }

  /** Run fn while holding the lock (fn re-reads the store first, so a refresh another process just made is not repeated).
   *  A process that cannot get the lock within waitMs runs `reread` instead and never refreshes beside the holder. */
  async withLock(service, fn, { reread, waitMs = 2000, pollMs = 25, staleMs = 30000 } = {}) {
    let release = this.tryLock(service, { staleMs });
    const until = Date.now() + waitMs;
    while (!release && Date.now() < until) { await sleep(pollMs); release = this.tryLock(service, { staleMs }); }
    if (!release) return reread ? reread() : fn();
    try { return await fn(); } finally { release(); }
  }
}
