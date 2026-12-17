// Shared by the kit's init and install (spec 012 plan, "links"): the two questions about a path that decide whether the kit may write there.
import { existsSync, lstatSync, realpathSync } from 'node:fs';
import { dirname, sep } from 'node:path';

export const isLink = (p) => { try { return lstatSync(p).isSymbolicLink(); } catch { return false; } };

/** True when the nearest existing ancestor of dir resolves outside cwd (a symlinked directory). */
export function escapes(cwd, dir) {
  let probe = dir;
  while (!existsSync(probe)) { const up = dirname(probe); if (up === probe) return false; probe = up; }
  const base = realpathSync(cwd);
  const real = realpathSync(probe);
  return real !== base && !real.startsWith(base + sep);
}
