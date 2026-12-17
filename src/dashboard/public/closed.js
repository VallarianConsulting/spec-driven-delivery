// Spec 008 FR-785: the close-out screen for a closed spec. Built from the view's `closed` block (the page's own
// /api/view); nothing is typed in here. Layout and tokens are the approved phone mock (390x844); wider screens get
// the same content in a centered column. app.js hands every view to window.__closed first and stops when it says true.
(() => {
  'use strict';
  const el = (tag, style, attrs, ...kids) => {
    const e = document.createElement(tag);
    if (style) e.className = style;
    for (const [k, v] of Object.entries(attrs || {})) { if (v === false || v == null) continue; e.setAttribute(k, v === true ? '' : v); }
    for (const k of kids.flat()) if (k != null) e.append(k.nodeType ? k : document.createTextNode(k));
    return e;
  };
  const CSS = `
#croot{--bg:#0f1115;--tx:#e6e8ec;--mut:#9aa1ad;--dim:#8b93a1;--card:#171a21;--bd:#262a33;--bd2:#343a45;--ok:#4ade80;--okbd:#285c3c;--amb:#f5b14c;position:fixed;inset:0;overflow:auto;background:var(--bg);color:var(--tx);font-family:Inter,system-ui,sans-serif;z-index:50}
#croot,#croot *{box-sizing:border-box}
#croot a{color:var(--mut)}#croot a:hover{color:var(--tx)}
#croot .col{width:100%;max-width:920px;margin:0 auto;min-height:100%;display:flex;flex-direction:column}
#croot header{padding:16px 20px 12px;display:flex;flex-direction:column;gap:10px;border-bottom:1px solid var(--bd)}
#croot .back{font-size:14px;text-decoration:none;display:flex;align-items:center;gap:6px;min-height:44px;align-self:flex-start;padding-right:12px}
#croot .badge{font-size:12px;font-weight:600;color:var(--ok);border:1px solid var(--okbd);border-radius:999px;padding:3px 10px}
#croot .badge.arch{color:var(--mut);border-color:var(--bd2)}
#croot .line{display:flex;align-items:center;gap:10px;flex-wrap:wrap}
#croot .when{font-size:12px;color:var(--dim)}
#croot h1{margin:0;font-size:20px;font-weight:700;line-height:1.3;overflow-wrap:anywhere}
#croot main{flex-grow:1;padding:16px 20px;display:flex;flex-direction:column;gap:14px}
#croot section.card{background:var(--card);border:1px solid var(--bd);border-radius:12px;padding:16px;display:flex;flex-direction:column;gap:8px}
#croot h2{margin:0;font-size:13px;font-weight:600;color:var(--mut)}
#croot .sum{margin:0;font-size:15px;line-height:1.45;overflow-wrap:anywhere}
#croot .facts{font-size:13px;color:var(--mut)}
#croot .prog{display:flex;flex-direction:column;gap:12px}
#croot .prog .hd{display:flex;justify-content:space-between;align-items:baseline;gap:8px}
#croot .bar{height:6px;background:var(--bd);border-radius:3px}
#croot .bar div{height:6px;background:var(--ok);border-radius:3px}
#croot .tk{display:flex;flex-direction:column;gap:8px;font-size:14px}
#croot .tk>div{display:flex;justify-content:space-between;gap:12px}
#croot .tk [data-role="name"]{overflow-wrap:anywhere;min-width:0}
#croot .tk [data-role="status"]{flex:none}
#croot .all{font-size:13px;min-height:44px;display:flex;align-items:center;background:none;border:0;padding:0;color:var(--mut);cursor:pointer;font-family:inherit;text-decoration:underline}
#croot ul.alltk{margin:0;padding:0;list-style:none;display:flex;flex-direction:column;gap:6px;font-size:13px}
#croot ul.alltk li{display:flex;justify-content:space-between;gap:12px}
#croot .links{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:10px}
#croot .links a{text-decoration:none;color:var(--tx);border:1px solid var(--bd);border-radius:10px;padding:14px;font-size:14px;min-height:44px;display:flex;align-items:center}
#croot .note{margin:0;font-size:13px;color:var(--dim);line-height:1.4}
#croot footer{padding:12px 20px 24px;display:flex;gap:10px}
#croot footer button{flex:1;height:48px;background:transparent;border-radius:10px;font:500 14px Inter,sans-serif;cursor:pointer}
#croot .err{margin:0 20px 8px;font-size:13px;color:var(--amb)}
@media (min-width:760px){#croot .links{grid-template-columns:repeat(4,minmax(0,1fr))}}`;
  const COLOR = { review: '#f5b14c', building: '#9aa1ad', todo: '#9aa1ad', done: '#4ade80', unknown: '#8b93a1', cancelled: '#8b93a1' };
  const pad = (n) => String(n).padStart(2, '0');
  const md = (iso) => { const d = new Date(iso); return Number.isNaN(d.getTime()) ? '' : `${pad(d.getMonth() + 1)}-${pad(d.getDate())}`; };
  const ui = { all: false, error: '', timer: null, tries: 0 };

  function ensureStyles() {
    if (document.getElementById('closed-css')) return;
    const st = document.createElement('style');
    st.id = 'closed-css';
    st.textContent = `${CSS}\n#root,#mroot{display:none!important}`;
    document.head.append(st);
    const m = document.getElementById('mroot'); if (m) m.remove(); // the phone page is not used for a closed spec
  }
  function leave() {
    const c = document.getElementById('croot'); if (c) c.remove();
    const st = document.getElementById('closed-css'); if (st) st.remove();
    clearTimeout(ui.timer);
  }

  async function act(path, then) {
    const sd = window.__specDash;
    try { ui.error = ''; const j = await sd.api(path, {}); then(j); } catch (e) { ui.error = e.message; if (window.__closedView) render(window.__closedView); }
  }

  function render(v) {
    window.__closedView = v;
    const c = v.closed;
    const sd = window.__specDash;
    const by = c.by.kind === 'agent' ? 'the agent' : c.by.name || 'a person';
    const name = c.title || v.name;
    const t = c.tickets;
    const pct = t.known && t.total ? Math.round((t.done / t.total) * 100) : 0;
    const facts = [c.stakesLabel, c.parts ? `${c.parts} ${c.parts === 1 ? 'part' : 'parts'}` : null, t.total ? `${t.total} ${t.total === 1 ? 'ticket' : 'tickets'}` : null].filter(Boolean).join(' · ');
    const back = el('a', 'back', { href: '/', 'data-testid': 'back' }, (() => { const s = document.createElementNS('http://www.w3.org/2000/svg', 'svg'); s.setAttribute('aria-hidden', 'true'); s.setAttribute('width', '14'); s.setAttribute('height', '14'); s.setAttribute('viewBox', '0 0 14 14'); s.setAttribute('fill', 'none'); s.setAttribute('stroke', '#9aa1ad'); s.setAttribute('stroke-width', '1.6'); const p = document.createElementNS('http://www.w3.org/2000/svg', 'path'); p.setAttribute('d', 'M9 2L4 7l5 5'); s.append(p); return s; })(), 'All specs');
    const top = t.top.map((x, i) => el('div', null, { 'data-testid': `top-ticket-${i + 1}` }, el('span', null, { 'data-role': 'name' }, x.title), el('span', null, { 'data-role': 'status', style: `color:${COLOR[x.status] || COLOR.unknown}` }, x.label)));
    const allBtn = el('button', 'all', { type: 'button', 'data-testid': 'all-tickets-link', 'aria-expanded': ui.all ? 'true' : 'false' }, `See all ${t.total} tickets`);
    allBtn.addEventListener('click', () => { ui.all = !ui.all; render(v); });
    const prog = el('section', 'card prog', { 'aria-label': 'Build progress' },
      el('div', 'hd', null, el('h2', null, null, 'Build progress'), el('span', null, { 'data-testid': 'progress-count', style: 'font-size:13px' }, t.known ? `${t.done} of ${t.total} done` : `${t.total} ${t.total === 1 ? 'ticket' : 'tickets'} · status unknown`)),
      el('div', 'bar', null, el('div', null, { style: `width:${pct}%` })),
      el('div', 'tk', null, ...top),
      allBtn,
      ui.all ? el('ul', 'alltk', { 'data-testid': 'all-tickets' }, ...t.items.map((x) => el('li', null, null, el('span', null, null, x.title), el('span', null, { style: `color:${COLOR[x.status] || COLOR.unknown}` }, x.label)))) : null);
    const archived = c.archived;
    const reopen = el('button', null, { type: 'button', 'data-testid': 'reopen', style: 'color:#e6e8ec;border:1px solid #343a45' }, `Reopen as v${(c.version || 1) + 1}`);
    reopen.addEventListener('click', () => act('/api/reopen', (j) => { location.href = j.url; }));
    const second = archived
      ? el('button', null, { type: 'button', 'data-testid': 'unarchive', style: 'color:#9aa1ad;border:1px solid #262a33' }, 'Unarchive')
      : el('button', null, { type: 'button', 'data-testid': 'archive', style: 'color:#9aa1ad;border:1px solid #262a33' }, 'Archive');
    second.addEventListener('click', () => act(archived ? '/api/unarchive' : '/api/archive', () => { location.href = '/'; }));
    const dl = c.links.map((l, i) => el('a', null, { href: sd.withSpec(l.href), download: l.file, 'data-testid': `dl-${['graph', 'spec', 'stack', 'prompt'][i] || i}` }, l.label));
    const col = el('div', 'col', { 'data-testid': 'column' },
      el('header', null, null, back,
        el('div', 'line', null, el('span', archived ? 'badge arch' : 'badge', { 'data-testid': 'closed-badge' }, archived ? 'Archived' : 'Closed'),
          el('span', 'when', { 'data-testid': 'closed-meta' }, `Closed ${md(c.at)} by ${by} · locked`)),
        el('h1', null, null, name)),
      el('main', null, null,
        el('section', 'card', { 'aria-label': 'What we are building' }, el('h2', null, null, "What we're building"), el('p', 'sum', { 'data-testid': 'closed-summary' }, c.summary), el('span', 'facts', { 'data-testid': 'closed-facts' }, facts)),
        prog,
        el('section', 'links', { 'aria-label': 'Downloads' }, ...dl),
        el('p', 'note', null, 'Answers are locked. To change the plan, reopen it as a new version; this one stays as the record.')),
      ui.error ? el('p', 'err', { role: 'alert' }, ui.error) : null,
      el('footer', null, null, reopen, second));
    const old = document.getElementById('croot');
    const box = el('div', null, { id: 'croot' }, col);
    if (old) old.replaceWith(box); else document.body.append(box);
    document.title = `${name} (closed)`;
    // ticket states are read in the background: look again shortly while the server says they are on the way
    clearTimeout(ui.timer);
    if (t.pending && ui.tries < 4) { ui.tries += 1; ui.timer = setTimeout(async () => { try { sd.apply(await sd.api('/api/view')); } catch { /* the next push or reload tries again */ } }, 2500); }
  }

  window.__closed = (v) => {
    if (!v || !v.closed) { leave(); return false; }
    ensureStyles();
    render(v);
    return true;
  };
})();
