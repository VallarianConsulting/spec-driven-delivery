#!/usr/bin/env node
// Spec 012: the one install command. `npx --yes github:VallarianConsulting/spec-driven-delivery install` (and, once the package is
// on npm, `npx @vallarian/spec-driven-delivery install`) runs this file. The word `install` is optional.
//
// The order, and why (plan 012): 1. every check, read only, all reported; 2. the dependency; 3. the kit files; 4. the next steps.
import { realpathSync } from 'node:fs';
import { pathToFileURL } from 'node:url';
import { init, plannedFiles } from './init.mjs';
import { runChecks, formatCheck, defaultExec } from './checks.mjs';

export const USAGE = 'usage: spec-driven-delivery [install] [--dry-run] [--force] [--skip-checks]';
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
  if (failed.length) {
    err(`${failed.length} check${failed.length === 1 ? '' : 's'} failed, so nothing was changed in this folder. Fix ${failed.length === 1 ? 'it' : 'them'} and run the same command again.`);
    return 2;
  }

  const r = init({ cwd, force });
  for (const f of r.written) out(`wrote ${f}`);
  return 0;
}

if (process.argv[1] && import.meta.url === pathToFileURL(realpathSync(process.argv[1])).href) {
  main(process.argv.slice(2)).then((code) => { process.exitCode = code; });
}
