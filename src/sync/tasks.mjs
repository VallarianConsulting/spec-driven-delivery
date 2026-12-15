// tasks.md reader for the issue sync (spec 003, FR-201).
//
// Task line format, shared with the trace gate (spec 001): a markdown bullet that
// carries a T-### id, with its FR-### ids on the same line:
//   - [ ] T-001 (FR-001, FR-002) description — detail
// The title is the description up to the first " — " (or all of it), capped at 200.

import { readdirSync, readFileSync, existsSync, statSync } from 'node:fs';
import { join } from 'node:path';

const TASK_LINE = /^\s*-\s+\[( |x|X)\]\s+(T-\d+)\b\s*(.*)$/;
const FR_RE = /\bFR-\d+\b/g;
export const TITLE_MAX = 200;

/** Parse one tasks.md into task records. */
export function parseTasks(text, specDir = '') {
  const tasks = [];
  for (const line of String(text ?? '').split('\n')) {
    const m = line.match(TASK_LINE);
    if (!m) continue;
    const [, box, id, rest] = m;
    // The FR list is the leading "(FR-001, FR-002)" group when present, else any FR on the line.
    const group = rest.match(/^\(([^)]*)\)\s*(.*)$/);
    const frSource = group ? group[1] : rest;
    const description = (group ? group[2] : rest).trim();
    const frs = [...new Set(frSource.match(FR_RE) || [])];
    const sep = description.indexOf(' — ');
    const title = (sep > 0 ? description.slice(0, sep) : description).trim().slice(0, TITLE_MAX);
    tasks.push({ id, title, text: description, frs, done: box !== ' ', specDir });
  }
  return tasks;
}

/**
 * Index requirement statements from spec.md: "- **FR-001**: statement", with
 * indented continuation lines joined by a single space.
 */
export function parseRequirements(specText) {
  const out = {};
  let current = null;
  for (const line of String(specText ?? '').split('\n')) {
    const m = line.match(/^\s*-\s+\*\*(FR-\d+)\*\*:\s*(.*)$/);
    if (m) {
      current = m[1];
      out[current] = m[2].trim();
      continue;
    }
    if (current && /^\s+\S/.test(line) && !/^\s*-\s/.test(line)) {
      out[current] = `${out[current]} ${line.trim()}`;
    } else {
      current = null;
    }
  }
  return out;
}

/** Load every specs/*\/tasks.md under root; attach each task's FR statements. */
export function loadTasks(root = process.cwd()) {
  const specsDir = join(root, 'specs');
  if (!existsSync(specsDir)) return [];
  const all = [];
  for (const entry of readdirSync(specsDir).sort()) {
    const dir = join(specsDir, entry);
    const tasksFile = join(dir, 'tasks.md');
    if (!statSync(dir).isDirectory() || !existsSync(tasksFile)) continue;
    const specFile = join(dir, 'spec.md');
    const reqs = existsSync(specFile) ? parseRequirements(readFileSync(specFile, 'utf8')) : {};
    for (const t of parseTasks(readFileSync(tasksFile, 'utf8'), `specs/${entry}`)) {
      const statements = {};
      for (const fr of t.frs) if (reqs[fr]) statements[fr] = reqs[fr];
      all.push({ ...t, statements });
    }
  }
  return all.sort((a, b) => a.id.localeCompare(b.id));
}
