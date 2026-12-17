// Spec 009 FR-925: the Connections view. It only READS /api/connections and draws it; it has no form and sends nothing else (FR-924).
(() => {
  'use strict';
  if (location.search) history.replaceState(null, '', '/connections'); // the token travels in the cookie, not the address
  const list = document.getElementById('list');
  const el = (tag, cls, ...kids) => { const e = document.createElement(tag); if (cls) e.className = cls; for (const k of kids.flat()) if (k != null) e.append(k.nodeType ? k : document.createTextNode(k)); return e; };
  const when = (iso) => (iso ? iso.replace('T', ' ').slice(0, 16) + ' UTC' : 'unknown');
  function card(c) {
    const cls = c.state === 'connected' ? 'connected' : c.state === 'needs reconnect' ? 'needs' : '';
    const rows = c.state === 'not connected' || c.state === 'cannot be read' ? [] : [
      ['Workspace', c.workspace || 'unknown'], ['Connected by', `${c.connectedBy || 'unknown'}, ${when(c.connectedAt)}`],
      ['Granted', c.scopes.length ? c.scopes.join(', ') : 'none recorded'], ['Access expires', when(c.accessExpiresAt)],
    ];
    return el('section', 'card', el('div', 'name', c.label), el('div', `state ${cls}`, c.state),
      rows.length ? el('dl', '', rows.map(([k, v]) => [el('dt', '', k), el('dd', '', v)])) : null, c.note ? el('div', 'note', c.note) : null);
  }
  fetch('/api/connections', { credentials: 'same-origin' }).then((r) => r.json()).then((j) => {
    list.replaceChildren(...j.connections.map(card));
  }).catch(() => { list.textContent = 'The status could not be read.'; });
})();
