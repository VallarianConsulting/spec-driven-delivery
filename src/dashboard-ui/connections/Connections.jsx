// Spec 009 FR-925, ported to React (spec 017): the Connections view, in the approved Graphite reference look. It only READS /api/connections
// and draws it; it has no form and sends nothing else (FR-924). Same requests as the script it replaces. The ids are the page's contract
// with its tests: #conn, #list, .card, .name, .state, dl, .note, and the reference's conn-howto / conn-list / conn-* / card-sync-hub / hub-* ids.
import { useEffect, useState } from 'react';
import { Brackets, Brand } from '../shared/Brackets.jsx';

const NAME_STYLE = { font: '600 18px var(--sans)', margin: 0 }; // the reference's connection-card title, so .name matches across the view
const DL_STYLE = { margin: 0, display: 'grid', gridTemplateColumns: 'max-content 1fr', gap: '6px 18px', font: 'var(--t-small)' };

const stateLabel = (s) => (s === 'connected' ? 'Connected' : s === 'needs reconnect' ? 'Needs reconnect' : s === 'not connected' ? 'Not connected' : 'Cannot be read');
const stateCls = (s) => (s === 'connected' ? 'st ok' : s === 'needs reconnect' || s === 'cannot be read' ? 'st bad' : 'st');
const when = (iso) => (iso ? iso.replace('T', ' ').slice(0, 16) + ' UTC' : 'unknown');

function ConnectionCard({ c }) {
  const rows = c.state === 'not connected' || c.state === 'cannot be read' ? [] : [
    ['Workspace', c.workspace || 'unknown'], ['Connected by', `${c.connectedBy || 'unknown'}, ${when(c.connectedAt)}`],
    ['Granted', c.scopes.length ? c.scopes.join(', ') : 'none recorded'], ['Access expires', when(c.accessExpiresAt)],
  ];
  return (
    <section className="card c6" data-testid={`conn-${c.service}`} data-state={c.state} style={{ gap: '12px' }}>
      <Brackets />
      <div className="hd"><h2 className="name" style={NAME_STYLE}>{c.label}</h2><span className={stateCls(c.state)}>{stateLabel(c.state)}</span></div>
      {rows.length ? (
        <dl style={DL_STYLE}>{rows.map(([k, v]) => <span key={k} style={{ display: 'contents' }}><dt>{k}</dt><dd>{v}</dd></span>)}</dl>
      ) : null}
      {c.note ? <p className="sub">{c.note}</p> : null}
    </section>
  );
}

// The sync hub: one node per thing this install can be connected to. Linear and GitHub report through /api/connections; sign-in is the door
// itself and is always there; the model key has its own card and its own script, so the hub leaves it to them.
function SyncHub({ conns }) {
  const by = Object.fromEntries(conns.map((c) => [c.service, c]));
  const node = (service, testid, x, y, label, path, delay) => {
    const c = by[service];
    const ok = c && c.state === 'connected';
    return (
      <g className="tool hubt" style={{ animationDelay: `${delay}s` }} tabIndex={0} role="img" aria-label={label} data-testid={testid} data-state={c ? (ok ? 'ok' : 'error') : 'ok'}>
        <rect x={x} y={y} width="30" height="30" rx="6" className={`node${c && !ok ? ' bad' : ''}`} />
        <g transform={`translate(${x + 15},${y + 15})`} style={{ color: 'var(--fg2)' }}>
          <g fill="none" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" strokeLinejoin="round">{path}</g>
        </g>
        <text x={x + 15} y={y < 60 ? 13 : 144} textAnchor="middle" fontSize="9" fill="var(--fg3)" fontFamily="var(--sans)" className="hubl" style={{ animationDelay: `${delay}s` }}>{label}</text>
      </g>
    );
  };
  const linear = by.linear; const github = by.github;
  const connected = conns.filter((c) => c.state === 'connected').length + 1; // sign-in counts as connected: it is the door
  const names = conns.filter((c) => c.state !== 'connected').map((c) => c.label.toLowerCase());
  return (
    <section className="card c6" style={{ gridRow: 'span 2', gap: '12px' }} data-testid="card-sync-hub" data-state={connected === conns.length + 1 ? 'ready' : 'syncing'}>
      <Brackets />
      <div className="hd"><span className="eyebrow">Live</span><span className={connected === conns.length + 1 ? 'st ok' : 'st live'}>{connected === conns.length + 1 ? 'Connected' : 'Syncing'}</span></div>
      <svg className="dg diagram" viewBox="0 0 300 150" role="group" aria-label="Connections" data-testid="sync-hub" data-state={connected === conns.length + 1 ? 'ready' : 'syncing'}>
        <path d="M133,75 H108 V34 H81" className={`flow hubp${linear && linear.state === 'connected' ? '' : ' hubp0'}`} style={{ animationDelay: '0.0s' }} />
        <path d="M133,75 H108 V116 H81" className={`flow hubp${github && github.state === 'connected' ? '' : ' hubp1'}`} style={{ animationDelay: '1.7s' }} />
        <path d="M167,75 H192 V34 H219" className="flow hubp" style={{ animationDelay: '3.4s' }} />
        <circle r="2.2" className="pkt hubk" style={{ animationDelay: '0.0s' }}><animateMotion dur="1.1s" repeatCount="indefinite" path="M133,75 H108 V34 H81" /></circle>
        <circle r="2.2" className="pkt hubk" style={{ animationDelay: '1.7s' }}><animateMotion dur="1.1s" repeatCount="indefinite" path="M133,75 H108 V116 H81" /></circle>
        <circle r="2.2" className="pkt hubk" style={{ animationDelay: '3.4s' }}><animateMotion dur="1.1s" repeatCount="indefinite" path="M167,75 H192 V34 H219" /></circle>
        <g transform="translate(133,58)">
          <rect width="34" height="34" rx="7" className="node" />
          <g transform="translate(8,8)" style={{ color: 'var(--fg2)' }}>
            <svg width="18" height="18" viewBox="0 0 24 24"><path d="M3 21V3h4.2l9.6 12.2V3H21v18h-4.2L7.2 8.8V21z" fill="currentColor" /></svg>
          </g>
        </g>
        {node('linear', 'hub-linear', 51, 19, 'Linear', <><rect x="-6" y="-6" width="12" height="12" rx="1.5" /><path d="M-6 -2h12M-6 2h12M-1.5 -6v12" /></>, 0.0)}
        {node('github', 'hub-github', 51, 101, 'GitHub', <><path d="M-6.5 4 -2 -5h4l4.5 9zm2.4 0h9.2M-2 -5l4.5 9" /></>, 1.7)}
        {node(null, 'hub-sign-in', 219, 19, 'Sign-in', <><path d="M-4.5 -6.5h6l3 3v10h-9z" /><path d="M-2 0h4.5M-2 3h4.5" /></>, 3.4)}
        <text x="150" y="112" textAnchor="middle" fontSize="9" fill="var(--fg3)" fontFamily="var(--mono)" className="hubl" style={{ animationDelay: '0.0s' }}>{linear && linear.state === 'connected' ? 'connected · linear' : 'needs setup · linear'}</text>
        <text x="150" y="112" textAnchor="middle" fontSize="9" fill="var(--fg3)" fontFamily="var(--mono)" className="hubl" style={{ animationDelay: '1.7s' }}>{github && github.state === 'connected' ? 'connected · github' : 'needs setup · github'}</text>
        <text x="150" y="112" textAnchor="middle" fontSize="9" fill="var(--fg3)" fontFamily="var(--mono)" className="hubl" style={{ animationDelay: '3.4s' }}>connected · sign-in</text>
        <text x="150" y="112" textAnchor="middle" fontSize="9" fill="var(--fg3)" fontFamily="var(--mono)" className="hubi">{connected} of {conns.length + 1} connected</text>
      </svg>
      <div className="cp" style={{ marginTop: 'auto' }}>
        <h3>Connections hub</h3>
        <p>{names.length ? `${connected} of ${conns.length + 1} connected. ${names.join(' and ')} need${names.length === 1 ? 's' : ''} attention.` : `${connected} of ${conns.length + 1} connected.`}</p>
      </div>
    </section>
  );
}

