#!/usr/bin/env node
// Install kit (spec 006 FR-644..646): `init` in a
// team's own repo. Writes plain files and assumes nothing else exists: no app,
// no hosts, no keys. Existing files are kept unless --force.
import { readFileSync, writeFileSync, mkdirSync, existsSync, realpathSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { jsonSchema } from '../src/config/definition.mjs';
import { settingsDoc } from '../src/config/doc.mjs';
import { isLink, escapes } from './guard.mjs';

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

// Spec 009 FR-901: the settings schema and its document are generated from the one definition, never copied by hand,
// so a new install always carries the version that matches the tool it installed.
const GENERATED = { 'spec.config.schema.json': jsonSchema, 'docs/SETTINGS.md': settingsDoc };

// `extra` (spec 012): more files for the same writer, as [dest, make] pairs. `init` run directly passes none, so it does what it always did.
const sourcesOf = (extra = []) => [...Object.entries(MAP).map(([src, dest]) => [dest, () => readFileSync(join(TEMPLATES, src))]), ...Object.entries(GENERATED).map(([dest, make]) => [dest, make]), ...extra];

/** Where every kit file lands in the team's repo, relative to it. The installer's link check and its file list read this. */
export const plannedFiles = (extra = []) => sourcesOf(extra).map(([dest]) => dest);

// Why a file would not be written: it is a link, it sits under a linked directory, or it already exists.
const blocked = (cwd, target, force) => {
  if (isLink(target)) return 'symlink';
  if (escapes(cwd, dirname(target))) return 'escapes';
  if (existsSync(target) && !force) return 'exists';
  return null;
};

/** What `init` would do, file by file, without writing anything (spec 012). A kept file that exists is `unchanged` when it equals the template and `edited` when it does not. */
export function plan({ cwd = process.cwd(), force = false, extra = [] } = {}) {
  return sourcesOf(extra).map(([dest, content]) => {
    const target = resolve(cwd, dest);
    const why = blocked(cwd, target, force);
    if (!why) return { dest, action: 'write' };
    if (why !== 'exists') return { dest, action: 'keep', reason: why };
    let same = false;
    try { same = Buffer.compare(readFileSync(target), Buffer.from(content())) === 0; } catch { /* unreadable: treat as edited */ }
    return { dest, action: 'keep', reason: same ? 'unchanged' : 'edited' };
  });
}

export function init({ cwd = process.cwd(), force = false, extra = [] } = {}) {
  const written = [];
  const skipped = [];
  const reasons = {}; // additive (spec 012): why each skipped file was kept
  for (const [dest, content] of sourcesOf(extra)) {
    const target = resolve(cwd, dest);
    const why = blocked(cwd, target, force);
    if (why) { skipped.push(dest); reasons[dest] = why; continue; }
    mkdirSync(dirname(target), { recursive: true });
    if (escapes(cwd, dirname(target))) { skipped.push(dest); reasons[dest] = 'escapes'; continue; }
    writeFileSync(target, content());
    written.push(dest);
  }
  return { written, skipped, reasons };
}

if (process.argv[1] && import.meta.url === pathToFileURL(realpathSync(process.argv[1])).href) {
  const args = process.argv.slice(2);
  const r = init({ cwd: process.cwd(), force: args.includes('--force') });
  for (const f of r.written) console.log(`wrote ${f}`);
  for (const f of r.skipped) console.log(`kept  ${f} (exists; use --force to overwrite)`);
  console.log('\nNext: npm i -D @vallarian/spec-driven-delivery (CI and scripts run only that installed copy), then `node scripts/spec.mjs start "<your idea>"`. See docs/spec-mcp.md and docs/spec-model.md.');
}
