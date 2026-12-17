// Spec 012 FR-1209: the record of what the install wrote, at `.spec-install.json` in the repo root. It is the allowlist the uninstall
// works from (plan 012), so it holds only relative paths, SHA-256 hashes, the version and one boolean: no secret, no absolute path.
import { readFileSync, writeFileSync, renameSync, existsSync, lstatSync, unlinkSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { join } from 'node:path';

export const MANIFEST = '.spec-install.json';
export const sha256 = (buf) => createHash('sha256').update(buf).digest('hex');

/** The manifest, or null when there is none, or { error } when it exists but cannot be read as one. */
export function readManifest(cwd) {
  const p = join(cwd, MANIFEST);
  if (!existsSync(p)) return null;
  try {
    const m = JSON.parse(readFileSync(p, 'utf8'));
    if (!m || m.schema !== 1 || !Array.isArray(m.files)) return { error: `${MANIFEST} is not a manifest this version understands` };
    return m;
  } catch { return { error: `${MANIFEST} is not valid JSON` }; }
}

/**
 * The manifest after a run. Files written this run are recorded with the hash of what was written; files kept from an earlier run
 * keep the hash they had when written (so an edit is still an edit); a file the team already had is never the install's.
 */
export function buildManifest({ cwd, prev, written, version, addedDependency, createdDirs }) {
  const prior = prev && !prev.error ? prev : null;
  const files = new Map((prior ? prior.files : []).map((f) => [f.path, f.sha256]));
  for (const f of written) files.set(f, sha256(readFileSync(join(cwd, f))));
  const dirs = new Set([...(prior && prior.directories ? prior.directories : []), ...createdDirs]);
  return {
    schema: 1,
    version,
    addedDependency: !!(addedDependency || (prior && prior.addedDependency)),
    files: [...files].map(([path, hash]) => ({ path, sha256: hash })).sort((a, b) => a.path.localeCompare(b.path)),
    directories: [...dirs].sort((a, b) => a.split('/').length - b.split('/').length || a.localeCompare(b)),
  };
}

/** Atomic, and never through a link. */
export function writeManifest(cwd, m) {
  const p = join(cwd, MANIFEST);
  try { if (lstatSync(p).isSymbolicLink()) throw new Error(`${MANIFEST} is a symbolic link`); } catch (e) { if (e.code !== 'ENOENT') throw e; }
  const tmp = `${p}.${process.pid}.tmp`;
  writeFileSync(tmp, `${JSON.stringify(m, null, 2)}\n`, { mode: 0o644 });
  try { renameSync(tmp, p); } catch (e) { try { unlinkSync(tmp); } catch { /* gone */ } throw e; }
}
