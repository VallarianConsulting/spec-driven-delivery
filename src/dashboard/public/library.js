// Spec 008 FR-789: the All specs page. Built from /api/specs; nothing is typed in here. Layout and tokens are the
// approved phone mock (390x844); wider screens get the same content in a centered column (library.html).
(() => {
  'use strict';
  const root = document.getElementById('lib');
  if (location.search || location.pathname !== '/') history.replaceState(null, '', '/'); // the token travels in the cookie, not the address
  const el = (tag, cls, attrs, ...kids) => {
    const e = document.createElement(tag);
    if (cls) e.className = cls;
    for (const [k, v] of Object.entries(attrs || {})) { if (v === false || v == null) continue; e.setAttribute(k, v === true ? '' : v); }
    for (const k of kids.flat()) if (k != null) e.append(k.nodeType ? k : document.createTextNode(k));
    return e;
  };
  const ui = { data: null, filter: 'live', form: false, busy: false, error: '', retries: 0, idea: '' };

  async function api(path, body) {
    const r = await fetch(path, { method: body ? 'POST' : 'GET', credentials: 'same-origin', headers: body ? { 'content-type': 'application/json' } : {}, body: body ? JSON.stringify(body) : undefined });
    const j = await r.json().catch(() => ({}));
    if (!r.ok) throw new Error(j.error || `HTTP ${r.status}`);
    return j;
  }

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
  const MODE = { lead: 'Lead mode', agent: 'Agent mode', evidence: 'Evidence mode' };

  function liveRow(s) {
    const pct = s.total ? Math.round((s.answered / s.total) * 100) : 0;
    const meta = [`${s.answered} of ${s.total} answered`, s.stakesLabel, MODE[s.mode], ticketText(s.tickets)].filter(Boolean).join(' · ');
    return el('a', 'live', { href: `/s/${s.id}`, 'data-spec-row': true, 'data-id': s.id, 'data-status': s.status },
      el('div', 'top', null, el('span', `st ${s.status === 'needs-you' ? 'needs' : s.status === 'approved' ? 'approved' : ''}`, null, s.statusLabel), el('span', 'when', null, rel(s.lastChange))),
      el('span', null, { 'data-role': 'title' }, s.title),
      el('div', null, { 'data-role': 'bar' }, el('div', null, { style: `width:${pct}%` })),
      el('span', 'meta', null, meta));
  }
  function doneRow(s) {
    const at = s.status === 'archived' ? (s.archived && s.archived.at) || s.lastChange : s.closed && s.closed.at;
    const sub = s.status === 'archived' ? `Archived ${md(at)}${s.tickets ? ` · ${ticketText(s.tickets)}` : ''}` : `Closed ${md(at)}${s.tickets ? ` · ${ticketText(s.tickets)}` : ''}`;
    return el('a', 'done', { href: `/s/${s.id}`, 'data-spec-row': true, 'data-id': s.id, 'data-status': s.status },
      el('span', 'tx', null, el('span', null, { 'data-role': 'title' }, s.title), el('span', 'sub', null, sub)),
      el('span', `pill${s.status === 'archived' ? ' arch' : ''}`, null, s.status === 'archived' ? 'Archived' : 'Closed'));
  }

  function newForm() {
    const ta = el('textarea', null, { 'data-testid': 'new-idea', id: 'idea', maxlength: '4000', placeholder: 'For example: a tool that renames my photos by the date they were taken' });
    ta.value = ui.idea;
    ta.addEventListener('input', () => { ui.idea = ta.value; });
    const err = el('p', 'err', { role: 'alert', 'data-testid': 'new-error' }, ui.error);
    const f = el('form', null, { 'data-testid': 'new-form' },
      el('label', null, { for: 'idea' }, 'What do you want to build?'), ta, err,
      el('div', 'btns', null,
        el('button', 'primary', { type: 'submit', 'data-testid': 'new-start', disabled: ui.busy }, ui.busy ? 'Starting…' : 'Start'),
        (() => { const b = el('button', 'ghost', { type: 'button', 'data-testid': 'new-cancel' }, 'Cancel'); b.addEventListener('click', () => { ui.form = false; ui.error = ''; render(); }); return b; })()));
    f.addEventListener('submit', async (ev) => {
      ev.preventDefault();
      const idea = ta.value.trim();
      if (!idea) { err.textContent = 'Say what you want built first.'; return; }
      ui.busy = true; ui.error = ''; render();
      try { const j = await api('/api/specs/new', { idea }); location.href = j.url; } catch (e) { ui.busy = false; ui.error = e.message; render(); }
    });
    setTimeout(() => ta.focus(), 0);
    return f;
  }

  function render() {
    const d = ui.data;
    if (!d) return;
    const live = d.specs.filter((s) => ['needs-you', 'interview-running', 'approved'].includes(s.status));
    const closed = d.specs.filter((s) => s.status === 'closed');
    const archived = d.specs.filter((s) => s.status === 'archived');
    const chip = (key, label) => { const b = el('button', null, { type: 'button', 'data-filter': key, 'aria-pressed': ui.filter === key ? 'true' : 'false' }, el('span', null, null, label)); b.addEventListener('click', () => { ui.filter = key; render(); }); return b; };
    const main = el('main');
    if (ui.filter === 'live') {
      if (!live.length) main.append(el('p', 'empty', null, 'Nothing is live right now. Start one with + New spec.'));
      live.forEach((s) => main.append(liveRow(s)));
      if (closed.length) { main.append(el('h2', null, { 'data-testid': 'recently-closed' }, 'Recently closed')); closed.slice(0, 3).forEach((s) => main.append(doneRow(s))); }
    } else {
      const list = ui.filter === 'closed' ? closed : archived;
      if (!list.length) main.append(el('p', 'empty', null, ui.filter === 'closed' ? 'No closed specs yet.' : 'Nothing is archived.'));
      list.forEach((s) => main.append(doneRow(s)));
    }
    const newBtn = el('button', 'primary', { type: 'button', 'data-testid': 'new-spec' }, '+ New spec');
    newBtn.addEventListener('click', () => { ui.form = !ui.form; ui.error = ''; render(); });
    const col = el('div', 'col', { 'data-testid': 'column' },
      el('header', null, null, el('h1', null, null, 'Specs'), newBtn),
      el('nav', null, { 'aria-label': 'Filter specs' }, chip('live', `Live ${d.counts.live}`), chip('closed', `Closed ${d.counts.closed}`), chip('archived', d.counts.archived ? `Archived ${d.counts.archived}` : 'Archived'), el('a', 'conn', { href: '/connections', 'data-testid': 'connections-link' }, 'Connections')),
      ui.form ? newForm() : null, main);
    root.replaceChildren(col);
    document.title = 'All specs';
  }

  async function load() {
    try {
      ui.data = await api('/api/specs');
      render();
      // ticket states arrive in the background: look again shortly, a few times at most
      if (ui.data.pending && ui.retries < 3) { ui.retries += 1; setTimeout(load, 2500); }
    } catch (e) {
      root.replaceChildren(el('div', 'col', null, el('p', 'empty', { role: 'alert', style: 'padding:20px' }, `Cannot load the specs: ${e.message}`)));
    }
  }
  load();
})();
