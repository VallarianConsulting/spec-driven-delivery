// Spec 013 FR-1269: one line per operator command, sign-in, refusal, sign-out, link use and session expiry, in `auth.log` in the state
// folder. A line holds the time, the operating-system user (for an operator command) and what happened. NEVER a session value, a
// code, a link, a token or a device code: callers pass only logins and words, and every field is flattened to one safe line.
import { openSync, writeSync, closeSync, fstatSync, constants as fsc } from 'node:fs';
import { userInfo } from 'node:os';
import { join } from 'node:path';
import { ensureDir } from './statefile.mjs';

const clean = (x) => String(x ?? '').replace(/[\r\n\0]+/g, ' ').slice(0, 200);

export class AuthLog {
  constructor(dir, { now = () => Date.now() } = {}) { this.dir = dir; this.now = now; this.file = join(dir, 'auth.log'); }

  /** `os: true` adds the operating-system user, for what an operator did at a terminal. Returns whether the line was written. */
  append(event, detail = '', { os = false } = {}) {
    try {
      ensureDir(this.dir);
      const user = os ? ` user=${clean((() => { try { return userInfo().username; } catch { return typeof process.getuid === 'function' ? process.getuid() : 'unknown'; } })())}` : '';
      const fd = openSync(this.file, fsc.O_WRONLY | fsc.O_CREAT | fsc.O_APPEND | fsc.O_NOFOLLOW, 0o600);
      try {
        // Audit L5: an existing log must be a regular file of ours with mode exactly 0600, or nothing is written to it (never repaired).
        const st = fstatSync(fd);
        if (!st.isFile() || (st.mode & 0o777) !== 0o600 || (typeof process.getuid === 'function' && st.uid !== process.getuid())) return false;
        writeSync(fd, `${new Date(this.now()).toISOString()}${user} ${clean(event)}${detail ? ` ${clean(detail)}` : ''}\n`);
      } finally { closeSync(fd); }
      return true;
    } catch { return false; } // a log that cannot be written never stops a person getting in
  }
}
