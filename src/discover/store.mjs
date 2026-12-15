// Discovery v2 — the file store. Files in the repo are the source of truth:
// specs/NNN-slug/{state.json, spec.md, question-log.md}. The spec is rewritten
// on every mutation, so it is live (B4), not assembled at the end.
import { mkdirSync, readFileSync, writeFileSync, readdirSync, existsSync } from 'node:fs';
import { join } from 'node:path';
import { renderV2, applyAnswer } from './v2.mjs';

const slugOf = (idea) => String(idea).toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').split('-').slice(0, 6).join('-') || 'spec';

export function createSpecDir(root, idea) {
  const specs = join(root, 'specs');
  mkdirSync(specs, { recursive: true });
  const max = readdirSync(specs).map((n) => parseInt(n.slice(0, 3), 10)).filter(Number.isFinite).reduce((a, b) => Math.max(a, b), 0);
  const name = `${String(max + 1).padStart(3, '0')}-${slugOf(idea)}`;
  const dir = join(specs, name);
  mkdirSync(dir, { recursive: true });
  return { dir, name };
}

// The newest spec directory that has a state file (the one a bare `spec next` means).
export function latestSpecDir(root) {
  const specs = join(root, 'specs');
  if (!existsSync(specs)) return null;
  const names = readdirSync(specs).filter((n) => existsSync(join(specs, n, 'state.json'))).sort();
  return names.length ? join(specs, names[names.length - 1]) : null;
}

export function loadState(dir) {
  return JSON.parse(readFileSync(join(dir, 'state.json'), 'utf8'));
}

function renderLog(state) {
  const L = ['# Question log', '', 'Append-only record of who answered what, and every reopening.', ''];
  for (const e of state.log) {
    const { ev, ...rest } = e;
    L.push(`- ${ev}: ${Object.entries(rest).map(([k, v]) => `${k}=${typeof v === 'object' ? JSON.stringify(v) : v}`).join(' ')}`);
  }
  return L.join('\n') + '\n';
}

export function saveState(dir, state) {
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, 'state.json'), JSON.stringify(state, null, 2) + '\n');
  writeFileSync(join(dir, 'spec.md'), renderV2(state) + '\n');
  writeFileSync(join(dir, 'question-log.md'), renderLog(state));
  return state;
}

export function recordAnswer(dir, qid, input, opts) {
  return saveState(dir, applyAnswer(loadState(dir), qid, input, opts));
}
