// One safe write for every file the engine puts in a spec folder (spec 006 FR-680, FR-687..689):
// a planted symlink there must not make a write land somewhere else, and a crash mid-write
// must not corrupt the file. The text goes to a random-named temp file in the same folder
// (O_CREAT|O_EXCL|O_NOFOLLOW), is fsynced, then renamed over the target.
import * as nodeFs from 'node:fs';
import { join } from 'node:path';
import { randomBytes } from 'node:crypto';

const { constants } = nodeFs;

export function safeWrite(dir, name, text, { io = nodeFs } = {}) {
  if (!/^[A-Za-z0-9._-]+$/.test(name) || name === '.' || name === '..') throw new Error(`unsafe file name: ${name}`);
  const file = join(dir, name);
  let st = null;
  try { st = io.lstatSync(file); } catch (e) { if (e.code !== 'ENOENT') throw e; }
  if (st && st.isSymbolicLink()) throw new Error(`refusing to write ${name}: it is a symlink`);
  const tmp = join(dir, `.${name}.${randomBytes(8).toString('hex')}.tmp`);
  let fd;
  try {
    fd = io.openSync(tmp, constants.O_WRONLY | constants.O_CREAT | constants.O_EXCL | constants.O_NOFOLLOW, 0o644);
  } catch (e) {
    if (e.code === 'ELOOP') throw new Error(`refusing to write ${name}: it is a symlink`);
    throw e;
  }
  try {
    try {
      const buf = Buffer.from(String(text), 'utf8');
      let off = 0;
      while (off < buf.length) off += io.writeSync(fd, buf, off, buf.length - off);
      if (st) io.fchmodSync(fd, st.mode & 0o7777); // the target keeps its mode (FR-695)
      io.fsyncSync(fd);
    } finally { io.closeSync(fd); }
    io.renameSync(tmp, file);
    // fsync the folder so the rename itself survives a crash; a platform that cannot is not an error
    try { const dfd = io.openSync(dir, constants.O_RDONLY); try { io.fsyncSync(dfd); } finally { io.closeSync(dfd); } } catch { /* best effort */ }
  } catch (e) {
    try { io.unlinkSync(tmp); } catch { /* already gone */ }
    throw e;
  }
}

// Our own temp names, and only those: .<name>.<16 hex>.tmp
const OWN_TMP = /^\.[A-Za-z0-9._-]+\.[0-9a-f]{16}\.tmp$/;

// Deletes temp files a crashed safe-write left behind, once they are older than a minute (FR-695).
export function sweepStaleTmp(dir, { now = Date.now(), maxAgeMs = 60000, io = nodeFs } = {}) {
  let names;
  try { names = io.readdirSync(dir); } catch { return 0; }
  let n = 0;
  for (const name of names) {
    if (!OWN_TMP.test(name)) continue;
    try {
      const st = io.lstatSync(join(dir, name));
      if (st.isFile() && now - st.mtimeMs > maxAgeMs) { io.unlinkSync(join(dir, name)); n++; }
    } catch { /* gone already */ }
  }
  return n;
}
