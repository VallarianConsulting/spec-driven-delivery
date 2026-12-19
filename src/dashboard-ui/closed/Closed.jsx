// Spec 008 FR-785, ported to React (spec 017): the close-out screen for a closed spec, in the approved Graphite reference look. Built from
// the view's `closed` block (the page's own /api/view); nothing is typed in here. app.js hands every view to window.__closed first and
// stops when it says true. Same requests as the script it replaces: POST /api/reopen, POST /api/archive, POST /api/unarchive, and
// GET /api/view again while the ticket states are pending. The ids are the page's contract with its tests: back, closed-badge,
// closed-meta, closed-summary, closed-facts, progress-count, top-ticket-N, all-tickets-link, all-tickets, dl-N, reopen, archive/unarchive.
import { useEffect, useRef, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { Brackets } from '../shared/Brackets.jsx';

const pad = (n) => String(n).padStart(2, '0');
const md = (iso) => { const d = new Date(iso); return Number.isNaN(d.getTime()) ? '' : `${pad(d.getMonth() + 1)}-${pad(d.getDate())}`; };
// Graphite hue rule: hue is STATE only — green for done, no hue for the rest (the old amber went with the old palette)
const COLOR = { review: 'var(--fg2)', building: 'var(--mut)', todo: 'var(--mut)', done: 'var(--grn)', unknown: 'var(--dim2)', cancelled: 'var(--dim2)' };
const ARROW = (
  <svg aria-hidden="true" width="14" height="14" viewBox="0 0 14 14" fill="none" stroke="currentColor" strokeWidth="1.6"><path d="M9 2L4 7l5 5" /></svg>
);

export function ClosedView({ v }) {
  const c = v.closed;
  const sd = window.__specDash;
  const [showAll, setShowAll] = useState(false);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const tries = useRef(0);
  const t = c.tickets || { total: 0, done: 0, known: 0, pending: false, top: [], items: [] };
  const by = c.by.kind === 'agent' ? 'the agent' : c.by.name || 'a person';
  const name = c.title || v.name;
  const pct = t.known && t.total ? Math.round((t.done / t.total) * 100) : 0;
  const facts = [c.stakesLabel, c.parts ? `${c.parts} ${c.parts === 1 ? 'part' : 'parts'}` : null, t.total ? `${t.total} ${t.total === 1 ? 'ticket' : 'tickets'}` : null].filter(Boolean).join(' · ');
  const arch = c.archived;

  useEffect(() => { document.title = `${name} (closed)`; }, [name]);
  useEffect(() => {
    document.body.classList.add('closed-view');
    // ticket states are read in the background: look again shortly while the server says they are on the way
    if (t.pending && tries.current < 4) {
      const id = setTimeout(async () => { tries.current += 1; try { sd.apply(await sd.api('/api/view')); } catch { /* the next push or reload tries again */ } }, 2500);
      return () => clearTimeout(id);
    }
    return undefined;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [v]);

  // same contract as the old script: act on a path, run the caller's continuation on success, or show the raw error and stay
  const act = async (path, then) => {
    setBusy(true); setError('');
    try { const j = await sd.api(path, {}); then(j); } catch (e) { setBusy(false); setError(e.message); }
  };

  return (
    <div className="col" data-testid="column">
      <header>
        <a className="back" href="/" data-testid="back">{ARROW}All specs</a>
        <div className="line">
          <span className={`st${arch ? '' : ' ok'}`} data-testid="closed-badge" data-state={arch ? 'archived' : 'closed'}>{arch ? 'Archived' : 'Closed'}</span>
          <span className="when" data-testid="closed-meta">{`Closed ${md(c.at)} by ${by} · locked`}</span>
        </div>
        <h1>{name}</h1>
      </header>
      <main>
        <section className="card" aria-label="What we are building">
          <Brackets />
          <h2>What we're building</h2>
          <p className="sum" data-testid="closed-summary">{c.summary}</p>
          <span className="facts" data-testid="closed-facts">{facts}</span>
        </section>
        <section className="card prog" aria-label="Build progress">
          <Brackets />
          <div className="hd"><h2>Build progress</h2><span className="when" data-testid="progress-count">{t.known ? `${t.done} of ${t.total} done` : `${t.total} ${t.total === 1 ? 'ticket' : 'tickets'} · status unknown`}</span></div>
          <div className="bar"><div style={{ width: `${pct}%` }} /></div>
          <div className="tk">
            {t.top.map((x, i) => (
              <div key={i} data-testid={`top-ticket-${i + 1}`}><span data-role="name">{x.title}</span><span data-role="status" style={{ color: COLOR[x.status] || 'var(--dim2)' }}>{x.label}</span></div>
            ))}
          </div>
          <button type="button" className="all" data-testid="all-tickets-link" aria-expanded={showAll ? 'true' : 'false'} onClick={() => setShowAll(!showAll)}>{`See all ${t.total} tickets`}</button>
          {showAll ? (
            <ul className="alltk" data-testid="all-tickets">
              {t.items.map((x, i) => <li key={i}><span>{x.title}</span><span style={{ color: COLOR[x.status] || 'var(--dim2)' }}>{x.label}</span></li>)}
            </ul>
          ) : null}
        </section>
        <section className="links" aria-label="Downloads">
          {(c.links || []).map((x, i) => (
            <a key={i} data-testid={`dl-${['graph', 'spec', 'stack', 'prompt'][i] || i}`} href={sd.withSpec(x.href)} download={x.file}>{x.label}</a>
          ))}
        </section>
        <p className="note">Answers are locked. To change the plan, reopen it as a new version; this one stays as the record.</p>
        {error ? <p className="say bad" role="alert">{error}</p> : null}
      </main>
      <footer>
        <button type="button" className="btn" data-testid="reopen" disabled={busy} onClick={() => act('/api/reopen', (j) => { location.href = j.url; })}>{`Reopen as v${(c.version || 1) + 1}`}</button>
        <button type="button" className="btn" data-testid={arch ? 'unarchive' : 'archive'} disabled={busy} onClick={() => act(arch ? '/api/unarchive' : '/api/archive', () => { location.href = '/'; })}>{arch ? 'Unarchive' : 'Archive'}</button>
      </footer>
    </div>
  );
}

// app.js hands every closed view here; the old script returned false for anything else and took the screen back down.
let mounted = null;
export function mountClosed() {
  window.__closed = (v) => {
    if (!v || !v.closed) {
      if (mounted) { mounted.box.remove(); mounted = null; document.body.classList.remove('closed-view'); }
      return false;
    }
    if (!mounted) {
      const box = document.createElement('div');
      box.id = 'croot';
      document.body.append(box);
      mounted = { box, root: createRoot(box) };
      mounted.root.render(<ClosedView v={v} />);
      return true;
    }
    if (mounted.root) mounted.root.render(<ClosedView v={v} />);
    return true;
  };
}