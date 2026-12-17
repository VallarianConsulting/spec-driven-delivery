#!/usr/bin/env node
// Spec 012: the one install command. `npx --yes github:VallarianConsulting/spec-driven-delivery install` (and, once the package is
// on npm, `npx @vallarian/spec-driven-delivery install`) runs this file. The word `install` is optional.
//
// The order, and why (plan 012): 1. every check, read only, all reported; 2. the dependency; 3. the kit files; 4. the next steps.
import { realpathSync, readFileSync, writeFileSync, existsSync, lstatSync, rmSync, unlinkSync } from 'node:fs';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { init, plan, plannedFiles } from './init.mjs';
import { runChecks, formatCheck, defaultExec, npmFailure, npmCommand, OWN_PACKAGE } from './checks.mjs';

export const USAGE = 'usage: spec-driven-delivery [install] [--dry-run] [--force] [--skip-checks]';
// Fixed in code (FR-1207): the one network call is npm's, for this source. Switched to the package name when it is published.
export const SOURCE = 'github:VallarianConsulting/spec-driven-delivery';
const FLAGS = ['--dry-run', '--force', '--skip-checks', '--help', '-h'];

export async function main(argv, { cwd = process.cwd(), out = (s) => console.log(s), err = (s) => console.error(s), exec = defaultExec, nodeVersion, canWrite } = {}) {
  const args = argv[0] === 'install' ? argv.slice(1) : argv;
  if (args.includes('--help') || args.includes('-h')) { out(USAGE); return 0; }
  const unknown = args.filter((a) => !FLAGS.includes(a));
  if (unknown.length) { err(`unknown argument "${unknown[0]}": it is not one this command takes.\n${USAGE}`); return 2; }
  const force = args.includes('--force');

  // 1. Read-only checks (FR-1201): all of them run, all are reported, none writes.
  const results = await runChecks({ cwd, dests: plannedFiles(), exec, nodeVersion, canWrite });
  for (const r of results) out(formatCheck(r));
  const failed = results.filter((r) => !r.ok);
  const dryRun = args.includes('--dry-run');
  if (failed.length) err(`${failed.length} check${failed.length === 1 ? '' : 's'} failed, so nothing was changed in this folder. Fix ${failed.length === 1 ? 'it' : 'them'} and run the same command again.`);
  if (failed.length && !dryRun) return 2;

  if (dryRun) {
    // FR-1208: every check result is above; here is everything the real run would do, and nothing is written.
    if (!hasDependency(cwd)) out(`would run: npm install -D ${SOURCE}`);
    for (const p of plan({ cwd, force })) out(p.action === 'write' ? `would write ${p.dest}` : `would keep ${p.dest} (${KEPT[p.reason]})`);
    return failed.length ? 2 : 0;
  }

  // 2. The dependency (FR-1200, FR-1206): the one step that can fail for reasons outside our control, so it goes first and leaves one file to undo.
  const dep = await addDependency({ cwd, exec, out, err });
  if (dep.failed) return 1;

  // 3. The kit files, exactly as `init` writes them.
  const why = Object.fromEntries(plan({ cwd, force }).filter((p) => p.action === 'keep').map((p) => [p.dest, p.reason]));
  const r = init({ cwd, force });
  for (const f of r.written) out(`wrote ${f}`);
  for (const f of r.skipped) out(`kept  ${f} (${KEPT[why[f] || r.reasons[f]]})`);
  return 0;
}

// FR-1208: one sentence per kept file, in plain words. `edited` and `unchanged` are what the plan could see; init reports `exists`.
const KEPT = {
  edited: 'you have changed it; run with --force to overwrite',
  unchanged: 'already there, unchanged',
  exists: 'already there; run with --force to overwrite',
  symlink: 'it is a symbolic link, and the installer never writes through one',
  escapes: 'it sits under a linked directory, and the installer never writes through one',
};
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
