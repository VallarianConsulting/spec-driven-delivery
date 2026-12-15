// One safe write for every file the engine puts in a spec folder (spec 006 FR-680):
// a planted symlink there must not make a write land somewhere else.
import { openSync, writeSync, closeSync, lstatSync, constants } from 'node:fs';
import { join } from 'node:path';

export function safeWrite(dir, name, text) {
  if (!/^[A-Za-z0-9._-]+$/.test(name) || name === '.' || name === '..') throw new Error(`unsafe file name: ${name}`);
  const file = join(dir, name);
  let st = null;
  try { st = lstatSync(file); } catch (e) { if (e.code !== 'ENOENT') throw e; }
  if (st && st.isSymbolicLink()) throw new Error(`refusing to write ${name}: it is a symlink`);
  let fd;
  try {
    fd = openSync(file, constants.O_WRONLY | constants.O_CREAT | constants.O_TRUNC | constants.O_NOFOLLOW, 0o644);
  } catch (e) {
    if (e.code === 'ELOOP') throw new Error(`refusing to write ${name}: it is a symlink`);
    throw e;
  }
  try { writeSync(fd, text); } finally { closeSync(fd); }
}
