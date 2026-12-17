// Spec 012 FR-1214..FR-1218: take back what the install added, and nothing else.
//
// The ALLOWLIST comes from CODE: the fixed set of files this installer can write (plannedFiles plus the carried pages). The manifest
// (.spec-install.json) is a file in a repo, and a file in a repo can be edited by a pull request, so it can only NARROW that set: a recorded
// path outside it is refused even with a matching hash. Each recorded path is also checked again before anything is touched (relative,
// inside the repo, no protected folder at any depth in any letter case, not a link), and again just before each unlink.
import { existsSync, lstatSync, readFileSync, readdirSync, rmdirSync, unlinkSync } from 'node:fs';
import { join, normalize, isAbsolute, sep, dirname } from 'node:path';
import { MANIFEST, readManifest, sha256, writeManifest } from './manifest.mjs';
import { OWN_PACKAGE, npmCommand, npmFailure, defaultExec } from './checks.mjs';
import { escapes } from './guard.mjs';
import { plan as initPlan, plannedFiles } from './init.mjs';
import { kitExtra } from './install.mjs';
import { connectionStatuses, statusText } from '../src/connectors/status.mjs';

const NEVER = ['specs', 'report', '.git', 'node_modules'];
const NEVER_FILES = ['package.json', 'package-lock.json', MANIFEST];

/** The fixed set of files the installer can write, and the folders above them: the only things an uninstall may ever touch. */
export const allowedFiles = () => new Set(plannedFiles(kitExtra()));
export const allowedDirs = () => { const d = new Set(); for (const f of allowedFiles()) { const p = f.split('/').slice(0, -1); for (let i = 1; i <= p.length; i++) d.add(p.slice(0, i).join('/')); } return d; };

// One path segment as a file system may see it: case folded, trailing dots and spaces dropped (Windows), and the 8.3 short name of .git.
const fold = (seg) => seg.toLowerCase().replace(/[. ]+$/, '');
const protectedSeg = (seg) => { const f = fold(seg); return NEVER.includes(f) || /^(git|node_m|specs|report)~\d+$/.test(f); };

/** Why a recorded path may not be touched, or null when it may. `allowed` is the code's set (default: the installer's own). */
export function refusal(cwd, rel, allowed = allowedFiles()) {
  if (typeof rel !== 'string' || !rel || isAbsolute(rel) || /^[A-Za-z]:/.test(rel) || rel.includes('\0')) return 'it is not a path inside this repository';
  const parts = rel.split(/[\\/]+/);
  if (parts.includes('..') || parts.includes('.') || normalize(rel).split(sep).includes('..')) return 'it climbs out of this repository';
  const bad = parts.find(protectedSeg);
  if (bad) return `${bad} is yours: the uninstall never touches it, at any depth`;
  if (NEVER_FILES.some((n) => fold(rel) === fold(n))) return `${rel} is not a kit file`;
  if (allowed && !allowed.has(rel)) return 'it is not a file this installer can write, so the record cannot ask for it to be removed';
  return null;
}
const isLinkOrUnder = (cwd, rel) => {
  const parts = rel.split('/'); let cur = cwd;
  for (const p of parts) { cur = join(cur, p); let st; try { st = lstatSync(cur); } catch { return false; } if (st.isSymbolicLink()) return true; }
  return false;
};

/** The plan: what is removed, what is kept and why, what is refused. Reads only. */
export function planUninstall({ cwd, manifest, discardEdits = false }) {
  const remove = []; const keep = []; const refuse = [];
  for (const f of manifest.files) {
    const why = refusal(cwd, f.path);
    if (why) { refuse.push({ path: String(f.path), why }); continue; }
    const p = join(cwd, f.path);
    if (!existsSync(p) && !isLinkOrUnder(cwd, f.path)) continue; // already gone: nothing to do
    if (isLinkOrUnder(cwd, f.path) || escapes(cwd, dirname(p))) { keep.push({ path: f.path, why: 'it is a symbolic link, or sits under one, and the uninstall never follows a link' }); continue; }
    let same = false;
    try { same = sha256(readFileSync(p)) === f.sha256; } catch { /* unreadable: keep */ }
    if (same || discardEdits) remove.push({ path: f.path, edited: !same });
    else keep.push({ path: f.path, why: 'you changed it, so it is yours now; delete it yourself or run `spec uninstall --discard-edits`', edited: true });
  }
  return { remove, keep, refuse };
}

