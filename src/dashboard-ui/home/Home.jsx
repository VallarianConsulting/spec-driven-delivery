// Spec 019: the tile home. Signed in, a person lands here and sees their tiles; Edit layout adds, removes, resizes and reorders them, and every
// change is saved as it is made (PUT /api/layout), per signed-in person, so the layout comes back on any device. With nothing saved, the default set.
import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { useReducedMotion } from 'motion/react';
import { Tile } from './tiles.jsx';
import { useEndpoint, useChanges, chosenSpec, getJson, ApiError } from './data.js';
import { DEFAULT_LAYOUT, TILES, fromWire, toWire, missing, add, remove, resize, shift, moveBefore } from './layout.js';

const I = (d, extra) => <svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">{d}{extra}</svg>;
const ICON = {
  home: <path d="M3 11 12 3l9 8v10h-6v-6H9v6H3z" />,
  spec: (<><path d="M6 3h9l4 4v14H6z" /><path d="M14 3v5h5M9 13h7M9 17h7" /></>),
  library: <path d="M4 4h4v16H4zM10 4h4v16h-4zM16 6l4 1-3 13-4-1z" />,
  connections: (<><circle cx="6" cy="12" r="3" /><circle cx="18" cy="6" r="3" /><circle cx="18" cy="18" r="3" /><path d="M9 11l6-4M9 13l6 4" /></>),
  pencil: <path d="M4 20h4L19 9l-4-4L4 16z" />,
  plus: <path d="M12 5v14M5 12h14" />,
};
const PICK_ICON = { 'spec-progress': ICON.spec, 'open-questions': ICON.library, 'mini-graph': ICON.connections, tickets: ICON.library, cost: ICON.spec, connections: ICON.connections, tests: <path d="M5 12l5 5 9-10" />, activity: ICON.home };

// The reference raises any SVG label that would render under the floor (11px at desktop, 12px at phone); words are shortened, never shrunk below it.
function useTextFloor(ref) {
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return undefined;
    const fit = () => {
      const fl = window.innerWidth <= 700 ? 12 : 11;
      el.querySelectorAll('svg text').forEach((t) => {
        const o = t.dataset.o || (t.dataset.o = parseFloat(getComputedStyle(t).fontSize));
        const m = t.getScreenCTM && t.getScreenCTM();
        if (!m || !m.a) return;
        t.style.fontSize = `${Math.max(o, fl / m.a)}px`;
      });
    };
    let raf = 0;
    const later = () => { cancelAnimationFrame(raf); raf = requestAnimationFrame(fit); };
    fit();
    window.addEventListener('resize', later);
    const mo = new MutationObserver(later); // tiles draw their diagrams when their data arrives, long after this page first rendered
    mo.observe(el, { childList: true, subtree: true, characterData: true });
    return () => { window.removeEventListener('resize', later); mo.disconnect(); cancelAnimationFrame(raf); };
  }, [ref]);
}

const greeting = (d = new Date()) => (d.getHours() < 12 ? 'Good morning' : d.getHours() < 18 ? 'Good afternoon' : 'Good evening');
const dateLine = (d = new Date()) => d.toLocaleDateString('en-GB', { weekday: 'long', day: 'numeric', month: 'long' });