export function Connections() {
  const [conns, setConns] = useState(null);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    if (location.search) history.replaceState(null, '', '/connections'); // the token travels in the cookie, not the address
    fetch('/api/connections', { credentials: 'same-origin' }).then((r) => r.json()).then((j) => setConns(j.connections)).catch(() => setFailed(true));
  }, []);

  const modelKey = { service: 'model key', label: 'Model key' };
  return (
    <>
      <header className="top" data-testid="app-header">
        <a className="brand" href="/library" data-testid="brand"><Brand bare />Speckter</a>
        <nav className="nav" aria-label="Pages" data-testid="nav">
          <a href="/library" data-testid="nav-library">Library</a>
          <a href="/connections" data-testid="nav-connections" aria-current="page">Connections</a>
        </nav>
        <div className="right"><span id="signout-slot" /></div>
      </header>
      <main className="wrap" id="conn" data-testid="page-connections">
        <div className="pagehead">
          <div><span className="eyebrow">Connections</span><h1>What this install is connected to</h1><p>Nothing secret is ever shown here. This page has no form for credentials.</p></div>
        </div>
        <div className="note" style={{ marginBottom: 'var(--s4)' }} data-testid="conn-howto">
          <div>To connect, revoke or reset, use a terminal on this machine: <code>spec connect linear</code> <code>spec connect github</code> <code>spec connect revoke linear</code> <code>spec connect reset all</code></div>
        </div>
        <div className="grid" id="list" aria-live="polite" data-testid="conn-list" data-state={failed ? 'error' : conns ? 'ready' : 'loading'}>
          {failed ? <p className="say bad">The status could not be read.</p>
            : !conns ? <p className="say">Loading</p>
              : (
                <>
                  <SyncHub conns={conns} />
                  {conns.map((c) => <ConnectionCard key={c.service} c={c} />)}
                  <section className="card c6" data-testid="conn-model key" data-state="local" style={{ gap: '12px' }}>
                    <Brackets />
                    <div className="hd"><h2 className="name" style={NAME_STYLE}>{modelKey.label}</h2><span className="st">Local</span></div>
                    <dl style={DL_STYLE}><dt>Where</dt><dd>Local listener only</dd></dl>
                    <p className="sub">The key is set from the local page and is never shown again.</p>
                  </section>
                </>
              )}
        </div>
      </main>
      <nav className="tabbar" aria-label="Pages" data-testid="tabbar" style={{ gridTemplateColumns: 'repeat(2, 1fr)' }}>
        <a href="/library" data-testid="tab-library">Library</a>
        <a href="/connections" data-testid="tab-connections" aria-current="page">Connections</a>
      </nav>
    </>
  );
}