const isEmptyDir = (p) => { try { return lstatSync(p).isDirectory() && readdirSync(p).length === 0; } catch { return false; } };

/**
 * `spec uninstall`. `ask` takes a question and returns the person's answer; with no TTY and no --yes it is never reached (the plan is
 * printed and nothing is removed). `connections` is the hook that lists stored connections (FR-1217), supplied by the CLI.
 */
export async function uninstall({ cwd, yes = false, dryRun = false, discardEdits = false, connections = false, store = null, ask, exec = defaultExec, out, err, hooks = {} }) {
  const manifest = readManifest(cwd);
  if (manifest && manifest.error) { err(`${manifest.error}, so nothing was removed.`); return 2; }
  if (!manifest) return noRecord({ cwd, store, out });
  const plan = planUninstall({ cwd, manifest, discardEdits });
  const depName = OWN_PACKAGE.name;
  const dropDependency = manifest.addedDependency === true;
  for (const r of plan.remove) out(`remove  ${r.path}${r.edited ? ' (you changed it; removed because of --discard-edits)' : ''}`);
  for (const k of plan.keep) out(`keep    ${k.path} (${k.why})`);
  for (const r of plan.refuse) out(`refuse  ${r.path} (${r.why}; it is in the record but is not the install's to remove)`);
  if (dropDependency) out(`remove  the dev dependency ${depName} from package.json (the install added it)`);
  else out(`keep    the dependency ${depName} in package.json (it was there before the install)`);
  if (!plan.remove.length && !dropDependency) out('Nothing to remove.');
  if (dryRun) { connectionNote({ store, connections, dryRun, out }); out('This was a dry run: nothing was removed.'); return 0; }
  const nothing = !plan.remove.length && !dropDependency;
  if (nothing && (plan.keep.length || plan.refuse.length)) { connectionNote({ store, connections: false, out }); return 0; }
  if (!yes && !nothing) {
    const a = ask ? String(await ask('Remove these now? [y/N] ')).trim().toLowerCase() : '';
    if (a !== 'y' && a !== 'yes') { out('Nothing was removed.'); return 0; }
  }

  // The dependency first: if npm fails, every file is still in place and the person can try again.
  let depRemoved = false;
  if (dropDependency) {
    const r = await exec(npmCommand(), ['uninstall', depName], { cwd });
    if (r.code !== 0) { const f = npmFailure(r.stderr, r.stdout); err(`${f.found}\n${f.why.replace('Nothing was changed: package.json is as you had it and no kit file was written.', 'Nothing was removed.')}\n${f.fix}`); return 1; }
    depRemoved = true;
  }
  const removed = [];
  for (const r of plan.remove) {
    const p = join(cwd, r.path);
    if (hooks.beforeRemove) hooks.beforeRemove(p, r.path);
    // L7: look again, right before the unlink. Between the plan and now the file may have been swapped for a link, or changed.
    let st = null; try { st = lstatSync(p); } catch { /* gone */ }
    if (!st) continue;
    let same = false; try { same = !st.isSymbolicLink() && st.isFile() && sha256(readFileSync(p)) === manifest.files.find((f) => f.path === r.path).sha256; } catch { /* unreadable */ }
    if (st.isSymbolicLink() || !st.isFile() || isLinkOrUnder(cwd, r.path) || (!same && !r.edited)) { err(`kept ${r.path}: it changed while the uninstall ran (a link, or different content), so it was not removed`); continue; }
    try { unlinkSync(p); removed.push(r.path); } catch (e) { err(`could not remove ${r.path}: ${e.code || 'error'}`); }
  }
  // Folders the install made, deepest first, and only when they are empty now.
  const okDirs = allowedDirs();
  const dirs = [...(manifest.directories || [])].filter((d) => okDirs.has(d) && !refusal(cwd, d, null)).sort((a, b) => b.split('/').length - a.split('/').length);
  const droppedDirs = [];
  for (const d of dirs) { const p = join(cwd, d); if (!isLinkOrUnder(cwd, d) && isEmptyDir(p)) { try { rmdirSync(p); droppedDirs.push(d); } catch { /* not ours to force */ } } }

  // The record keeps what is left (the files kept, the folders still there), and goes when nothing is left.
  const left = manifest.files.filter((f) => !removed.includes(f.path) && existsSync(join(cwd, f.path)) && !plan.refuse.some((r) => r.path === f.path));
  const stillDirs = (manifest.directories || []).filter((d) => !droppedDirs.includes(d) && existsSync(join(cwd, d)));
  if (left.length) writeManifest(cwd, { ...manifest, addedDependency: depRemoved ? false : manifest.addedDependency, files: left, directories: stillDirs });
  else { try { unlinkSync(join(cwd, MANIFEST)); } catch { /* gone */ } }
  connectionNote({ store, connections, out });
  out(`Removed ${removed.length} file${removed.length === 1 ? '' : 's'}${droppedDirs.length ? ` and ${droppedDirs.length} empty folder${droppedDirs.length === 1 ? '' : 's'}` : ''}${depRemoved ? ' and the dev dependency' : ''}. Your specs, reports, settings you changed and git history were not touched.`);
  return 0;
}

