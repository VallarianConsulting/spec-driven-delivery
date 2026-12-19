// Spec 008 FR-789, ported to React (spec 017): the All specs page, in the approved Graphite reference look. Built from /api/specs;
// nothing is typed in here. Same requests as the script it replaces: GET /api/specs (retried while the ticket states are pending) and
// POST /api/specs/new. The ids are the page's contract with its tests: #lib, [data-spec-row], [data-filter], [data-role="title"],
// [data-role="bar"], [data-testid="new-spec"], new-form/new-idea/new-error/new-start/new-cancel, recently-closed, library-empty-note.
import { useEffect, useRef, useState } from 'react';
import { Brackets, Brand } from '../shared/Brackets.jsx';

const pad = (n) => String(n).padStart(2, '0');
const md = (iso) => { const d = new Date(iso); return Number.isNaN(d.getTime()) ? '' : `${pad(d.getMonth() + 1)}-${pad(d.getDate())}`; };
function rel(iso) {
  const mins = (Date.now() - new Date(iso).getTime()) / 60000;
  if (!(mins >= 0)) return 'just now';
  if (mins < 1) return 'just now';
  if (mins < 60) return `${Math.floor(mins)} min ago`;
  if (mins < 60 * 24) return `${Math.floor(mins / 60)} h ago`;
  if (mins < 60 * 48) return 'yesterday';
  return md(iso);
}
const plural = (n, w) => `${n} ${w}${n === 1 ? '' : 's'}`;
const ticketText = (t) => (t ? `${plural(t.total, 'ticket')}${t.done == null ? '' : t.done >= t.total ? ', all done' : `, ${t.done} done`}` : '');
// the reference row carries the spec's number; the spec folder name carries it (001-shapes-for-the-spec-tool)
const specNum = (s) => { const m = String(s.name || '').match(/^(\d+)/); return m ? `Spec ${m[1]}` : ''; };
const stCls = (status) => (status === 'needs-you' ? 'st live' : status === 'approved' ? 'st ok' : 'st');
const TITLE_STYLE = { font: '600 16px/1.35 var(--sans)' };

const api = async (path, body) => {
  const r = await fetch(path, { method: body ? 'POST' : 'GET', credentials: 'same-origin', headers: body ? { 'content-type': 'application/json' } : {}, body: body ? JSON.stringify(body) : undefined });
  const j = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(j.error || `HTTP ${r.status}`);
  return j;
};

function LiveRow({ s }) {
  const pct = s.total ? Math.round((s.answered / s.total) * 100) : 0;
  return (
    <div className="c6">
      <a className="card" href={`/s/${s.id}`} data-spec-row="" data-id={s.id} data-status={s.status} data-testid={`spec-row-${s.id}`} data-state={s.status} style={{ gap: '12px' }}>
        <Brackets />
        <div className="hd"><span className="eyebrow">{specNum(s)}</span><span className={stCls(s.status)}>{s.statusLabel}</span></div>
        <h2 style={TITLE_STYLE} data-role="title">{s.title}</h2>
        <div className={`bar${s.status === 'approved' ? ' ok' : ''}`} data-role="bar"><i style={{ width: `${pct}%` }} /></div>
        <div className="hd"><span className="say">{`${s.answered} of ${s.total} answered`}</span><span className="say">{rel(s.lastChange)}</span></div>
      </a>
    </div>
  );
}

function DoneRow({ s }) {
  const at = s.status === 'archived' ? (s.archived && s.archived.at) || s.lastChange : s.closed && s.closed.at;
  const sub = `${s.status === 'archived' ? 'Archived' : 'Closed'} ${md(at)}`;
  const tickets = ticketText(s.tickets);
  return (
    <div className="c6">
      <a className="card" href={`/s/${s.id}`} data-spec-row="" data-id={s.id} data-status={s.status} data-testid={`spec-row-${s.id}`} data-state={s.status} style={{ gap: '12px' }}>
        <Brackets />
        <div className="hd"><span className="eyebrow">{specNum(s)}</span><span className={`st${s.status === 'archived' ? '' : ' ok'}`}>{s.status === 'archived' ? 'Archived' : 'Closed'}</span></div>
        <h2 style={TITLE_STYLE} data-role="title">{s.title}</h2>
        <div className="hd"><span className="say">{sub}{tickets ? ` · ${tickets}` : ''}</span></div>
      </a>
    </div>
  );
}

function NewForm({ idea, setIdea, error, busy, onSubmit, onCancel }) {
  const ta = useRef(null);
  useEffect(() => { if (ta.current) ta.current.focus(); }, []);
  return (
    <form className="card" data-testid="new-form" style={{ padding: 'var(--s4)', display: 'flex', flexDirection: 'column', gap: 'var(--s3)', margin: '0 0 var(--s4)' }} onSubmit={onSubmit}>
      <label htmlFor="idea" style={{ font: 'var(--t-small)', color: 'var(--dim2)' }}>What do you want to build?</label>
      <textarea id="idea" ref={ta} className="input" data-testid="new-idea" maxLength={4000} placeholder="For example: a tool that renames my photos by the date they were taken" value={idea} onChange={(e) => setIdea(e.target.value)} style={{ minHeight: '96px', resize: 'vertical' }} />
      <p className={`say${error ? ' bad' : ''}`} role="alert" data-testid="new-error">{error}</p>
      <div style={{ display: 'flex', gap: '10px' }}>
        <button className="btn primary" type="submit" data-testid="new-start" disabled={busy}>{busy ? 'Starting…' : 'Start'}</button>
        <button className="btn" type="button" data-testid="new-cancel" onClick={onCancel}>Cancel</button>
      </div>
    </form>
  );
}

