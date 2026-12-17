// Spec 008 FR-785/FR-786: where a closed spec's build stands. The tickets are the local list (from the plan); their
// state comes from the tracker (Linear) through the tracker connector, kept for five minutes, and the page never
// waits for it: it answers at once from the cache, or from the local list as "Status unknown".
import { readFileSync, lstatSync } from 'node:fs';
import { join } from 'node:path';
import { buildTickets } from './tickets.mjs';

export function localTickets(state, dir) {
  try { const t = buildTickets(state, dir); return t ? t.tickets.map(({ id, title }) => ({ id, title })) : []; } catch { return []; }
}

// The tracker's id for each ticket Done pushed (report/tickets.json), or nothing.
export function createdIds(dir) {
  // read only: reportDir() would create the folder, and a closed spec's folder must not change
  try { if (lstatSync(join(dir, 'report')).isSymbolicLink()) return {}; const j = JSON.parse(readFileSync(join(dir, 'report', 'tickets.json'), 'utf8')); return j && typeof j.created === 'object' && j.created ? j.created : {}; } catch { return {}; }
}

const LABEL = { done: 'Done', review: 'In review', building: 'Building', todo: 'To do', unknown: 'Status unknown', cancelled: 'Cancelled' };
// The order the three shown tickets are picked in: what needs attention first, finished work last.
const RANK = { review: 0, building: 1, todo: 2, unknown: 3, done: 4 };

function statusOf(s) {
  if (!s) return 'unknown';
  if (s.type === 'completed') return 'done';
  if (s.type === 'canceled' || s.type === 'cancelled') return 'cancelled';
  if (s.type === 'started') return /review/i.test(String(s.name)) ? 'review' : 'building';
  if (['unstarted', 'backlog', 'triage'].includes(s.type)) return 'todo';
  return 'unknown';
}

// local: [{ id, title }]; byId: Map(local ticket id -> { type, name }) from the tracker, or null when it is not known.
export function summarize(local, byId) {
  const all = local.map((t, i) => { const status = statusOf(byId && byId.get(t.id)); return { id: t.id, title: t.title, status, label: LABEL[status], i }; });
  const items = all;
  const counted = items.filter((t) => t.status !== 'cancelled');
  const known = !!(byId && byId.size > 0);
  // done tickets: the most recent first; the rest in plan order
  const top = [...counted].sort((a, b) => RANK[a.status] - RANK[b.status] || (a.status === 'done' ? b.i - a.i : a.i - b.i)).slice(0, 3);
  return {
    total: counted.length,
    done: known ? counted.filter((t) => t.status === 'done').length : null,
    known,
    items: items.map(({ i, ...t }) => t),
    top: top.map(({ i, ...t }) => t),
  };
}

// A small cache for the tracker answer. get() never waits: it returns { value, pending } at once. A refresh runs
// in the background with a time limit; one refresh per key at a time; a failure is remembered for a minute.
export function createStatusCache({ ttlMs = 5 * 60 * 1000, timeoutMs = 4000, failMs = 60 * 1000, now = Date.now } = {}) {
  const entries = new Map(); // key -> { value, at, failed }
  const inflight = new Map(); // key -> promise
  function refresh(key, loader) {
    let timer;
    const limit = new Promise((_, bad) => { timer = setTimeout(() => bad(new Error('the tracker did not answer in time')), timeoutMs); });
    let run;
    try { run = Promise.resolve(loader()); } catch (e) { run = Promise.reject(e); }
    const p = Promise.race([run, limit]).then(
      (value) => { if (inflight.get(key) === p) entries.set(key, { value, at: now(), failed: false }); },
      () => { if (inflight.get(key) === p) { const prev = entries.get(key); entries.set(key, { value: prev ? prev.value : null, at: now(), failed: true }); } },
    ).finally(() => { clearTimeout(timer); if (inflight.get(key) === p) inflight.delete(key); });
    run.catch(() => {}); // a late failure after the limit is not an unhandled rejection
    inflight.set(key, p);
    return p;
  }
  return {
    get(key, loader) {
      const e = entries.get(key);
      if (e && now() - e.at < (e.failed ? failMs : ttlMs)) return { value: e.value ?? null, pending: false };
      if (!inflight.has(key)) refresh(key, loader);
      return { value: e ? e.value ?? null : null, pending: true };
    },
    idle: (key) => inflight.get(key) || Promise.resolve(),
    clear() { entries.clear(); inflight.clear(); },
  };
}
