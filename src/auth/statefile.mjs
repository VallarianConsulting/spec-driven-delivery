// Spec 013 FR-1261, FR-1272: the ONE rule for what a sign-in state file may be, lifted unchanged from the code that guards the
// persisted dashboard token (spec 006 FR-737): opened without following a symlink, a regular file, owned by the current user, mode
// exactly 0600, written atomically. A file that fails is REFUSED and never repaired; the way out is `spec auth reset`.
import { openSync, closeSync, fstatSync, readFileSync, writeSync, fsyncSync, renameSync, unlinkSync, mkdirSync, lstatSync, statSync, constants as fsc } from 'node:fs';
import { createHash, randomBytes } from 'node:crypto';
import { homedir } from 'node:os';
import { join, dirname } from 'node:path';

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
/** Is a process with this id alive? A permission error means it is. */
const pidAlive = (pid) => { if (!Number.isInteger(pid) || pid <= 0) return false; try { process.kill(pid, 0); return true; } catch (e) { return e.code === 'EPERM'; } };
const myUid = () => (typeof process.getuid === 'function' ? process.getuid() : null);

/** Where the dashboard keeps its state, outside the repo: $XDG_STATE_HOME/spec-dashboard/<first 16 hex of sha256(repo root)>/ (~/.local/state if unset). */
export function stateDir(realRoot, env = process.env) {
  const base = env.XDG_STATE_HOME || join(homedir(), '.local', 'state');
  return join(base, 'spec-dashboard', createHash('sha256').update(realRoot).digest('hex').slice(0, 16));
}

export class StateFileError extends Error {
  constructor(file, problem) {
    super(`${problem}. The public side of the dashboard is closed until this is fixed (local requests are not affected). Fix: run \`spec auth reset\` on this machine, which deletes the access list, every session and every pending link, then \`spec auth allow <github-login>\` again.`);
    this.name = 'StateFileError';
    this.file = file;
    this.exit = 2;
  }
}

/**
 * Open `file` for reading under the rules above and return its text, or null when it does not exist. The messages are the ones the token
 * file has always given (the dashboard tests pin them); `label` is the only word that differs.
 */
export function readChecked(file, label, { uid = myUid() } = {}) {
  let fd;
  try { fd = openSync(file, fsc.O_RDONLY | fsc.O_NOFOLLOW); } catch (e) {
    if (e.code === 'ELOOP') throw new Error(`${label} ${file} is a symlink; refusing to use it`);
    if (e.code === 'ENOENT') return null;
    throw e;
  }
  try {
    const st = fstatSync(fd);
    if (!st.isFile()) throw new Error(`${label} ${file} is not a regular file`);
    if (uid !== null && st.uid !== uid) throw new Error(`${label} ${file} is owned by uid ${st.uid}, not this user; refusing to use it`);
    if ((st.mode & 0o777) !== 0o600) throw new Error(`${label} ${file} has mode ${(st.mode & 0o777).toString(8)}, must be exactly 0600; fix or delete it`);
    return readFileSync(fd, 'utf8');
  } finally { closeSync(fd); }
}

/** Make `file` with mode 0600 and `text` in it, only if it does not exist (O_EXCL), never through a link. */
export function createPrivate(file, text) {
  const w = openSync(file, fsc.O_WRONLY | fsc.O_CREAT | fsc.O_EXCL | fsc.O_NOFOLLOW, 0o600);
  try { writeSync(w, text); } finally { closeSync(w); }
}

/** The state folder: made 0700, and refused when it is a link, not a folder, or another account's. */
export function ensureDir(dir, { uid = myUid() } = {}) {
  mkdirSync(dir, { recursive: true, mode: 0o700 });
  const st = lstatSync(dir);
  if (st.isSymbolicLink() || !st.isDirectory()) throw new StateFileError(dir, `the state folder ${dir} is not a plain folder`);
  if (uid !== null && st.uid !== uid) throw new StateFileError(dir, `the state folder ${dir} belongs to another account: only that account can change who may sign in`);
  // Audit L5: an existing folder must be exactly 0700 too, or another account could read the sign-in files or plant one. It is never repaired.
  if ((st.mode & 0o777) !== 0o700) throw new StateFileError(dir, `the state folder ${dir} has mode ${(st.mode & 0o777).toString(8)}, must be exactly 0700; fix or delete it`);
}

