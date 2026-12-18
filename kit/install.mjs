#!/usr/bin/env node
// Spec 012: the one install command. `npx --yes github:VallarianConsulting/spec-driven-delivery install` (and, once the package is
// on npm, `npx @vallarian/spec-driven-delivery install`) runs this file. The word `install` is optional.
//
// The order, and why (plan 012): 1. every check, read only, all reported; 2. the dependency; 3. the kit files; 4. the next steps.
import { realpathSync, readFileSync, writeFileSync, existsSync, lstatSync, rmSync, unlinkSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { pathToFileURL } from 'node:url';
import { init, plan, plannedFiles } from './init.mjs';
import { MANIFEST, readManifest, buildManifest, writeManifest } from './manifest.mjs';
import { runChecks, formatCheck, formatFailure, defaultExec, npmFailure, npmCommand, OWN_PACKAGE, MESSAGES } from './checks.mjs';

export const USAGE = 'usage: spec-driven-delivery [install] [--dry-run] [--force] [--skip-checks]';
// Fixed in code (FR-1207): the one network call is npm's, for this source. Switched to the package name when it is published.
// FR-1211: the guide the team reads is the guide of the version they installed, copied from THIS package's docs/GUIDE.md: one source, no second copy.
// The connect pages and the sign-in page are carried with it because the guide sends the reader to them, and a page that is not in the repo is a dead pointer.
const PACKAGE_ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
export const CARRIED = ['docs/GUIDE.md', 'docs/CONNECT-LINEAR.md', 'docs/CONNECT-GITHUB.md', 'docs/SIGN-IN.md'];
/** Every file the install writes, relative to the repo, and the record of them: what the link check and doctor look at. */
export const kitFiles = () => [...plannedFiles(carried()), MANIFEST];
export const kitExtra = () => carried();
const carried = () => CARRIED.map((dest) => [dest, () => readFileSync(join(PACKAGE_ROOT, dest))]);
export const SOURCE = 'github:VallarianConsulting/spec-driven-delivery';
const FLAGS = ['--dry-run', '--force', '--skip-checks', '--help', '-h'];

export async function main(argv, { cwd = process.cwd(), out = (s) => console.log(s), err = (s) => console.error(s), exec = defaultExec, nodeVersion, canWrite } = {}) {
  const args = argv[0] === 'install' ? argv.slice(1) : argv;
  if (args.includes('--help') || args.includes('-h')) { out(USAGE); return 0; }
  const unknown = args.filter((a) => !FLAGS.includes(a));
  if (unknown.length) { err(`unknown argument "${unknown[0]}": it is not one this command takes.\n${USAGE}`); return 2; }
  const force = args.includes('--force');

  // The guide and the pages it points to come out of this very package (FR-1211). A copy that lacks one is damaged: say so, write nothing.
  const lacking = CARRIED.filter((f) => !existsSync(join(PACKAGE_ROOT, f)));
  if (lacking.length) { err(formatFailure({ id: 'package', ...MESSAGES['package-incomplete']({ file: lacking[0] }) })); return 2; }

  // 1. Read-only checks (FR-1201): all of them run, all are reported, none writes.
  const results = await runChecks({ cwd, dests: kitFiles(), exec, nodeVersion, canWrite });
  for (const r of results) out(formatCheck(r));
  const failed = results.filter((r) => !r.ok);
  const dryRun = args.includes('--dry-run');
  // FR-1213: the one way past a wrong check is this argument, never a setting, so no file in a pull request can switch the checks off.
  const skip = args.includes('--skip-checks');
  if (failed.length && skip) for (const r of failed) err(`warning: skipped ${r.id}: ${r.found} What could break: ${r.risk}.`);
  else if (failed.length) err(`${failed.length} check${failed.length === 1 ? '' : 's'} failed, so nothing was changed in this folder. Fix ${failed.length === 1 ? 'it' : 'them'} and run the same command again.`);
  if (failed.length && !dryRun && !skip) return 2;

  if (dryRun) {
    // FR-1208: every check result is above; here is everything the real run would do, and nothing is written.
    if (!hasDependency(cwd)) out(`would run: npm install -D ${SOURCE}`);
    for (const p of plan({ cwd, force, extra: carried() })) out(p.action === 'write' ? `would write ${p.dest}` : `would keep ${p.dest} (${KEPT[p.reason]})`);
    return failed.length && !skip ? 2 : 0;
  }

  // 2. The dependency (FR-1200, FR-1206): the one step that can fail for reasons outside our control, so it goes first and leaves one file to undo.
  const dep = await addDependency({ cwd, exec, out, err });
  if (dep.failed) return 1;

  // 3. The kit files, exactly as `init` writes them.
  const todo = plan({ cwd, force, extra: carried() });
  const why = Object.fromEntries(todo.filter((p) => p.action === 'keep').map((p) => [p.dest, p.reason]));
  const createdDirs = newDirs(cwd, todo.filter((p) => p.action === 'write').map((p) => p.dest));
  const r = init({ cwd, force, extra: carried() });
  for (const f of r.written) out(`wrote ${f}`);
  for (const f of r.skipped) out(`kept  ${f} (${KEPT[why[f] || r.reasons[f]]})`);

  // 4. The record of what was written (FR-1209).
  try { writeManifest(cwd, buildManifest({ cwd, prev: readManifest(cwd), written: r.written, version: OWN_PACKAGE.version, addedDependency: dep.added, createdDirs })); } catch (e) { err(`The files are written, but ${e.message}, so the record of them was not made.\nWithout the record, \`spec uninstall\` cannot tell your files from the installer's.\nFix: remove the link, then run this command again.`); return 1; }
  out(NEXT_STEPS);
  return 0;
}

// FR-1208: one sentence per kept file, in plain words. `edited` and `unchanged` are what the plan could see; init reports `exists`.
// FR-1210: in the order of the guide. The trace dashboard is a separate, later step; it is not part of this install and is not run by it.
const NEXT_STEPS = `
Next steps (the same order as docs/GUIDE.md):
  1. Open docs/GUIDE.md. It takes about 30 minutes from here to your first tickets.
  2. Sign in: on your own computer there is nothing to do. For people on other computers: node scripts/spec.mjs auth allow <their GitHub name>   (docs/SIGN-IN.md)
  3. Connect Linear:  node scripts/spec.mjs connect linear
  4. Connect GitHub:  node scripts/spec.mjs connect github
  5. Describe one piece of work:  node scripts/spec.mjs start "<your idea>"
  (Your own model key, OpenRouter or Anthropic: docs/GUIDE.md, section 4.)
  6. Open the dashboard and answer its questions:  node scripts/spec.mjs dashboard --as "<your name>"
  7. Push the tickets into an epic you already have:  node scripts/spec.mjs tickets --push --epic-parent <the epic's id or key>
Optional, separate and later (this install does not run it): the trace dashboard workflow, from a copy of the tool's repository: node scripts/dashboard/install.mjs --repo <your repo>`;

const KEPT = {
  edited: 'you have changed it; run with --force to overwrite',
  unchanged: 'already there, unchanged',
  exists: 'already there; run with --force to overwrite',
  symlink: 'it is a symbolic link, and the installer never writes through one',
  escapes: 'it sits under a linked directory, and the installer never writes through one',
};
/** The directories above these files that do not exist yet: the ones this run will create. */
function newDirs(cwd, dests) {
  const out = new Set();
  for (const d of dests) { const parts = d.split('/').slice(0, -1); for (let i = 1; i <= parts.length; i++) { const rel = parts.slice(0, i).join('/'); if (!existsSync(join(cwd, rel))) out.add(rel); } }
  return [...out];
}
const read = (p) => (existsSync(p) ? readFileSync(p) : null);
const hasDependency = (cwd) => {
  try { const pj = JSON.parse(readFileSync(join(cwd, 'package.json'), 'utf8')); return ['dependencies', 'devDependencies', 'optionalDependencies'].some((k) => pj[k] && pj[k][OWN_PACKAGE.name]); } catch { return false; }
};

/** `npm install -D <source>` with package.json, the lock file and node_modules put back if it fails. Returns { added, failed }. */
async function addDependency({ cwd, exec, out, err }) {
  if (hasDependency(cwd)) { out(`ok   dependency: ${OWN_PACKAGE.name} is already a dev dependency here`); return { added: false }; }
  const files = ['package.json', 'package-lock.json'].map((n) => [join(cwd, n), read(join(cwd, n))]);
  const hadModules = existsSync(join(cwd, 'node_modules'));
  const r = await exec(npmCommand(), ['install', '-D', SOURCE], { cwd });
  if (r.code === 0) { out(`ok   dependency: added ${OWN_PACKAGE.name} as a dev dependency`); return { added: true }; }
  for (const [p, bytes] of files) { if (bytes === null) { try { unlinkSync(p); } catch { /* not made */ } } else writeFileSync(p, bytes); }
  const nm = join(cwd, 'node_modules');
  if (!hadModules && existsSync(nm) && !lstatSync(nm).isSymbolicLink()) rmSync(nm, { recursive: true, force: true });
  const f = npmFailure(r.stderr, r.stdout);
  err(`${f.found}\n${f.why}\n${f.fix}`);
  return { failed: true };
}

if (process.argv[1] && import.meta.url === pathToFileURL(realpathSync(process.argv[1])).href) {
  main(process.argv.slice(2)).then((code) => { process.exitCode = code; });
}
