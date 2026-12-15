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
      io.fsyncSync(fd);
    } finally { io.closeSync(fd); }
    io.renameSync(tmp, file);
  } catch (e) {
    try { io.unlinkSync(tmp); } catch { /* already gone */ }
    throw e;
  }
}
