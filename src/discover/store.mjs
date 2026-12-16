// Discovery v2 — the file store. Files in the repo are the source of truth:
// specs/NNN-slug/{state.json, spec.md, question-log.md}. The spec is rewritten
// on every mutation, so it is live (B4), not assembled at the end.
import { mkdirSync, readFileSync, readdirSync, existsSync } from 'node:fs';
import { join } from 'node:path';
import { safeWrite, sweepStaleTmp } from './safe-write.mjs';
import { renderV2, applyAnswer } from './v2.mjs';
import { withCards } from './cards.mjs';

const slugOf = (idea) => String(idea).toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').split('-').slice(0, 6).join('-') || 'spec';

const numOf = (n) => { const m = /^(\d+)-/.exec(n); return m ? parseInt(m[1], 10) : null; };

// The final directory is created WITHOUT recursive, so a concurrent `spec start`
// that took the same number makes mkdir fail with EEXIST and we take the next.
export function createSpecDir(root, idea, { mkdir = mkdirSync } = {}) {
  const specs = join(root, 'specs');
  mkdirSync(specs, { recursive: true });
  const max = readdirSync(specs).map(numOf).filter((n) => n !== null).reduce((a, b) => Math.max(a, b), 0);
  for (let n = max + 1; n < max + 50; n++) {
    const name = `${String(n).padStart(3, '0')}-${slugOf(idea)}`;
    const dir = join(specs, name);
    try { mkdir(dir); } catch (e) { if (e.code === 'EEXIST') continue; throw e; }
    return { dir, name };
  }
  throw new Error('could not create a spec directory: too many collisions');
}

// The newest spec directory that has a state file (the one a bare `spec next` means).
export function latestSpecDir(root) {
  const specs = join(root, 'specs');
  if (!existsSync(specs)) return null;
  const names = readdirSync(specs).filter((n) => numOf(n) !== null && existsSync(join(specs, n, 'state.json'))).sort((a, b) => numOf(a) - numOf(b));
  return names.length ? join(specs, names[names.length - 1]) : null;
}

export function loadState(dir) {
  sweepStaleTmp(dir);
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
  safeWrite(dir, 'state.json', JSON.stringify(state, null, 2) + '\n');
  safeWrite(dir, 'spec.md', withCards(renderV2(state), state, dir) + '\n');
  safeWrite(dir, 'question-log.md', renderLog(state));
  return state;
}

export function recordAnswer(dir, qid, input, opts) {
  return saveState(dir, applyAnswer(loadState(dir), qid, input, opts));
}
