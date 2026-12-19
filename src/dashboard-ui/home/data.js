// Spec 019 FR-1803, FR-1804: what the tiles read. Every tile reads the endpoints the dashboard already serves (and the two the spec adds), through
// the same-origin cookie; nothing here ever holds a credential. One request per address at a time: tiles that read the same address share it.
import { useEffect, useRef, useState } from 'react';

export class ApiError extends Error {
  constructor(message, status) { super(message); this.status = status; }
}

const flights = new Map();
export function getJson(path) {
  if (flights.has(path)) return flights.get(path);
  const p = (async () => {
    let r;
    try { r = await fetch(path, { credentials: 'same-origin' }); } catch { throw new ApiError('this page could not reach the dashboard', 0); }
    let j = {};
    try { j = await r.json(); } catch { /* not JSON */ }
    if (!r.ok) throw new ApiError(j.error || `the dashboard answered ${r.status}`, r.status);
    return j;
  })().finally(() => flights.delete(path));
  flights.set(path, p);
  return p;
}

/** Load one address: { state: loading | ready | error, data, error }. `path` null means there is nothing to read yet. `tick` re-reads it (live tiles). */
export function useEndpoint(path, tick = 0) {
  const [s, set] = useState({ state: path ? 'loading' : 'idle', data: null, error: null });
  const last = useRef(null);
  useEffect(() => {
    if (!path) { set({ state: 'idle', data: null, error: null }); return undefined; }
    let off = false;
    if (last.current !== path) set({ state: 'loading', data: null, error: null });
    last.current = path;
    getJson(path).then((data) => { if (!off) set({ state: 'ready', data, error: null }); }, (error) => { if (!off) set({ state: 'error', data: null, error }); });
    return () => { off = true; };
  }, [path, tick]);
  return s;
}

/** The server's own change signal: `tick` goes up each time /api/events says something changed. */
export function useChanges(specId, enabled) {
  const [tick, setTick] = useState(0);
  useEffect(() => {
    if (!enabled || typeof EventSource === 'undefined') return undefined;
    const es = new EventSource(`/api/events${specId ? `?s=${encodeURIComponent(specId)}` : ''}`);
    es.addEventListener('update', () => setTick((t) => t + 1));
    return () => es.close();
  }, [specId, enabled]);
  return tick;
}

/** The spec the spec-bound tiles show: the first spec that is still open (the library lists the newest first). */
export function chosenSpec(specs) {
  const list = (specs && specs.specs) || [];
  return list.find((s) => s.status !== 'closed' && s.status !== 'archived') || null;
}

export const pad = (n) => String(n).padStart(2, '0');
export function ago(iso, now = Date.now()) {
  const t = Date.parse(iso || '');
  if (Number.isNaN(t)) return '';
  const mins = (now - t) / 60000;
  if (!(mins >= 1)) return 'just now';
  if (mins < 60) return `${Math.floor(mins)} min ago`;
  if (mins < 60 * 24) return `${Math.floor(mins / 60)} h ago`;
  if (mins < 60 * 48) return 'yesterday';
  const d = new Date(t);
  return `${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

/** The number a spec carries in its folder name (the library's `name`): `020-per-spec-repository` is 020. */
export const specNum = (spec) => { const m = /^(\d+)-/.exec(String((spec && spec.name) || '')); return m ? m[1] : null; };
/** What a spec-bound tile says it is pointing at: `Spec 020 \u00b7 Per-spec repository`. */
export function specLabel(spec) {
  if (!spec) return null;
  const n = specNum(spec);
  const title = String(spec.title || String(spec.name || '').replace(/^\d+-/, '').replace(/-/g, ' ')).trim();
  return n ? `Spec ${n} \u00b7 ${title}` : title;
}
