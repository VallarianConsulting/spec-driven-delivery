// Spec 008 FR-787/FR-788: every spec the dashboard can show, from its own root plus the roots in
// config.dashboard.spec_roots. The roots are read from the config only: this function takes no path from a
// request, and a spec is named to the outside only by an id that resolveSpecId looks up in this list.
import { readdirSync, readFileSync, lstatSync, realpathSync, statSync } from 'node:fs';
import { homedir } from 'node:os';
import { join, resolve, sep, isAbsolute } from 'node:path';
import { createHash } from 'node:crypto';
import { v2Questions, nextItem, routeFor } from './v2.mjs';
import { stakesOf } from './stakes.mjs';
import { buildTickets } from './tickets.mjs';

export const STATUS_LABEL = { 'needs-you': 'Needs you', 'interview-running': 'Interview running', approved: 'Approved', closed: 'Closed', archived: 'Archived' };
export const STAKES_SHORT = { internal: 'Internal', customer: 'Customer-facing', sensitive: 'Sensitive' };
const RANK = { 'needs-you': 0, 'interview-running': 1, approved: 2, closed: 3, archived: 4 };
const NAME_OK = /^[A-Za-z0-9._-]+$/;
const ID_OK = /^[0-9a-f]{8}\.[A-Za-z0-9._-]+$/;

const real = (p) => { try { return realpathSync(p); } catch { return null; } };
const isDir = (p) => { try { return statSync(p).isDirectory(); } catch { return false; } };

// The roots, as real paths, deduplicated: the dashboard's own, then each valid string in dashboard.spec_roots.
export function specRoots({ root, config = {} }) {
  const base = real(root);
  const out = [];
  const add = (p) => { if (p && isDir(p) && !out.includes(p)) out.push(p); };
  add(base);
  const extra = config && config.dashboard && Array.isArray(config.dashboard.spec_roots) ? config.dashboard.spec_roots : [];
  for (const e of extra) {
    if (typeof e !== 'string' || !e.trim()) continue;
    const expanded = e === '~' ? homedir() : e.startsWith('~/') ? join(homedir(), e.slice(2)) : e;
    add(real(isAbsolute(expanded) ? expanded : resolve(root, expanded)));
  }
  return out;
}

const idFor = (rootReal, name) => `${createHash('sha256').update(rootReal).digest('hex').slice(0, 8)}.${name}`;

export const titleOf = (state, name = '') => shorten(String(state.title || state.idea || name).split('\n')[0], 80);
function shorten(s, n) { const t = String(s || '').replace(/\s+/g, ' ').trim(); if (t.length <= n) return t; const cut = t.slice(0, n); return `${cut.slice(0, Math.max(cut.lastIndexOf(' '), n - 20))}…`; }
// "the one-line summary": the goal answer's first line, cut at a sentence end or a length.
export function summaryOf(state) {
  const g = String((state.answers && state.answers.goal) || '').split('\n').map((x) => x.trim()).find(Boolean) || '';
  if (!g) return shorten(state.idea, 200);
  const sentence = /^(.{20,220}?[.!?])(\s|$)/.exec(g);
  return sentence ? sentence[1] : shorten(g, 220);
}

function statusOf(state) {
  if (state.archived) return { status: 'archived', waiting: 0 };
  if (state.closed) return { status: 'closed', waiting: 0 };
  if (state.approved) return { status: 'approved', waiting: 0 };
  let route = 'human';
  try { const item = nextItem(state); route = item.kind === 'question' ? item.route : 'human'; } catch { /* an odd state reads as waiting on a person */ }
  const waiting = (() => { try { return v2Questions(state).filter((q) => q.required && !(q.id in state.answers) && routeFor(state, q) === 'human').length; } catch { return 0; } })();
  return { status: route === 'agent' || route === 'lead' ? 'interview-running' : 'needs-you', waiting };
}

function entryFor(rootReal, specsReal, name) {
  if (!NAME_OK.test(name)) return null;
  const dir = join(specsReal, name);
  let st; try { st = lstatSync(dir); } catch { return null; }
  if (!st.isDirectory()) return null; // a link (even one that points inside) is not a spec folder here
  const rd = real(dir);
  if (!rd || !(rd === join(specsReal, name))) return null;
  const file = join(rd, 'state.json');
  let fst; try { fst = lstatSync(file); } catch { return null; }
  if (!fst.isFile()) return null;
  let state; try { state = JSON.parse(readFileSync(file, 'utf8')); } catch { return null; }
  if (!state || typeof state !== 'object' || !state.answers) return null;
  const { status, waiting } = statusOf(state);
  const qs = (() => { try { return v2Questions(state).filter((q) => q.required); } catch { return []; } })();
  let tickets = null;
  { try { const t = buildTickets(state, rd); if (t && t.tickets.length) tickets = { total: t.tickets.length, done: null }; } catch { /* no plan yet */ } }
  const sk = stakesOf(state);
  return {
    id: idFor(rootReal, name), name, dir: rd, root: rootReal,
    title: titleOf(state, name),
    status, statusLabel: status === 'needs-you' && waiting ? `Needs you · ${waiting} ${waiting === 1 ? 'question' : 'questions'}` : STATUS_LABEL[status],
    waiting, mode: state.answerMode || 'human',
    answered: qs.filter((q) => q.id in state.answers).length, total: qs.length,
    stakes: sk, stakesLabel: sk ? STAKES_SHORT[sk] : null,
    lastChange: new Date(fst.mtimeMs).toISOString(),
    tickets,
    closed: state.closed ? { by: state.closed.by, name: state.closed.name || null, at: state.closed.at } : null,
    archived: state.archived ? { by: state.archived.by, name: state.archived.name || null, at: state.archived.at } : null,
    version: state.version || 1,
    summary: summaryOf(state),
  };
}

const when = (s) => (s.status === 'closed' ? Date.parse(s.closed.at) : s.status === 'archived' ? Date.parse((s.archived && s.archived.at) || s.lastChange) : Date.parse(s.lastChange)) || 0;

export function listLibrary({ root, config = {} }) {
  const specs = [];
  for (const rootReal of specRoots({ root, config })) {
    const specsReal = real(join(rootReal, 'specs'));
    if (!specsReal || !isDir(specsReal) || !(specsReal === rootReal + sep + 'specs' || specsReal === join(rootReal, 'specs'))) continue;
    let names = []; try { names = readdirSync(specsReal); } catch { /* unreadable: skipped */ }
    for (const n of names) { const e = entryFor(rootReal, specsReal, n); if (e) specs.push(e); }
  }
  specs.sort((a, b) => RANK[a.status] - RANK[b.status] || when(b) - when(a) || a.name.localeCompare(b.name));
  const counts = { live: specs.filter((s) => RANK[s.status] < 3).length, closed: specs.filter((s) => s.status === 'closed').length, archived: specs.filter((s) => s.status === 'archived').length };
  return { specs, counts };
}

// The only way an id from outside becomes a folder: a lookup in the list the server itself built.
export function resolveSpecId(list, id) {
  if (typeof id !== 'string' || !ID_OK.test(id)) return null;
  return list.specs.find((s) => s.id === id) || null;
}
