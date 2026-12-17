// Spec 008: close, reopen and archive (FR-780..FR-784). Pure over the state except reopen, which writes a new
// spec folder. Who did each is recorded as agent or person, the same way stakes attribution is: an agent may
// close or reopen only where answer_mode lets it decide, and a person must give a name.
import { cpSync, lstatSync, mkdirSync } from 'node:fs';
import { basename, dirname, join } from 'node:path';
import { buildTickets } from './tickets.mjs';
import { agentRefusal } from './identity.mjs';
import { loadState, saveState } from './store.mjs';
import { recordVersion } from './versions.mjs';

const nameOf = (by, name) => (by === 'agent' ? null : String(name || '').trim());
function actor(state, verb, { by, name }) {
  if (by !== 'agent' && by !== 'human') throw new Error(`unknown actor "${by}": agent or human`);
  if (by === 'agent') {
    const no = agentRefusal(state, verb, 'agent');
    if (no) throw new Error(no);
  } else if (!nameOf(by, name)) throw new Error(`to ${verb} a spec a person must give a name (--as <name>)`);
  return { by, name: nameOf(by, name) };
}
const logEntry = (ev, who, at, extra = {}) => ({ ev, by: who.by, ...(who.name ? { name: who.name } : {}), at, ...extra });

// Only an approved spec whose tickets exist can be closed.
export function closeSpec(state, dir, { by, name, at = new Date().toISOString() }) {
  if (state.closed) throw new Error('this spec is already closed');
  const who = actor(state, 'close', { by, name });
  if (!state.approved) throw new Error('only an approved spec can be closed: this one is not approved yet (spec approve, or Done on the dashboard)');
  const ts = buildTickets(state, dir);
  if (!ts || !ts.tickets.length) throw new Error('only a spec whose tickets exist can be closed: this one has none yet (spec done writes them, or spec tickets)');
  return { ...state, closed: { by: who.by, name: who.name, at, tickets: ts.tickets.length }, log: [...state.log, logEntry('closed', who, at, { tickets: ts.tickets.length })] };
}

export function archiveSpec(state, { by, name, at = new Date().toISOString() }) {
  if (state.archived) throw new Error('this spec is already archived');
  if (by !== 'agent' && !nameOf(by, name)) throw new Error('to archive a spec a person must give a name (--as <name>)');
  const who = { by, name: nameOf(by, name) };
  return { ...state, archived: { by: who.by, name: who.name, at }, log: [...state.log, logEntry('archived', who, at)] };
}

export function unarchiveSpec(state, { by, name, at = new Date().toISOString() }) {
  if (!state.archived) throw new Error('this spec is not archived');
  if (by !== 'agent' && !nameOf(by, name)) throw new Error('to unarchive a spec a person must give a name (--as <name>)');
  const who = { by, name: nameOf(by, name) };
  return { ...state, archived: null, log: [...state.log, logEntry('unarchived', who, at)] };
}

// A new version of a closed spec: its own folder, <base>-v2 (then -v3), the closed spec's files and state copied,
// unlocked and pointing back. The closed folder is only read, so it stays as the record.
export function reopenSpec(dir, { by, name, at = new Date().toISOString() }) {
  const closed = loadState(dir);
  if (!closed.closed) throw new Error('this spec is not closed, so there is nothing to reopen');
  const who = actor(closed, 'reopen', { by, name });
  const parent = dirname(dir);
  const from = basename(dir);
  const base = from.replace(/-v\d+$/, '');
  let n = (closed.version || 1) + 1;
  let target;
  for (let i = 0; ; i++, n++) {
    if (i > 99) throw new Error('could not create a version folder: too many collisions');
    target = join(parent, `${base}-v${n}`);
    try { mkdirSync(target); break; } catch (e) { if (e.code !== 'EEXIST') throw e; }
  }
  try {
    cpSync(dir, target, {
      recursive: true, dereference: false,
      // its own history starts fresh; links, temp files and the old versions are not copied
      filter: (src) => { const rel = src.slice(dir.length + 1); if (rel === 'versions' || /(^|\/)\.[^/]*\.tmp$/.test(rel)) return false; return !lstatSync(src).isSymbolicLink(); },
    });
  } catch (e) { throw new Error(`could not copy the closed spec: ${e.message}`); }
  const next = { ...closed, closed: null, archived: null, version: n, reopenedFrom: from, log: [...closed.log, logEntry('reopened', who, at, { from })] };
  saveState(target, next);
  recordVersion(target, { by: who.name || 'agent', trigger: `reopened from ${from}` });
  return { dir: target, name: basename(target), state: loadState(target) };
}

export const isArchived = (state) => !!(state && state.archived);
