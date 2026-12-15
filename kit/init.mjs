#!/usr/bin/env node
// Install kit (spec 006 FR-644..646): `init` in a
// team's own repo. Writes plain files and assumes nothing else exists: no app,
// no hosts, no keys. Existing files are kept unless --force.
import { readFileSync, writeFileSync, mkdirSync, existsSync, readdirSync, statSync } from 'node:fs';
import { dirname, join, resolve, relative } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const TEMPLATES = join(dirname(fileURLToPath(import.meta.url)), 'templates');

// template path (relative to kit/templates) -> where it lands in the team repo
const MAP = {
  'spec.config.json': 'spec.config.json',
  'spec-entry.mjs': 'scripts/spec.mjs',
  'SKILL.md': '.claude/skills/spec/SKILL.md',
  'mcp.json': '.mcp.json',
  'cursor-mcp.json': '.cursor/mcp.json',
  'spec-mcp.md': 'docs/spec-mcp.md',
  'spec-model.md': 'docs/spec-model.md',
  'trace.yml': '.github/workflows/trace.yml',
};

export function init({ cwd = process.cwd(), force = false } = {}) {
  const written = [];
  const skipped = [];
  for (const [src, dest] of Object.entries(MAP)) {
    const target = resolve(cwd, dest);
    if (existsSync(target) && !force) { skipped.push(dest); continue; }
    mkdirSync(dirname(target), { recursive: true });
    writeFileSync(target, readFileSync(join(TEMPLATES, src)));
    written.push(dest);
  }
  return { written, skipped };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const args = process.argv.slice(2);
  const r = init({ cwd: process.cwd(), force: args.includes('--force') });
  for (const f of r.written) console.log(`wrote ${f}`);
  for (const f of r.skipped) console.log(`kept  ${f} (exists; use --force to overwrite)`);
  console.log('\nNext: npm i -D @vallarian/spec-driven-delivery (CI and scripts run only that installed copy), then `node scripts/spec.mjs start "<your idea>"`. See docs/spec-mcp.md and docs/spec-model.md.');
}