const REVOKE = ['spec connect revoke linear', 'spec connect revoke github', 'spec connect reset all'];

/**
 * FR-1217: stored connections live OUTSIDE the repo (spec 009 FR-920), so the uninstall lists them and leaves them. A revoke needs the
 * network and a reset is the operator's choice, so the local `reset all` runs only when asked for with --connections.
 */
function connectionNote({ store, connections, dryRun = false, out }) {
  if (!store) return;
  const rows = connectionStatuses(store).filter((r) => r.state !== 'not connected');
  if (!rows.length) { out('Stored connections: none for this repository.'); return; }
  out('Stored connections (they live outside this repository, so the uninstall leaves them):');
  out(statusText(rows).split('\n').map((l) => `  ${l}`).join('\n'));
  out(`To remove them: \`${REVOKE[0]}\` and \`${REVOKE[1]}\` tell the service to end the grant (they need the network); \`${REVOKE[2]}\` deletes the copies on this machine and needs no network.`);
  if (!connections) return;
  if (dryRun) { out('With --connections it would delete every stored connection and the connection key on this machine (spec connect reset all).'); return; }
  try { store.assertOwned(); store.removeAll(); store.appendLog('reset', 'all (spec uninstall --connections)'); out('Deleted every stored connection and the connection key on this machine. The grants at Linear and GitHub are still there until you run the revoke commands.'); } catch (e) { out(`The stored connections were not deleted: ${e.message}. Run \`${REVOKE[2]}\`.`); }
}

/** FR-1218: no record (an install from before spec 012, or a deleted record). Name what it recognises and remove nothing. */
function noRecord({ cwd, store, out }) {
  out(`There is no ${MANIFEST} here: this install was made before the record existed, or the record was deleted.`);
  const same = initPlan({ cwd, extra: kitExtra() }).filter((p) => p.action === 'keep' && p.reason === 'unchanged').map((p) => p.dest);
  if (same.length) {
    out('These files are byte for byte what the install writes (the plan below is the same list). If they are not yours, remove them by hand:');
    for (const f of same) out(`by hand  ${f}`);
  } else out('No file here is byte for byte what the install writes.');
  connectionNote({ store, connections: false, out });
  if (store) out(`Stored connections are not touched without a record; \`${REVOKE[2]}\` removes the copies on this machine.`);
  out('Nothing was removed.');
  return 0;
}
