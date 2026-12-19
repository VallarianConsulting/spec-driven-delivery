// The page's state and its requests. One view comes from the server (GET /api/view, pushed again on every change through /api/events); every
// action posts to the same endpoint it always did. Nothing here is typed in: every box, question, section and review comes from the view.
import { useSyncExternalStore } from 'react';
import { startConverge } from './converge.js';

// The token travels in an HttpOnly cookie; the page never holds it. Drop it from the address bar.
// Spec 008: the page names its spec on every call (?s=<id>), and its address carries the id so a bookmark opens it.
export const specId = (document.querySelector('meta[name="spec-id"]') || {}).content || null;
export const withSpec = (path) => (specId ? `${path}${path.includes('?') ? '&' : '?'}s=${encodeURIComponent(specId)}` : path);
if (location.search || (specId && location.pathname === '/')) history.replaceState(null, '', specId ? `/s/${specId}` : location.pathname);

export const reduced = matchMedia('(prefers-reduced-motion: reduce)').matches;
// Spec 010: from 1024px up the page is the calm layout; under it, as it was. Under 760px the phone page (Phone.jsx) takes over.
export const calmMQ = matchMedia('(min-width: 1024px)');
export const phoneMQ = matchMedia('(max-width: 760px)');

let snap = {
  view: null, live: false, loadError: null, calm: calmMQ.matches,
  tab: 'interview', open: new Set(['chat']), seen: new Set(), menu: false,
  selected: null, qid: null, custom: '', chat: '', pending: null, error: '', doneRefused: null, picked: null, focusChat: false,
  sig: {}, fresh: null,
};
const subs = new Set();
const subscribe = (f) => { subs.add(f); return () => subs.delete(f); };
export const getState = () => snap;
export const set = (patch) => { const p = typeof patch === 'function' ? patch(snap) : patch; if (!p) return; snap = { ...snap, ...p }; for (const f of subs) f(); };
export const useStore = () => useSyncExternalStore(subscribe, getState);
export const setIn = (key, name, on) => set((st) => { if (st[key].has(name) === on) return null; const n = new Set(st[key]); if (on) n.add(name); else n.delete(name); return { [key]: n }; });

// ---- text helpers shared by the written spec ----
export const INLINE = /(\*\*[^*]+\*\*|`[^`]+`|_[^_]+_)/g;
export const blocksOf = (body) => body.split('\n').map((l) => l.trim()).filter(Boolean);
export const plain = (x) => x.replace(/^[-*]\s+/, '').replace(/\*\*|`/g, '').replace(/^_(.*)_$/, '$1');

// ---- data ----
export async function api(path, body) {
  const r = await fetch(withSpec(path), { method: body ? 'POST' : 'GET', credentials: 'same-origin', headers: body ? { 'content-type': 'application/json' } : {}, body: body ? JSON.stringify(body) : undefined });
  const j = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(j.error || `HTTP ${r.status}`);
  return j;
}
export async function refresh() { apply(await api('/api/view')); }
export async function act(path, body) {
  try { set({ error: '' }); const r = await api(path, body); if (path === '/api/done') set({ doneRefused: r.doneRefused || null }); apply(r); } catch (e) { set({ error: e.message }); }
}
export function submit() {
  const { view: v, custom, selected } = snap; if (!v || !v.question) return;
  const input = custom.trim() || selected || v.question.recommended;
  set({ custom: '' });
  act('/api/answer', { qid: v.question.id, input });
}

// ---- apply a view ----
const sigOf = (v) => ({ arch: JSON.stringify([v.arch.components, v.arch.edges]), spec: JSON.stringify(v.spec.sections.map((x) => x.body).concat(v.spec.intro)) });
const textsOf = (v) => new Set([v.spec.intro, ...v.spec.sections.map((x) => x.body)].join('\n').split('\n').map((l) => plain(l.trim())).filter(Boolean));

// `force`: draw the view again as a first view (the layout changed under it)
export function apply(v, force = false) {
  // Spec 008: a closed spec shows the close-out screen (closed.js) instead of the working page.
  if (window.__closed && window.__closed(v)) { set({ view: v, closed: true }); return; }
  const prev = force ? null : snap.view;
  const body = (x) => JSON.stringify({ ...x, version: 0 });
  if (prev && !snap.closed && body(prev) === body(v)) return; // a push for a change this page already shows
  const sig = sigOf(v);
  const changed = prev && (sig.arch !== snap.sig.arch || sig.spec !== snap.sig.spec);
  const prevTexts = prev ? textsOf(prev) : null;
  const fresh = changed && !reduced ? prevTexts : null;
  const isFresh = (t) => fresh && !fresh.has(plain(t));
  const patch = { view: v, closed: false, sig, fresh };
  // the question the person is looking at starts on the option the page recommends
  if (v.question && (snap.selected == null || snap.qid !== v.question.id)) { patch.selected = v.question.recommended; patch.qid = v.question.id; }
  // calm layout: every written-spec section is a drop-down; the first three and any section that just changed start open, the rest stay folded
  const seen = new Set(force ? [] : snap.seen); const open = new Set(snap.open);
  if (calmMQ.matches) {
    v.spec.sections.forEach((sec, i) => {
      const key = `spec:${sec.heading}`;
      const texts = sec.waiting ? [] : blocksOf(sec.body);
      if (!seen.has(key)) { seen.add(key); if (i < 3) open.add(key); }
      if (texts.some(isFresh)) open.add(key);
    });
  }
  patch.seen = seen; patch.open = open; patch.calm = calmMQ.matches;
  document.title = `spec: ${v.name}`;
  set(patch);
  if (changed && !reduced) startConverge(v.arch.layout || { width: 0, height: 0, nodes: [] });
}

// ---- live: server-sent events, with the page re-fetching on each push ----
function connect() {
  const es = new EventSource(withSpec('/api/events'));
  es.addEventListener('hello', () => set({ live: true }));
  es.addEventListener('update', () => { refresh().catch(() => {}); });
  es.onerror = () => set({ live: false });
}

export function start() {
  calmMQ.addEventListener('change', () => { const v = snap.view; if (v) { set({ seen: new Set() }); apply(v, true); } else set({ calm: calmMQ.matches }); });
  // the closed.js screen asks the page for these
  window.__specDash = { get ui() { return snap; }, api, apply, withSpec, specId };
  refresh().then(connect).catch((e) => set({ loadError: e.message }));
}