export function Home() {
  const reduced = useReducedMotion();
  const root = useRef(null);
  const specs = useEndpoint('/api/specs', 0);
  const who = useEndpoint('/api/whoami', 0);
  const chosen = chosenSpec(specs.data);
  const open = ((specs.data && specs.data.specs) || []).filter((s) => s.status !== 'closed' && s.status !== 'archived');
  const tick = useChanges(chosen && chosen.id, specs.state === 'ready');

  // ---- the layout: loaded on start, saved as it is made ----
  const [list, setList] = useState(null); // [{ id, size }] or null while loading
  const [loadErr, setLoadErr] = useState(null);
  const [editing, setEditing] = useState(false);
  const [picker, setPicker] = useState(false);
  const [dragging, setDragging] = useState(null);
  const [save, setSave] = useState({ state: 'idle', text: '' });
  const queue = useRef(Promise.resolve());

  useEffect(() => {
    let off = false;
    getJson('/api/layout').then((j) => { if (!off) setList(fromWire(j.tiles)); }, (e) => { if (!off) { setLoadErr(e); setList(DEFAULT_LAYOUT.map((t) => ({ ...t }))); } });
    return () => { off = true; };
  }, []);

  const persist = useCallback((next) => {
    setList(next);
    setSave({ state: 'saving', text: 'Saving…' });
    queue.current = queue.current.then(async () => {
      try {
        const r = await fetch('/api/layout', { method: 'PUT', credentials: 'same-origin', headers: { 'content-type': 'application/json' }, body: JSON.stringify(toWire(next)) });
        if (!r.ok) { const j = await r.json().catch(() => ({})); throw new ApiError(j.error || `the dashboard answered ${r.status}`, r.status); }
        setSave({ state: 'saved', text: 'Saved' });
      } catch (e) { setSave({ state: 'error', text: `Not saved: ${e.message}. Your change is on this page only.` }); }
    });
  }, []);

  const frameFor = (id, index) => ({
    size: list.find((t) => t.id === id).size, editing, index, count: list.length, dragging,
    onRemove: (x) => persist(remove(list, x)), onSize: (x, s) => persist(resize(list, x, s)), onMove: (x, by) => persist(shift(list, x, by)),
    onDragStart: setDragging, onDragEnd: () => setDragging(null),
    onDropOn: (target) => { if (dragging) { setDragging(null); persist(moveBefore(list, dragging, target)); } },
  });

  useTextFloor(root);

  const ctx = { specs, chosen, open, tick, reduced };
  const name = who.data && who.data.signedIn ? (who.data.signedIn.display || who.data.signedIn.name) : null;
  const human = name || (specs.data && specs.data.human) || '';
  const first = String(human).split(/[ @]/)[0];
  const signedIn = !!(who.data && who.data.signedIn);
  const signedLabel = signedIn ? (who.data.signedIn.display ? `${who.data.signedIn.display} (${who.data.signedIn.name})` : who.data.signedIn.name) : '';
  const signOut = async () => { try { await fetch('/api/signout', { method: 'POST', credentials: 'same-origin', headers: { 'content-type': 'application/json' }, body: '{}' }); } catch { /* reload either way */ } location.replace('/'); };
  const specLink = chosen ? `/s/${chosen.id}` : '/library';
  const left = list ? missing(list) : [];

  return (
    <div ref={root} className={editing ? 'editing' : ''} data-testid="speckter-home" data-motion={reduced ? 'off' : 'on'} data-own-signout="">
      <header className="top" data-testid="app-header">
        <a className="brand" href="/home" data-testid="brand">
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.4" aria-hidden="true"><circle cx="12" cy="12" r="9" stroke="var(--rule4)" /><ellipse cx="12" cy="12" rx="9" ry="4" transform="rotate(-30 12 12)" /><circle cx="12" cy="12" r="2" fill="currentColor" /></svg>Speckter
        </a>
        <nav className="nav" aria-label="Pages" data-testid="nav">
          <a href="/home" data-testid="nav-home" aria-current="page">Home</a>
          <a href={specLink} data-testid="nav-spec">Spec</a>
          <a href="/library" data-testid="nav-library">Library</a>
          <a href="/connections" data-testid="nav-connections">Connections</a>
        </nav>
        <div className="right" {...(signedIn ? { 'data-signed-in': '' } : {})}>
          {signedIn ? <span className="sr">Signed in as {signedLabel}</span> : null}
          {human ? <div className="who"><span data-testid="who-name">{human}</span><div className="avatar" aria-hidden="true">{String(human).replace(/[^A-Za-z0-9 ]/g, '').split(' ').filter(Boolean).slice(0, 2).map((w) => w[0]).join('').toUpperCase() || '?'}</div></div> : null}
          {signedIn ? <button type="button" className="btn sm" data-testid="sign-out" onClick={signOut}>Sign out</button> : null}
        </div>
      </header>

      <main className="wrap" data-testid="page-home">
        <div className="pagehead">
          <div>
            <span className="eyebrow">{dateLine()}</span>
            <h1>{greeting()}{first ? `, ${first}` : ''}</h1>
            <p>Your dashboard. Build it from the tiles you use.</p>
          </div>
          <div className="toolbar">
            {editing ? (
              <>
                <button type="button" className="btn" data-testid="reset-layout" onClick={() => persist(DEFAULT_LAYOUT.map((t) => ({ ...t })))}>Reset layout</button>
                <button type="button" className="btn" data-testid="add-tile" onClick={() => setPicker(true)}>{I(ICON.plus)}Add tile</button>
                <button type="button" className="btn primary" data-testid="done-layout" onClick={() => { setEditing(false); setPicker(false); }}>Done</button>
              </>
            ) : (
              <button type="button" className="btn" data-testid="edit-layout" disabled={!list} onClick={() => setEditing(true)}>{I(ICON.pencil)}Edit layout</button>
            )}
          </div>
        </div>
        {loadErr ? <p className="say bad" role="alert" data-testid="layout-note">Your saved layout could not be read ({loadErr.message}), so the default set is shown.</p> : null}
        {editing ? (
          <p className="say" style={{ margin: '-12px 0 16px' }} data-testid="edit-hint">
            Drag a handle to move a tile (on a phone, use the arrows). Remove a tile with the cross; it goes back to the picker. Changes save as you make them.{' '}
            <span data-testid="layout-save" data-state={save.state} role="status">{save.text}</span>
          </p>
        ) : null}

        <div className="grid tiles" data-testid="tile-grid" data-state={!list ? 'loading' : editing ? 'edit' : 'view'}>
          {list ? list.map((t, i) => <Tile key={t.id} id={t.id} frame={frameFor(t.id, i)} ctx={ctx} />) : null}
          {list && list.length === 0 && !editing ? <div className="c12"><p className="say" data-testid="grid-empty">No tiles yet. Choose Edit layout, then Add tile.</p></div> : null}
          {editing && dragging ? (
            <div className="c4" onDragOver={(e) => e.preventDefault()} onDrop={(e) => { e.preventDefault(); setDragging(null); persist(moveBefore(list, dragging, null)); }}>
              <div className="drop" data-testid="drop-slot">Drop here</div>
            </div>
          ) : null}
          {editing && left.length ? (
            <div className="c8"><button type="button" className="addtile" data-testid="add-tile-slot" onClick={() => setPicker(true)}>{I(ICON.plus)}Add tile</button></div>
          ) : null}
        </div>

        {editing && picker ? (
          <aside className="picker" data-testid="tile-picker" data-state="open" aria-label="Add a tile">
            <h2>Add a tile</h2>
            {left.length ? left.map((t) => (
              <button key={t.id} type="button" className="pick" data-testid={`pick-${t.ref}`} onClick={() => { persist(add(list, t.id)); if (left.length === 1) setPicker(false); }}>
                <span className="ic">{I(PICK_ICON[t.id])}</span><span><b>{t.title}</b><span className="m">{t.blurb}</span></span>
              </button>
            )) : <p className="say" data-testid="picker-empty">Every tile is already on your home.</p>}
            <button type="button" className="btn wide" data-testid="picker-close" onClick={() => setPicker(false)}>Close</button>
          </aside>
        ) : null}
      </main>

      <nav className="tabbar" aria-label="Pages" data-testid="tabbar" style={{ gridTemplateColumns: 'repeat(4,1fr)' }}>
        <a href="/home" data-testid="tab-home" aria-current="page">{I(ICON.home)}Home</a>
        <a href={specLink} data-testid="tab-spec">{I(ICON.spec)}Spec</a>
        <a href="/library" data-testid="tab-library">{I(ICON.library)}Library</a>
        <a href="/connections" data-testid="tab-connections">{I(ICON.connections)}Connections</a>
      </nav>
    </div>
  );
}
