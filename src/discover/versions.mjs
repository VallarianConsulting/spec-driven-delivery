// Versions and undo (spec 006 FR-716..718, graph-first design 2026-12-16).
// After every turn the spec folder is snapshotted as versions/NNNN.json: the state, the graph,
// what triggered it and what changed in the graph. Undo restores an earlier version and is
// itself saved as a new version, so nothing is ever lost.
import { readFileSync, existsSync, mkdirSync, readdirSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { safeWrite } from './safe-write.mjs';
import { assertOpen } from './lock.mjs';

const VDIR = 'versions';
const readJson = (f) => { try { return JSON.parse(readFileSync(f, 'utf8')); } catch { return null; } };
const pad = (n) => String(n).padStart(4, '0');

export function listVersions(dir) {
  const d = join(dir, VDIR);
  if (!existsSync(d)) return [];
  return readdirSync(d).filter((f) => /^\d{4}\.json$/.test(f)).sort().map((f) => readJson(join(d, f))).filter(Boolean);
}

function diff(prev, next) {
  const a = new Map((prev?.components || []).map((c) => [c.id, c]));
  const b = new Map((next?.components || []).map((c) => [c.id, c]));
  return {
    added: [...b.keys()].filter((k) => !a.has(k)),
    removed: [...a.keys()].filter((k) => !b.has(k)),
    changed: [...b.keys()].filter((k) => a.has(k) && (a.get(k).label !== b.get(k).label || !!a.get(k).assumed !== !!b.get(k).assumed)),
  };
}

// Snapshot the current state.json and arch.json. `by` is who acted, `trigger` a short phrase.
export function recordVersion(dir, { by = null, trigger }) {
  const state = readJson(join(dir, 'state.json'));
  if (!state) return null;
  const arch = readJson(join(dir, 'arch.json'));
  const all = listVersions(dir);
  const last = all.at(-1);
  const n = (last?.n || 0) + 1;
  const v = { n, at: new Date().toISOString(), by, trigger, changes: diff(last?.arch, arch), state, arch };
  mkdirSync(join(dir, VDIR), { recursive: true });
  safeWrite(join(dir, VDIR), `${pad(n)}.json`, JSON.stringify(v, null, 2) + '\n');
  return v;
}

// Restore version `to` (default: the one before the latest). `save` writes the state the
// normal way (spec.md and the log are rewritten from it). Returns the new version, or throws.
export function undo(dir, { to = null, by = null, save }) {
  assertOpen(readJson(join(dir, 'state.json')), 'be undone'); // FR-781: undo can never open a closed spec
  const all = listVersions(dir);
  const cur = all.at(-1);
  if (!cur) throw new Error('no versions saved yet');
  const target = to === null ? all.at(-2) : all.find((v) => v.n === Number(to));
  if (!target) throw new Error(to === null ? 'nothing to undo: this is the first version' : `no version ${to}`);
  if (target.n === cur.n) throw new Error(`already at version ${cur.n}`);
  // The log is append-only: keep the CURRENT log and add the undo to it, never the snapshot's shorter log.
  // Approval is never restored from a snapshot: a restored spec must be approved again (the gate re-runs).
  const now = readJson(join(dir, 'state.json')) || cur.state;
  const state = { ...target.state, approved: false, approvedBy: null, approvedOn: null, log: [...(now.log || []), { ev: 'undo', to: target.n, from: cur.n, by }] };
  save(state);
  if (target.arch) safeWrite(dir, 'arch.json', JSON.stringify(target.arch, null, 2) + '\n');
  else if (existsSync(join(dir, 'arch.json'))) rmSync(join(dir, 'arch.json'));
  return recordVersion(dir, { by, trigger: `undo to ${target.n}` });
}

export function versionsText(dir) {
  const all = listVersions(dir);
  if (!all.length) return 'no versions saved yet';
  return all.map((v) => {
    const c = v.changes || {};
    const parts = [c.added?.length && `added ${c.added.join(', ')}`, c.removed?.length && `removed ${c.removed.join(', ')}`, c.changed?.length && `changed ${c.changed.join(', ')}`].filter(Boolean);
    return `${v.n} ${v.at} ${v.trigger}${v.by ? ` (by ${v.by})` : ''}${parts.length ? `: ${parts.join('; ')}` : ''}`;
  }).join('\n');
}
