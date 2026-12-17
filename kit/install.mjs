#!/usr/bin/env node
// Spec 012: the one install command. `npx --yes github:VallarianConsulting/spec-driven-delivery install` (and, once the package is
// on npm, `npx @vallarian/spec-driven-delivery install`) runs this file. The word `install` is optional.
import { realpathSync } from 'node:fs';
import { pathToFileURL } from 'node:url';
import { init } from './init.mjs';

export const USAGE = 'usage: spec-driven-delivery [install] [--dry-run] [--force] [--skip-checks]';

export async function main(argv, { cwd = process.cwd(), out = (s) => console.log(s) } = {}) {
  const args = argv[0] === 'install' ? argv.slice(1) : argv;
  if (args.includes('--help') || args.includes('-h')) { out(USAGE); return 0; }
  const r = init({ cwd, force: args.includes('--force') });
  for (const f of r.written) out(`wrote ${f}`);
  return 0;
}

if (process.argv[1] && import.meta.url === pathToFileURL(realpathSync(process.argv[1])).href) {
  main(process.argv.slice(2)).then((code) => { process.exitCode = code; });
}