/** The same checks as ensureDir for a folder that may not exist yet: nothing is made. Returns null when it is fine or absent, else the StateFileError. */
export function dirProblem(dir, { uid = myUid() } = {}) {
  let st; try { st = lstatSync(dir); } catch { return null; }
  if (st.isSymbolicLink() || !st.isDirectory()) return new StateFileError(dir, `the state folder ${dir} is not a plain folder`);
  if (uid !== null && st.uid !== uid) return new StateFileError(dir, `the state folder ${dir} belongs to another account`);
  if ((st.mode & 0o777) !== 0o700) return new StateFileError(dir, `the state folder ${dir} has mode ${(st.mode & 0o777).toString(8)}, must be exactly 0700; fix or delete it`);
  return null;
}

/** Write `text` to `file` atomically: a private temp file in the same folder, flushed, then renamed over it. */
export function writeAtomic(file, text) {
  const tmp = `${file}.${process.pid}.${randomBytes(6).toString('hex')}.tmp`;
  const fd = openSync(tmp, fsc.O_WRONLY | fsc.O_CREAT | fsc.O_EXCL | fsc.O_NOFOLLOW, 0o600);
  try { writeSync(fd, text); fsyncSync(fd); } catch (e) { closeSync(fd); try { unlinkSync(tmp); } catch { /* gone */ } throw e; }
  closeSync(fd);
  try { renameSync(tmp, file); } catch (e) { try { unlinkSync(tmp); } catch { /* gone */ } throw e; }
}

/** One JSON state file: sessions, the access list or the links. `read` is synchronous; `update` takes a lock for the few milliseconds of the write. */
export class JsonStateFile {
  constructor(file, { empty, uid = myUid(), staleMs = 10000, waitMs = 3000 } = {}) {
    Object.assign(this, { file, empty, uid, staleMs, waitMs });
  }

  /** The state, or the empty state when there is no file. Throws StateFileError when the file fails the rules; it never repairs it. */
  read() {
    let text;
    try { text = readChecked(this.file, 'sign-in file', { uid: this.uid }); } catch (e) { throw e instanceof StateFileError ? e : new StateFileError(this.file, e.message); }
    if (text === null) return this.empty();
    try { const v = JSON.parse(text); if (v === null || typeof v !== 'object' || Array.isArray(v)) throw new Error('shape'); return v; } catch {
      throw new StateFileError(this.file, `the sign-in file ${this.file} is not valid JSON`);
    }
  }

  async #lock() {
    const lock = `${this.file}.lock`;
    const until = Date.now() + this.waitMs;
    for (;;) {
      try { createPrivate(lock, String(process.pid)); return lock; } catch (e) {
        if (e.code !== 'EEXIST') throw e;
        // Audit L5: a lock is taken over only when it is old AND the process that made it is dead.
        try { if (Date.now() - statSync(lock).mtimeMs > this.staleMs && !pidAlive(Number(readFileSync(lock, 'utf8').trim()))) { unlinkSync(lock); continue; } } catch { continue; }
        if (Date.now() > until) throw new StateFileError(this.file, `the sign-in file ${this.file} is busy (another process is changing it)`);
        await sleep(5);
      }
    }
  }

  /** Read, let `fn` return the new state (or mutate and return nothing), write it atomically. Resolves to what was written. */
  async update(fn) {
    ensureDir(dirname(this.file), { uid: this.uid });
    const lock = await this.#lock();
    try {
      const cur = this.read();
      const next = fn(structuredClone(cur)) ?? null;
      const out = next === null ? cur : next;
      writeAtomic(this.file, `${JSON.stringify(out, null, 2)}\n`);
      return out;
    } finally { try { unlinkSync(lock); } catch { /* gone */ } }
  }
}