export function Library() {
  const [d, setD] = useState(null);
  const [failed, setFailed] = useState('');
  const [filter, setFilter] = useState('live');
  const [form, setForm] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [idea, setIdea] = useState('');

  useEffect(() => {
    if (location.search || location.pathname !== '/') history.replaceState(null, '', '/'); // the token travels in the cookie, not the address
    let live = true;
    const retries = { n: 0 };
    async function load() {
      try {
        const j = await api('/api/specs');
        if (!live) return;
        setD(j);
        // ticket states arrive in the background: look again shortly, a few times at most
        if (j.pending && retries.n < 3) { retries.n += 1; setTimeout(load, 2500); }
      } catch (e) { if (live) setFailed(`Cannot load the specs: ${e.message}`); }
    }
    load();
    return () => { live = false; };
  }, []);

  const submit = async (ev) => {
    ev.preventDefault();
    const v = idea.trim();
    if (!v) { setError('Say what you want built first.'); return; }
    setBusy(true); setError('');
    try { const j = await api('/api/specs/new', { idea: v }); location.href = j.url; } catch (e) { setBusy(false); setError(e.message); }
  };

  if (failed) return (
    <main className="wrap" id="lib" data-testid="page-library">
      <p className="say bad" role="alert" style={{ padding: '20px 0' }}>{failed}</p>
    </main>
  );

  const specs = d ? d.specs : [];
  const counts = d ? d.counts : { live: 0, closed: 0, archived: 0 };
  const live = specs.filter((s) => ['needs-you', 'interview-running', 'approved'].includes(s.status));
  const closed = specs.filter((s) => s.status === 'closed');
  const archived = specs.filter((s) => s.status === 'archived');
  const shown = filter === 'live' ? live : filter === 'closed' ? closed : archived;
  const who = (d && d.human) || '';
  const initials = who.split(/\s+/).filter(Boolean).slice(0, 2).map((x) => x[0].toUpperCase()).join('') || '·';
  const chip = (key, label, testid) => (
    <button type="button" aria-pressed={filter === key ? 'true' : 'false'} data-filter={key} data-testid={testid} onClick={() => { setFilter(key); setForm(false); }}>{label}</button>
  );

  return (
    <>
      <header className="top" data-testid="app-header">
        <a className="brand" href="/library" data-testid="brand"><Brand bare />Speckter</a>
        <nav className="nav" aria-label="Pages" data-testid="nav">
          <a href="/library" data-testid="nav-library" aria-current="page">Library</a>
          <a href="/connections" data-testid="nav-connections">Connections</a>
        </nav>
        <div className="right"><div className="who"><span data-testid="who-name">{who}</span><div className="avatar" aria-hidden="true">{initials}</div></div><span id="signout-slot" /></div>
      </header>
      <main className="wrap" id="lib" data-testid="page-library">
        <div className="pagehead">
          <div><span className="eyebrow">Library</span><h1>All specs</h1><p>Every spec on this install, newest first.</p></div>
          <button className="btn primary" type="button" data-testid="new-spec" onClick={() => { setForm(!form); setError(''); }}>New spec</button>
        </div>
        <div className="toolbar" style={{ marginBottom: 'var(--s4)', justifyContent: 'space-between' }}>
          <div className="seg" data-testid="library-filter">
            {chip('live', `Open · ${counts.live}`, 'filter-open')}
            {chip('closed', `Closed · ${counts.closed}`, 'filter-closed')}
            {chip('archived', counts.archived ? `Archived · ${counts.archived}` : 'Archived', 'filter-archived')}
          </div>
          {filter === 'live' && closed.length ? <a className="btn sm" href={`/s/${closed[0].id}`} data-testid="recently-closed">Recently closed</a> : null}
        </div>
        {form ? <NewForm idea={idea} setIdea={setIdea} error={error} busy={busy} onSubmit={submit} onCancel={() => { setForm(false); setError(''); }} /> : null}
        {!d ? null : !specs.length ? (
          <p className="say" data-testid="library-empty-note" data-state="empty">No specs yet. Start one with New spec.</p>
        ) : !shown.length ? (
          <p className="say" style={{ marginTop: '20px' }}>{filter === 'live' ? 'Nothing is live right now. Start one with New spec.' : filter === 'closed' ? 'No closed specs yet.' : 'Nothing is archived.'}</p>
        ) : (
          <div className="grid" data-testid="spec-list" data-state="ready">
            {shown.map((s) => (filter === 'live' ? <LiveRow key={s.id} s={s} /> : <DoneRow key={s.id} s={s} />))}
          </div>
        )}
      </main>
      <nav className="tabbar" aria-label="Pages" data-testid="tabbar" style={{ gridTemplateColumns: 'repeat(2, 1fr)' }}>
        <a href="/library" data-testid="tab-library" aria-current="page">Library</a>
        <a href="/connections" data-testid="tab-connections">Connections</a>
      </nav>
    </>
  );
}