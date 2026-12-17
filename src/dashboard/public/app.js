// Spec 006 stage 3 — the live dashboard page. Layout and tokens are the approved
// mock (Main); the answer animation is ported from the approved mock (Converge).
// Everything is built from the view the server sends; nothing is typed here.
(() => {
  'use strict';
  // The token travels in an HttpOnly cookie; the page never holds it. Drop it from the address bar.
  // Spec 008: the page names its spec on every call (?s=<id>), and its address carries the id so a bookmark opens it.
  const specId = (document.querySelector('meta[name="spec-id"]') || {}).content || null;
  const withSpec = (path) => (specId ? `${path}${path.includes('?') ? '&' : '?'}s=${encodeURIComponent(specId)}` : path);
  if (location.search || (specId && location.pathname === '/')) history.replaceState(null, '', specId ? `/s/${specId}` : location.pathname);
  const MONO = "'JetBrains Mono', monospace";
  const root = document.getElementById('root');
  const reduced = matchMedia('(prefers-reduced-motion: reduce)').matches;

  const el = (tag, style, attrs, ...kids) => {
    const e = document.createElement(tag);
    if (style) e.style.cssText = style;
    for (const [k, v] of Object.entries(attrs || {})) { if (v === false || v == null) continue; e.setAttribute(k, v === true ? '' : v); }
    for (const k of kids.flat()) if (k != null) e.append(k.nodeType ? k : document.createTextNode(k));
    return e;
  };
  const S = 'http://www.w3.org/2000/svg';
  const sv = (tag, attrs) => { const e = document.createElementNS(S, tag); for (const [k, v] of Object.entries(attrs || {})) e.setAttribute(k, v); return e; };
  const clamp = (x) => Math.max(0, Math.min(1, x));

  // Spec 007 FR-764 (Eric 2026-12-17): SHAPE says what a box is, COLOUR says its state. Five true geometric families, drawn inline as svg.
  // The one place a kind becomes a shape: KIND_SHAPE (kind -> [family, dashed]). Nothing else in the page branches on a kind.
  const KIND_SHAPE = {
    agent: ['circle'], person: ['circle'],
    service: ['square'], screen: ['square'], browser: ['square'], unknown: ['square', true],
    database: ['hexagon'], file_store: ['hexagon'],
    outside_service: ['diamond'],
    queue: ['triangle'], schedule: ['triangle'],
  };
  const pts = (list) => list.map((p) => p.join(',')).join(' ');
  const FAMILIES = {
    circle: { word: 'Actor', tag: 'circle', geo: (s) => ({ cx: s / 2, cy: s / 2, r: s / 2 - 3 }) },
    square: { word: 'Code', tag: 'rect', geo: (s) => ({ x: 3, y: 3, width: s - 6, height: s - 6, rx: Math.round(s / 8) }) },
    hexagon: { word: 'Data', tag: 'polygon', geo: (s) => ({ points: pts([[3, s / 2], [s * 0.27, 3], [s * 0.73, 3], [s - 3, s / 2], [s * 0.73, s - 3], [s * 0.27, s - 3]]) }) },
    diamond: { word: 'Outside', tag: 'polygon', geo: (s) => ({ points: pts([[s / 2, 2], [s - 2, s / 2], [s / 2, s - 2], [2, s / 2]]) }) },
    triangle: { word: 'Timing', tag: 'polygon', geo: (s) => ({ points: pts([[s / 2, 3], [s - 2, s - 4], [2, s - 4]]) }) },
  };
  // Colour is state only: green = new (we build it), grey = already exists, amber = still has open checklist questions (wins when open > 0).
  const STATES = {
    new: { word: 'New', stroke: '#6FD3AE', fill: '#12251F', ink: '#9BE5C8' },
    existing: { word: 'Existing', stroke: '#5A6472', fill: '#1F2630', ink: '#E6EAF0' },
    open: { word: 'Open', stroke: '#E3A73B', fill: '#2A2110', ink: '#F3D08A' },
  };
  const SHAPE_SIZE = 48; // at least a 44px tap target
  const stateOf = (c) => ((c.open || 0) > 0 ? 'open' : (c.new ? 'new' : 'existing'));
  function shapeSvg(family, state, size, dashed) {
    const f = FAMILIES[family]; const st = STATES[state];
    const svg = sv('svg', { 'data-role': 'shape', 'data-family': family, 'data-state': state, width: size, height: size, viewBox: `0 0 ${size} ${size}`, 'aria-hidden': 'true' });
    svg.style.cssText = `fill: ${st.fill}; stroke: ${st.stroke}; stroke-width: 2; stroke-linejoin: round${state === 'new' ? '; filter: drop-shadow(0 0 6px rgba(111,211,174,0.55))' : ''}`;
    const g = sv(f.tag, { ...f.geo(size), 'data-part': 'geometry' });
    if (dashed) g.setAttribute('stroke-dasharray', '5 4');
    svg.append(g);
    return svg;
  }
  // The key under the graph (desktop and phone): the 5 shapes with one word each, the 3 colours with one word each.
  function buildLegend() {
    const item = (attrs, ...kids) => el('span', 'display: inline-flex; align-items: center; gap: 6px', attrs, ...kids);
    return el('div', `display: flex; flex-wrap: wrap; gap: 8px 16px; justify-content: center; padding: 10px 12px; font-family: ${MONO}; font-size: 11px; color: #8B95A3`, { 'data-role': 'legend' },
      ...Object.entries(FAMILIES).map(([fam, f]) => item({ 'data-role': 'legend-shape', 'data-family': fam }, shapeSvg(fam, 'existing', 18), f.word)),
      ...Object.entries(STATES).map(([state, st]) => item({ 'data-role': 'legend-colour', 'data-state': state }, el('span', `width: 10px; height: 10px; border-radius: 50%; background: ${st.stroke}; display: inline-block`, null), st.word)));
  }
  // Spec 010 (VAL-1460, Eric 2026-12-17): from 1024px up the page is the calm layout, chat/answer, written spec and shape graph side by side,
  // secondary detail folded into drop-downs, tabs only for Log and Stack (and a link to the Library). Under 1024px the page is as it was.
  const calmMQ = matchMedia('(min-width: 1024px)');
  const calm = () => calmMQ.matches;
  const CALM_CSS = `
#root.calm{display:flex;flex-direction:column;height:100vh;min-height:0!important}
#root.calm [hidden]{display:none!important}
#root.calm *{scrollbar-width:thin;scrollbar-color:#2F3743 transparent}
#root.calm button:focus-visible,#root.calm summary:focus-visible,#root.calm a:focus-visible,#root.calm select:focus-visible,#root.calm input:focus-visible,#root.calm textarea:focus-visible{outline:2px solid #6FD3AE;outline-offset:2px}
#root.calm main{flex:1;min-height:0;display:flex;flex-direction:column}
#root.calm .calm-grid{flex:1;min-height:0;display:grid;grid-template-columns:minmax(460px,1.9fr) minmax(0,1fr) minmax(0,1.05fr);gap:24px;padding:24px 32px;box-sizing:border-box}
#root.calm .calm-grid>section{min-width:0;min-height:0;overflow-y:auto;scrollbar-width:thin}
#root.calm section[aria-label="Questions"]{order:1}
#root.calm details[data-role="chat-dropdown"][open]{flex:1 1 200px;min-height:200px;display:flex;flex-direction:column}
#root.calm details[data-role="chat-dropdown"][open]>[data-role="chat"]{flex:1;min-height:0}
#root.calm details[data-role="chat-dropdown"] [data-role="chat-log"]{flex:1;max-height:none!important;min-height:80px}
#root.calm section[aria-label="Written spec"]{order:2}
#root.calm section[aria-label="Shape graph"]{order:3}
#root.calm .calm-view{flex:1;min-height:0;overflow:auto;padding:24px 32px;box-sizing:border-box}
#root.calm .calm-view>section{max-width:980px;margin:0 auto}
#root.calm details.dd>summary{cursor:pointer;list-style:none;display:flex;align-items:center;gap:10px;min-height:36px;font-size:13px;font-weight:600;color:#9AA3B0}
#root.calm details.dd>summary::-webkit-details-marker{display:none}
#root.calm details.dd>summary::before{content:'';width:6px;height:6px;border:solid #8B95A3;border-width:0 1.5px 1.5px 0;transform:rotate(-45deg);transition:transform .15s;flex:none;margin:0 4px 0 2px}
#root.calm details.dd[open]>summary::before{transform:rotate(45deg)}
#root.calm details.dd>summary:hover{color:#E6EAF0}
#root.calm nav[data-role="dtabs"] a{color:#9AA3B0;text-decoration:none;font-size:14px;padding:0 0 12px;border-bottom:2px solid transparent}
#root.calm nav[data-role="dtabs"] a:hover{color:#E6EAF0}
#root.calm nav[data-role="dtabs"] a[aria-selected="true"]{color:#E6EAF0;font-weight:600;border-bottom-color:#6FD3AE}
`;
  function ensureCalmCss() {
    if (!document.getElementById('calm-css')) { const st = document.createElement('style'); st.id = 'calm-css'; st.textContent = CALM_CSS; document.head.append(st); }
    root.classList.toggle('calm', calm());
  }
  const ui = { tab: 'interview', open: new Set(['chat']), seen: new Set(), menu: false, view: null, selected: null, custom: '', chat: '', pending: null, error: '', live: false, anim: null, sig: {} };

  // ---- data ----
  async function api(path, body) {
    const r = await fetch(withSpec(path), { method: body ? 'POST' : 'GET', credentials: 'same-origin', headers: body ? { 'content-type': 'application/json' } : {}, body: body ? JSON.stringify(body) : undefined });
    const j = await r.json().catch(() => ({}));
    if (!r.ok) throw new Error(j.error || `HTTP ${r.status}`);
    return j;
  }
  async function refresh() { apply(await api('/api/view')); }
  async function act(path, body) {
    try { ui.error = ''; const r = await api(path, body); if (path === '/api/done') ui.doneRefused = r.doneRefused || null; apply(r); } catch (e) { ui.error = e.message; renderLeft(); }
  }

  // ---- header ----
  const TABS = [['interview', 'Interview'], ['log', 'Log'], ['stack', 'Stack']];
  function setTab(t) {
    ui.tab = t;
    for (const x of root.querySelectorAll('[data-view]')) x.hidden = x.dataset.view !== t;
    for (const a of root.querySelectorAll('nav[data-role="dtabs"] a[data-tab]')) a.setAttribute('aria-selected', a.dataset.tab === t ? 'true' : 'false');
  }
  function calmHeader(v) {
    const h = v.header;
    const pct = h.total ? Math.round((100 * h.answered) / h.total) : 0;
    const max = Number(h.maxUsd);
    const cpct = max ? Math.min(100, Math.round((100 * h.usd) / max)) : 0;
    const meter = (role, label, p, color) => el('div', 'display: flex; flex-direction: column; gap: 6px; width: 170px', { 'data-role': role },
      el('span', 'font-size: 12px; color: #9AA3B0', null, label),
      el('div', 'height: 4px; background: #262D37; border-radius: 2px', null, el('div', `width: ${p}%; height: 4px; background: ${color}; border-radius: 2px`)));
    const sel = el('select', 'background: #0B0E12; color: #E6EAF0; border: 1px solid #262D37; border-radius: 6px; font: inherit; font-size: 12px; padding: 2px 4px', { 'aria-label': 'what is at stake', 'data-role': 'stakes-select' },
      ...(h.stakes ? [] : [el('option', '', { value: '' }, 'not answered yet')]),
      ...h.stakesChoices.map((c) => { const o = el('option', '', { value: c.key }, c.label); if (c.key === h.stakes) o.selected = true; return o; }));
    sel.addEventListener('change', () => { if (sel.value) act('/api/stakes', { level: sel.value }); });
    const r = v.reviews || { suggested: [], run: [], menu: [] };
    const menu = el('details', 'position: relative', { 'data-role': 'review-dropdown', open: ui.menu ? true : null },
      el('summary', 'list-style: none; cursor: pointer; height: 36px; padding: 0 14px; border: 1px solid #2F3743; border-radius: 8px; display: flex; align-items: center; gap: 8px; font-size: 13px; font-weight: 500; box-sizing: border-box', { 'data-role': 'review-summary' },
        'Ask for a review', r.suggested.length ? el('span', 'color: #E3A73B; font-size: 12px', null, `${r.suggested.length} suggested`) : null, el('span', 'color: #9AA3B0', null, '▾')),
      el('div', 'position: absolute; right: 0; top: 44px; width: 380px; z-index: 5; background: #151A21; border: 1px solid #2F3743; border-radius: 10px; padding: 14px; box-shadow: 0 12px 32px rgba(0,0,0,0.45)', null, reviewsBlock(v, true)));
    menu.addEventListener('toggle', () => { ui.menu = menu.open; });
    const done = v.approved
      ? el('span', 'font-size: 13px; font-weight: 600; color: #6FD3AE', { 'data-done': true }, 'Approved, plan drafted')
      : (() => { const ready = !v.question; const b = el('button', `height: 36px; padding: 0 16px; border-radius: 8px; font: 600 13px Inter, system-ui, sans-serif; cursor: pointer; border: ${ready ? '0' : '1px solid #2F3743'}; background: ${ready ? '#6FD3AE' : 'transparent'}; color: ${ready ? '#0B0E12' : '#E6EAF0'}`, { type: 'button', 'data-action': 'done' }, 'Done'); b.addEventListener('click', () => act('/api/done', {})); return b; })();
    return el('header', 'display: flex; align-items: center; gap: 20px; padding: 0 32px; min-height: 64px; box-sizing: border-box; border-bottom: 1px solid #262D37; background: #0B0E12; font-family: Inter, system-ui, sans-serif; font-size: 13px; flex: none', { 'data-role': 'status' },
      el('div', 'display: flex; flex-direction: column; gap: 3px; flex: 1; min-width: 0', null,
        el('div', 'display: flex; align-items: center; gap: 12px; min-width: 0', null,
          el('h1', 'margin: 0; font-size: 18px; font-weight: 600; min-width: 0; white-space: nowrap; overflow: hidden; text-overflow: ellipsis', { title: v.spec.title || v.name }, v.spec.title || v.name),
          el('span', `font-size: 12px; font-weight: 500; border-radius: 999px; padding: 2px 10px; border: 1px solid ${h.status === 'approved' ? '#2B5A49' : '#5A4423'}; color: ${h.status === 'approved' ? '#6FD3AE' : '#E3A73B'}`, { 'data-role': 'status-pill' }, h.status),
          el('label', 'color: #9AA3B0; font-size: 12px; display: flex; align-items: center; gap: 6px', { 'data-role': 'stakes' }, 'Stakes', sel)),
        el('div', 'display: flex; gap: 14px; font-size: 12px; color: #8B95A3; min-width: 0; white-space: nowrap', null,
          el('span', `font-family: ${MONO}; overflow: hidden; text-overflow: ellipsis; min-width: 0; flex: 0 1 auto`, { title: `specs/${v.name}` }, `specs/${v.name}`), el('span', 'overflow: hidden; text-overflow: ellipsis; min-width: 0; flex: 0 1 auto', { title: `floor ${h.floor}${h.floorWhy ? `, ${h.floorWhy}` : ''}` }, `${h.tier} tier`), el('span', '', null, `${h.mode} mode`), el('span', '', null, `stack rounds ${h.stackRounds}`))),
      meter('meter-progress', `${h.answered} of ${h.total} answered`, pct, '#6FD3AE'),
      meter('meter-cost', `Model spend $${h.usd.toFixed(2)} of $${max.toFixed(2)}`, cpct, '#9AA3B0'),
      el('span', `font-size: 12px; color: ${ui.live ? '#6FD3AE' : '#E3A73B'}`, { 'data-role': 'live' }, ui.live ? '● live' : '● reconnecting'),
      menu, done);
  }
  function renderHeader(v) {
    if (v.closed) return; // the close-out screen has its own header
    if (calm()) {
      ensureCalmCss();
      const oldH = root.querySelector('header'); const hd = calmHeader(v);
      if (oldH) oldH.replaceWith(hd); else root.prepend(hd);
      if (!root.querySelector('nav[data-role="dtabs"]')) {
        const nav = el('nav', 'display: flex; align-items: flex-end; gap: 28px; padding: 0 32px; height: 44px; box-sizing: border-box; border-bottom: 1px solid #262D37; flex: none', { 'data-role': 'dtabs', 'aria-label': 'Spec sections', role: 'tablist' },
          ...TABS.map(([id, label]) => { const a = el('a', '', { href: `#${id}`, 'data-testid': `dtab-${id}`, 'data-tab': id, role: 'tab', 'aria-selected': ui.tab === id ? 'true' : 'false' }, label); a.addEventListener('click', (e) => { e.preventDefault(); setTab(id); }); return a; }),
          el('a', 'margin-left: auto', { href: '/library', 'data-testid': 'dtab-library' }, 'Library'));
        hd.after(nav);
      }
      return;
    }
    const h = v.header;
    const old = document.querySelector('header');
    const hd = el('header', `display: flex; flex-wrap: wrap; align-items: center; justify-content: space-between; gap: 12px; padding: 12px 20px; border-bottom: 1px solid #262D37; background: #0B0E12; font-family: ${MONO}; font-size: 13px`, { 'data-role': 'status' },
      el('div', 'display: flex; flex-wrap: wrap; align-items: center; gap: 16px', null,
        el('span', 'font-weight: 700; color: #6FD3AE', null, '$ spec'),
        el('span', 'color: #8B95A3', null, `specs/${v.name}`),
        el('span', `color: ${h.status === 'approved' ? '#6FD3AE' : '#E3A73B'}`, null, `● ${h.status}`),
        el('span', 'color: #8B95A3', null, `tier: ${h.tier} (floor: ${h.floor}${h.floorWhy ? `, ${h.floorWhy}` : ''})`),
        el('span', 'color: #8B95A3', null, `mode: ${h.mode}`),
        el('label', 'color: #8B95A3', { 'data-role': 'stakes' }, 'stakes: ',
          (() => {
            const sel = el('select', `background: #0B0E12; color: #E6EAF0; border: 1px solid #262D37; font-family: ${MONO}; font-size: 13px`, { 'aria-label': 'what is at stake', 'data-role': 'stakes-select' },
              ...(h.stakes ? [] : [el('option', '', { value: '' }, 'not answered yet')]),
              ...h.stakesChoices.map((c) => { const o = el('option', '', { value: c.key }, c.label); if (c.key === h.stakes) o.selected = true; return o; }));
            sel.addEventListener('change', () => { if (sel.value) act('/api/stakes', { level: sel.value }); });
            return sel;
          })())),
      el('div', 'display: flex; flex-wrap: wrap; align-items: center; gap: 16px; color: #8B95A3', null,
        el('span', '', null, `${h.answered}/${h.total} answered`),
        el('span', '', null, `stack rounds: ${h.stackRounds}`),
        el('span', '', null, `model: $${h.usd.toFixed(2)} / $${Number(h.maxUsd).toFixed(2)}`),
        el('span', `color: ${ui.live ? '#6FD3AE' : '#E3A73B'}`, { 'data-role': 'live' }, ui.live ? '● live' : '● reconnecting')));
    if (old) old.replaceWith(hd); else root.prepend(hd);
  }

  // ---- left: the question ----
  function optionButton(q, o) {
    const rec = o.key === q.recommended;
    const sel = ui.selected === o.key;
    const border = rec ? '#6FD3AE' : (sel ? '#8B95A3' : '#262D37');
    const b = el('button', `text-align: left; display: flex; gap: 12px; padding: 12px 14px; border-radius: 8px; border: 1px solid ${border}; background: ${rec ? '#12251F' : '#151A21'}; font: inherit; color: inherit; cursor: pointer; min-height: 44px`,
      { type: 'button', 'data-option': o.key, 'data-recommended': rec ? 'true' : 'false', 'data-selected': sel ? 'true' : 'false', 'aria-pressed': sel ? 'true' : 'false' },
      el('span', `font-family: ${MONO}; color: ${rec ? '#6FD3AE' : '#8B95A3'}`, null, o.key),
      rec
        ? el('span', 'display: flex; flex-direction: column; gap: 6px', null,
          el('span', 'font-size: 14px; line-height: 1.45', null, o.text),
          el('span', `${calm() ? '' : `font-family: ${MONO}; `}font-size: ${calm() ? 13 : 12}px; line-height: 1.45; color: #6FD3AE`, null, `recommended: ${q.reason}`))
        : el('span', 'font-size: 14px; line-height: 1.45', null, o.text));
    b.addEventListener('click', () => { ui.selected = o.key; ui.custom = ''; renderLeft(); });
    return b;
  }

  function submit() {
    const v = ui.view; if (!v || !v.question) return;
    const input = ui.custom.trim() || ui.selected || v.question.recommended;
    ui.custom = '';
    act('/api/answer', { qid: v.question.id, input });
  }

  // ---- reviews + the Done button (FR-726..729): suggestions with reasons, a menu, one pass each ----
  function reviewsBlock(v, inMenu) {
    const r = v.reviews || { suggested: [], run: [], menu: [] };
    const btn = (label, onClick, attrs = {}, strong = false) => {
      const b = el('button', `font-family: ${MONO}; font-size: 12px; padding: 8px 12px; border-radius: 8px; border: ${strong ? '0' : '1px solid #262D37'}; background: ${strong ? '#6FD3AE' : 'transparent'}; color: ${strong ? '#0B0E12' : '#E6EAF0'}; font-weight: ${strong ? 700 : 400}; cursor: pointer; min-height: 36px`, { type: 'button', ...attrs }, label);
      b.addEventListener('click', onClick);
      return b;
    };
    const run = (kind) => act('/api/review', { kind });
    const box = el('div', inMenu ? 'display: flex; flex-direction: column; gap: 10px' : 'display: flex; flex-direction: column; gap: 8px; border-bottom: 1px solid #262D37; padding-bottom: 16px', { 'data-role': 'reviews' },
      ...(inMenu ? [] : [el('div', `font-family: ${MONO}; font-size: 12px; color: #8B95A3; letter-spacing: 0.04em`, null, 'REVIEWS')]),
      ...(r.suggested.length ? r.suggested.map((x) => el('div', 'display: flex; gap: 10px; align-items: center', { 'data-suggested': x.kind },
        el('div', 'flex: 1; font-size: 13px; line-height: 1.45', null, el('span', `font-family: ${MONO}; color: #6FD3AE`, null, `suggested · ${x.label}`), ` ${x.reason}`),
        btn('run', () => run(x.kind)))) : [el('div', `font-family: ${MONO}; font-size: 12px; color: #8B95A3`, null, 'no reviews suggested right now')]),
      el('div', 'display: flex; flex-wrap: wrap; gap: 6px', { 'data-role': 'review-menu' }, ...r.menu.map((m) => btn(m.label, () => run(m.kind), { 'data-review': m.kind }))),
      ...(r.run.length ? [el('div', `font-family: ${MONO}; font-size: 12px; color: #8B95A3`, null, `run: ${r.run.map((x) => `${x.label} (${x.questions} q)`).join(', ')}`)] : []),
      ...(inMenu ? [] : [
        ...(!v.approved && ui.doneRefused && ui.doneRefused.length ? [el('div', `font-family: ${MONO}; font-size: 12px; line-height: 1.5; color: #E3A73B`, { role: 'alert', 'data-done-refused': true }, `Not done yet: ${ui.doneRefused.join(' · ')}`)] : []),
        el('div', 'display: flex; justify-content: flex-end', null, v.approved
          ? el('span', `font-family: ${MONO}; font-size: 12px; color: #6FD3AE`, { 'data-done': true }, 'DONE · approved, plan drafted')
          : btn('Done', () => act('/api/done', {}), { 'data-action': 'done' }, true))]));
    return box;
  }

  // ---- the session chat (FR-719, Eric 2026-12-16: at the top, a real chat) ----
  function chatBlock(v, inDrop) {
    const who = (m) => (m.from === 'spec-model' ? 'spec model' : m.from === 'agent' ? 'lead agent' : (m.who || 'you'));
    const mine = (m) => m.from === 'human';
    const bubble = (m, faded) => el('div', `display: flex; flex-direction: column; align-items: ${mine(m) ? 'flex-end' : 'flex-start'}; gap: 3px; opacity: ${faded ? 0.6 : 1}`, null,
      el('span', `font-family: ${MONO}; font-size: 11px; color: ${m.from === 'spec-model' ? '#6FD3AE' : m.from === 'agent' ? '#E3A73B' : '#8B95A3'}`, null, who(m)),
      el('div', `max-width: 88%; padding: 9px 12px; border-radius: 10px; font-size: 14px; line-height: 1.5; white-space: pre-wrap; overflow-wrap: anywhere; background: ${mine(m) ? '#1B2430' : m.from === 'agent' ? '#2A2115' : '#12251F'}; border: 1px solid #262D37`, null, m.text));
    const msgs = (v.chat || []).map((m) => bubble(m, false));
    if (ui.pending) msgs.push(bubble({ from: 'human', who: v.header.human, text: ui.pending }, true), el('div', `font-family: ${MONO}; font-size: 12px; color: #6FD3AE`, { 'data-thinking': true }, 'spec model is thinking…'));
    if (!msgs.length) msgs.push(el('div', `font-family: ${MONO}; font-size: 12px; color: #8B95A3`, null, 'Talk to the spec model: ask why a piece is there, correct it, or add something.'));
    const log = el('div', 'display: flex; flex-direction: column; gap: 10px; max-height: 46vh; min-height: 120px; overflow-y: auto; padding: 4px 2px', { 'data-role': 'chat-log', 'aria-live': 'polite' }, ...msgs);
    const chatIn = el('textarea', `font-family: inherit; font-size: 14px; padding: 10px 12px; border-radius: 8px; border: 1px solid #262D37; background: #0B0E12; color: #E6EAF0; min-height: 44px; max-height: 140px; resize: vertical; box-sizing: border-box; flex: 1; min-width: 0`, { id: 'chat', rows: '2', placeholder: 'message the spec model… (Enter sends, Shift+Enter new line)', autocomplete: 'off', disabled: ui.pending ? true : null });
    chatIn.value = ui.chat;
    chatIn.addEventListener('input', () => { ui.chat = chatIn.value; });
    const sendChat = async () => {
      const t = ui.chat.trim(); if (!t || ui.pending) return;
      ui.chat = ''; ui.pending = t; renderLeft();
      try { ui.error = ''; const view = await api('/api/chat', { text: t }); ui.pending = null; ui.focusChat = true; apply(view); } catch (e) { ui.pending = null; ui.chat = t; ui.error = e.message; renderLeft(); }
    };
    chatIn.addEventListener('keydown', (e) => { if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); sendChat(); } });
    const sendBtn = el('button', `font-family: ${MONO}; font-size: 13px; font-weight: 700; padding: 11px 16px; border-radius: 8px; border: 0; background: #6FD3AE; color: #0B0E12; cursor: pointer; min-height: 44px; align-self: flex-end`, { type: 'button', 'data-action': 'chat', disabled: ui.pending ? true : null }, 'send');
    sendBtn.addEventListener('click', sendChat);
    const box = el('div', inDrop ? 'display: flex; flex-direction: column; gap: 10px; padding: 4px 0 8px' : 'display: flex; flex-direction: column; gap: 10px; border-bottom: 1px solid #262D37; padding-bottom: 16px', { 'data-role': 'chat' },
      ...(inDrop ? [] : [el('div', `font-family: ${MONO}; font-size: 12px; color: #8B95A3; letter-spacing: 0.04em`, null, 'SESSION CHAT')]),
      log,
      el('div', 'display: flex; gap: 8px; align-items: flex-end', null, chatIn, sendBtn));
    return box;
  }

  function logBlock(v) {
    return el('div', `margin-top: 8px; border-top: 1px solid #262D37; padding-top: 14px; display: flex; flex-direction: column; gap: 8px; font-family: ${MONO}; font-size: 12px; line-height: 1.5`, { 'data-role': 'log' },
      el('div', 'color: #8B95A3', null, 'answer log'),
      // FR-734 (Eric 2026-12-16): one quiet line per round; the full answer and reason open on tap.
      ...v.answerLog.map((l, i) => ({ l, n: i + 1 })).slice(-12).map(({ l, n }) => el('details', '', { 'data-round': n },
        el('summary', 'cursor: pointer; list-style-position: inside; white-space: nowrap; overflow: hidden; text-overflow: ellipsis', null,
          `Round ${n} answered · `, el('span', `color: ${l.by === 'agent' ? '#6FD3AE' : '#E6EAF0'}`, null, l.by)),
        el('div', 'padding: 4px 0 2px 14px; color: #E6EAF0; white-space: normal', null, `${l.qid} → ${l.choice}`,
          l.because ? el('div', 'color: #8B95A3', null, `because ${l.because}`) : null))),
      el('div', '', { 'data-role': 'report' }, el('span', 'color: #8B95A3', null, 'report '),
        ...[['architecture.svg', 'graph'], ['stack.md', 'stack'], ['build-prompt.md', 'build prompt']].flatMap(([f, t], i) => [i ? ' · ' : '', el('a', 'color: #6FD3AE', { href: withSpec(`/api/report/${f}`), download: f }, t)])),
      v.approved && v.tickets ? el('button', `font-family: ${MONO}; font-size: 13px; padding: 11px 16px; border-radius: 8px; border: 1px solid #262D37; background: transparent; color: #E6EAF0; cursor: pointer; min-height: 44px; align-self: flex-start`, { 'data-testid': 'close-spec', title: 'Lock its answers; reopen it later as a new version' }, 'Close this spec') : null,
      v.open.length ? el('div', '', null, el('span', 'color: #E3A73B', null, 'open'), ` ${v.open.slice(0, 8).join(', ')}${v.open.length > 8 ? ` +${v.open.length - 8}` : ''}`) : null);
  }

  // Calm: the answer column. The question is the hero; the chat folds into a drop-down; recent answers are three quiet lines.
  function calmAnswer(v) {
    const q = v.question;
    const sec = el('section', 'display: flex; flex-direction: column; gap: 20px; padding-right: 4px', { 'aria-label': 'Questions' });
    const key = 'chat';
    const dd = el('details', 'background: #11161C; border: 1px solid #262D37; border-radius: 12px; padding: 10px 16px 12px', { class: 'dd', 'data-role': 'chat-dropdown', open: ui.open.has(key) ? true : null },
      el('summary', 'font-size: 15px; color: #E6EAF0', null, 'Chat with the spec model', v.chat && v.chat.length ? el('span', 'color: #8B95A3; font-weight: 400', null, `${v.chat.length} message${v.chat.length === 1 ? '' : 's'}`) : null),
      chatBlock(v, true));
    dd.addEventListener('toggle', () => { ui.open[dd.open ? 'add' : 'delete'](key); });
    sec.append(dd);
    const card = el('div', 'background: #151A21; border: 1px solid #262D37; border-radius: 12px; padding: 20px 24px; flex: none; display: flex; flex-direction: column; gap: 16px', { 'data-role': 'question-card' });
    const bar = (label, text, color) => el('div', 'display: flex; align-items: center; gap: 10px; font-size: 13px', null, el('span', `width: 8px; height: 8px; border-radius: 50%; background: ${color}`), el('span', `font-weight: 600; color: ${color}`, null, label), text ? el('span', 'color: #8B95A3', null, text) : null);
    if (q) {
      if (ui.selected == null || ui.qid !== q.id) { ui.selected = q.recommended; ui.qid = q.id; }
      card.append(
        el('div', 'color: #E3A73B', { 'data-needs-you': true }, bar('Needs you', `${q.id} · question ${q.index} of ${q.total}`, '#E3A73B')),
        el('h2', 'margin: 0; font-size: 22px; line-height: 1.3; font-weight: 600', null, q.prompt),
        ...(q.generic ? [el('div', 'font-size: 12px; color: #8B95A3', { 'data-generic': true }, v.hasModel === false ? '(generic options: no model configured)' : '(generic options)')] : []),
        el('div', 'display: flex; flex-direction: column; gap: 10px; flex: 1 1 0; min-height: 130px; overflow-y: auto; padding: 2px', { 'data-role': 'options' }, ...q.options.map((o) => optionButton(q, o))));
      const input = el('input', 'font-family: inherit; font-size: 14px; padding: 11px 12px; border-radius: 8px; border: 1px dashed #2F3743; background: #0B0E12; color: #E6EAF0; min-height: 44px; box-sizing: border-box', { id: 'custom', type: 'text', placeholder: 'Something else…', autocomplete: 'off', 'aria-label': 'custom answer (free text, or A+C)' });
      input.value = ui.custom;
      input.addEventListener('input', () => { ui.custom = input.value; });
      input.addEventListener('keydown', (e) => { if (e.key === 'Enter') submit(); });
      const b = (label, attrs, strong) => el('button', `font: ${strong ? 600 : 500} 14px Inter, system-ui, sans-serif; height: 44px; padding: 0 ${strong ? 22 : 16}px; border-radius: 8px; border: 0; background: ${strong ? '#6FD3AE' : 'transparent'}; color: ${strong ? '#0B0E12' : '#9AA3B0'}; cursor: pointer`, { type: 'button', ...attrs }, label);
      card.append(input, el('div', 'display: flex; align-items: center; gap: 8px', null, b('Answer', { 'data-action': 'answer' }, true), b('Skip', { 'data-action': 'skip' }), b('Undo last', { 'data-action': 'undo' })));
      card.querySelector('[data-action="answer"]').addEventListener('click', submit);
      card.querySelector('[data-action="skip"]').addEventListener('click', () => act('/api/skip', { qid: q.id }));
      card.querySelector('[data-action="undo"]').addEventListener('click', () => act('/api/undo', {}));
    } else {
      card.append(
        el('div', '', { 'data-done': true }, bar('All required questions answered', '', '#6FD3AE')),
        el('h2', 'margin: 0; font-size: 22px; line-height: 1.3; font-weight: 600', null, v.blockers.length ? 'Still blocking approval' : 'Nothing blocks approval'),
        ...v.blockers.map((x) => el('div', 'font-size: 13px; line-height: 1.5; color: #E3A73B', null, `- ${x}`)),
        ...(v.cuts || []).filter((c) => !c.decision).map((c) => {
          const row = el('div', 'font-size: 13px; line-height: 1.5; display: flex; flex-wrap: wrap; gap: 8px; align-items: center', { 'data-cut': c.id }, el('span', 'color: #E6EAF0', null, `Cut? ${c.what} (${c.why})`));
          for (const d of ['accept', 'reject']) { const cb = el('button', 'font: inherit; font-size: 12px', { 'data-cut-action': d }, d); cb.addEventListener('click', () => act('/api/cut', { id: c.id, decision: d })); row.append(cb); }
          return row;
        }),
        el('div', 'font-size: 13px; color: #8B95A3', null, v.blockers.length ? '' : 'Approval is a human act: spec approve --by "<name>"'));
    }
    if (!v.approved && ui.doneRefused && ui.doneRefused.length) card.append(el('div', 'font-size: 13px; line-height: 1.5; color: #E3A73B', { role: 'alert', 'data-done-refused': true }, `Not done yet: ${ui.doneRefused.join(' · ')}`));
    if (ui.error) card.append(el('div', 'font-size: 13px; color: #E3A73B', { role: 'alert', 'data-error': true }, ui.error));
    sec.append(card);
    const recent = v.answerLog.map((l, i) => ({ l, n: i + 1 })).slice(-3).reverse();
    if (recent.length) sec.append(el('div', 'display: flex; flex-direction: column; gap: 8px', { 'data-role': 'recent' },
      el('div', 'display: flex; justify-content: space-between; align-items: baseline', null, el('h3', 'margin: 0; font-size: 13px; font-weight: 600; color: #9AA3B0', null, 'Recent answers'),
        (() => { const a = el('a', 'font-size: 13px', { href: '#log', 'data-role': 'to-log' }, `All ${v.answerLog.length} in Log`); a.addEventListener('click', (e) => { e.preventDefault(); setTab('log'); }); return a; })()),
      ...recent.map(({ l, n }) => el('div', 'display: flex; gap: 12px; font-size: 14px', null, el('span', 'color: #8B95A3; width: 28px; flex: none', null, String(n)), el('span', 'flex: 1; overflow-wrap: anywhere', null, `${l.qid} → ${l.choice}`), el('span', `color: ${l.by === 'agent' ? '#6FD3AE' : '#9AA3B0'}`, null, l.by)))));
    return sec;
  }
  function renderLog(v) {
    const sec = el('section', '', { 'aria-label': 'Log' }, el('div', 'background: #151A21; border: 1px solid #262D37; border-radius: 12px; padding: 20px', null, logBlock(v)));
    const old = root.querySelector('section[aria-label="Log"]');
    if (old) old.replaceWith(sec); else slotOf('log').append(sec);
  }

  function renderLeft() {
    const v = ui.view; if (!v) return;
    const q = v.question;
    if (calm()) {
      const csec = calmAnswer(v);
      const cold = root.querySelector('section[aria-label="Questions"]');
      const fid = document.activeElement && ['custom', 'chat'].includes(document.activeElement.id) ? document.activeElement.id : null;
      if (cold) cold.replaceWith(csec); else slotOf('interview').prepend(csec);
      renderLog(v);
      if (fid) { const i = csec.querySelector('#' + fid); if (i) { i.focus(); i.setSelectionRange(i.value.length, i.value.length); } }
      const lg = csec.querySelector('[data-role="chat-log"]'); if (lg) lg.scrollTop = lg.scrollHeight;
      if (!ui.pending && ui.focusChat) { ui.focusChat = false; const c = csec.querySelector('#chat'); if (c) c.focus(); }
      return;
    }
    const sec = el('section', 'flex: 1 1 380px; max-width: 520px; min-width: 0; background: #0E1116; padding: 20px; display: flex; flex-direction: column; gap: 16px', { 'aria-label': 'Questions' });
    sec.append(chatBlock(v), reviewsBlock(v));
    if (q) {
      if (ui.selected == null || ui.qid !== q.id) { ui.selected = q.recommended; ui.qid = q.id; }
      sec.append(
        el('div', `font-family: ${MONO}; font-size: 12px; color: #E3A73B; letter-spacing: 0.04em`, { 'data-needs-you': true }, `NEEDS YOU · ${q.id} · ${q.index}/${q.total}`),
        el('h1', 'margin: 0; font-size: 19px; line-height: 1.35; font-weight: 600', null, q.prompt),
        ...(q.generic ? [el('div', `font-family: ${MONO}; font-size: 12px; color: #8B95A3`, { 'data-generic': true }, v.hasModel === false ? '(generic options: no model configured)' : '(generic options)')] : []),
        ...q.options.map((o) => optionButton(q, o)));
      const input = el('input', `font-family: ${MONO}; font-size: 13px; padding: 11px 12px; border-radius: 8px; border: 1px solid #262D37; background: #0B0E12; color: #E6EAF0; min-height: 44px; box-sizing: border-box`, { id: 'custom', type: 'text', placeholder: 'answer…', autocomplete: 'off' });
      input.value = ui.custom;
      input.addEventListener('input', () => { ui.custom = input.value; });
      input.addEventListener('keydown', (e) => { if (e.key === 'Enter') submit(); });
      sec.append(
        el('div', 'display: flex; flex-direction: column; gap: 6px', null,
          el('label', `font-family: ${MONO}; font-size: 12px; color: #8B95A3`, { for: 'custom' }, 'D · custom (free text, or A+C)'), input),
        el('div', 'display: flex; gap: 8px; flex-wrap: wrap', null,
          el('button', `font-family: ${MONO}; font-size: 13px; font-weight: 700; padding: 11px 16px; border-radius: 8px; border: 0; background: #6FD3AE; color: #0B0E12; cursor: pointer; min-height: 44px`, { type: 'button', 'data-action': 'answer' }, 'answer ⏎'),
          el('button', `font-family: ${MONO}; font-size: 13px; padding: 11px 16px; border-radius: 8px; border: 1px solid #262D37; background: transparent; color: #E6EAF0; cursor: pointer; min-height: 44px`, { type: 'button', 'data-action': 'skip' }, 'skip'),
          el('button', `font-family: ${MONO}; font-size: 13px; padding: 11px 16px; border-radius: 8px; border: 1px solid #262D37; background: transparent; color: #E6EAF0; cursor: pointer; min-height: 44px`, { type: 'button', 'data-action': 'undo' }, 'undo')));
      sec.querySelector('[data-action="answer"]').addEventListener('click', submit);
      sec.querySelector('[data-action="skip"]').addEventListener('click', () => act('/api/skip', { qid: q.id }));
      sec.querySelector('[data-action="undo"]').addEventListener('click', () => act('/api/undo', {}));
    } else {
      sec.append(
        el('div', `font-family: ${MONO}; font-size: 12px; color: #6FD3AE; letter-spacing: 0.04em`, { 'data-done': true }, 'ALL REQUIRED QUESTIONS ANSWERED'),
        el('h1', 'margin: 0; font-size: 19px; line-height: 1.35; font-weight: 600', null, v.blockers.length ? 'Still blocking approval' : 'Nothing blocks approval'),
        ...v.blockers.map((b) => el('div', `font-family: ${MONO}; font-size: 12px; line-height: 1.5; color: #E3A73B`, null, `- ${b}`)),
        ...(v.cuts || []).filter((c) => !c.decision).map((c) => {
          const row = el('div', `font-family: ${MONO}; font-size: 12px; line-height: 1.5; display: flex; flex-wrap: wrap; gap: 8px; align-items: center`, { 'data-cut': c.id },
            el('span', 'color: #E6EAF0', null, `Cut? ${c.what} (${c.why})`));
          for (const d of ['accept', 'reject']) { const b = el('button', `font-family: ${MONO}; font-size: 12px`, { 'data-cut-action': d }, d); b.addEventListener('click', () => act('/api/cut', { id: c.id, decision: d })); row.append(b); }
          return row;
        }),
        el('div', `font-family: ${MONO}; font-size: 12px; color: #8B95A3`, null, v.blockers.length ? '' : 'Approval is a human act: spec approve --by "<name>"'));
    }
    if (ui.error) sec.append(el('div', `font-family: ${MONO}; font-size: 12px; color: #E3A73B`, { role: 'alert', 'data-error': true }, ui.error));
    if (!calm()) sec.append(logBlock(v));
    const old = root.querySelector('section[aria-label="Questions"]');
    const focusedId = document.activeElement && ['custom', 'chat'].includes(document.activeElement.id) ? document.activeElement.id : null;
    if (old) old.replaceWith(sec); else slotOf('interview').prepend(sec);
    if (focusedId) { const i = sec.querySelector('#' + focusedId); if (i) { i.focus(); i.setSelectionRange(i.value.length, i.value.length); } }
    const lg = sec.querySelector('[data-role="chat-log"]'); if (lg) lg.scrollTop = lg.scrollHeight;
    if (!ui.pending && ui.focusChat) { ui.focusChat = false; const c = sec.querySelector('#chat'); if (c) c.focus(); }
  }

  const slotOf = (name) => (calm() ? mainEl().querySelector(`[data-view="${name}"]`) : mainEl());
  function mainEl() {
    let m = root.querySelector('main');
    if (!m && calm()) {
      m = el('main', '', { 'data-role': 'calm-main' },
        el('div', '', { class: 'calm-grid', 'data-view': 'interview', hidden: ui.tab !== 'interview' }),
        el('div', '', { class: 'calm-view', 'data-view': 'log', hidden: ui.tab !== 'log' }),
        el('div', '', { class: 'calm-view', 'data-view': 'stack', hidden: ui.tab !== 'stack' }));
      root.append(m);
    } else if (!m) {
      m = el('main', 'display: flex; flex-wrap: wrap; gap: 1px; background: #262D37; min-height: calc(100vh - 46px)');
      root.append(m);
    }
    return m;
  }

  // The architecture picture, shared by the desktop column and the phone Graph tab (mobile.js): boxes placed from the layout, edges as svg.
  function buildDiagram(a, { arrowPrefix, onPick }) {
    const L = a.layout;
    const W = Math.max(L.width, 200);
    const inner = el('div', `position: relative; width: ${W}px; height: ${L.height}px; margin: 0 auto; font-family: ${MONO}; font-size: 13px`, { 'data-role': 'diagram' });
    const nodeBy = Object.fromEntries(L.nodes.map((n) => [n.id, n]));
    L.edges.forEach((e, i) => {
      const from = a.components.find((c) => c.id === e.from); const to = a.components.find((c) => c.id === e.to);
      const svg = sv('svg', { role: 'img', 'aria-label': `From ${from?.label} to ${to?.label}`, width: W, height: L.height, viewBox: `0 0 ${W} ${L.height}` });
      svg.style.cssText = 'position: absolute; left: 0; top: 0; overflow: visible; fill: none; stroke: #5A6472; stroke-width: 2; stroke-linecap: round; stroke-linejoin: round; pointer-events: none';
      svg.dataset.edge = `${e.from}>${e.to}`;
      const id = `${arrowPrefix}${i}`;
      const defs = sv('defs'); const mk = sv('marker', { id, orient: 'auto', markerWidth: 5, markerHeight: 5, refX: 2, refY: 2, overflow: 'visible' });
      mk.append(sv('path', { d: 'M0 0 L4 2 L0 4 Z', fill: '#5A6472', stroke: 'none' }));
      defs.append(mk);
      const d = e.points.map((p, k) => `${k ? 'L' : 'M'} ${p.x} ${p.y}`).join(' ');
      svg.append(defs, sv('path', { d, 'marker-end': `url(#${id})` }));
      inner.append(svg);
    });
    for (const c of a.components) {
      const n = nodeBy[c.id];
      const isNew = !!c.new;
      const name = c.short || c.label;
      const count = c.kind ? [el('span', `position: absolute; top: -4px; left: calc(50% + 14px); min-width: 16px; height: 16px; box-sizing: border-box; padding: 0 4px; border-radius: 8px; font-size: 10px; line-height: 14px; text-align: center; background: ${c.open ? '#E3A73B' : '#1B2129'}; color: ${c.open ? '#0B0E12' : '#8B95A3'}; border: 1px solid ${c.open ? '#E3A73B' : '#2F3743'}`, { 'data-role': 'open-count', title: `${c.open || 0} open question${c.open === 1 ? '' : 's'}` }, String(c.open || 0))] : [];
      const pos = `position: absolute; left: ${n.x}px; top: ${n.y}px; width: ${n.w}px; height: ${n.h}px; box-sizing: border-box;`;
      const attrs = { 'data-card': c.id, 'data-new': isNew ? 'true' : 'false', 'data-external': c.external ? 'true' : 'false', title: c.label, ...(c.kind ? { 'data-kind': c.kind, 'data-shape': c.shape || '', 'data-open': String(c.open || 0) } : {}) };
      let card;
      if (c.kind && KIND_SHAPE[c.kind]) {
        // Spec 007 / FR-764 (Eric 2026-12-17): the shape (its family, coloured by state) on top, the 1-2 word label under it.
        const state = stateOf(c); const [family, dashed] = KIND_SHAPE[c.kind];
        const sx = Math.round((n.w - SHAPE_SIZE) / 2);
        const shape = shapeSvg(family, state, SHAPE_SIZE, dashed);
        shape.style.cssText += `; position: absolute; left: ${sx}px; top: 0; overflow: visible; pointer-events: none`;
        card = el('div', `${pos} display: block; color: ${STATES[state].ink}`, { ...attrs, 'data-state': state }, shape,
          el('span', `position: absolute; top: ${SHAPE_SIZE + 4}px; left: 0; right: 0; height: ${n.h - SHAPE_SIZE - 4}px; display: flex; align-items: flex-start; justify-content: center; text-align: center; font-size: 12px; line-height: 1.2; overflow-wrap: anywhere`, { 'data-role': 'short-label' }, name),
          ...count);
      } else {
        card = el('div', `${pos} padding: 6px; display: flex; align-items: center; justify-content: center; text-align: center; background: ${isNew ? '#12251F' : '#151A21'}; border: 1px ${c.external && !isNew ? 'dashed' : 'solid'} ${isNew ? '#6FD3AE' : '#2F3743'}; border-radius: 6px; ${isNew ? 'color: #9BE5C8; box-shadow: 0 0 24px rgba(111,211,174,0.55);' : (c.external ? 'color: #B6BFCB;' : '')}`, attrs,
          el('span', '', { 'data-role': 'short-label' }, isNew ? `${name}  +new` : name), ...count);
      }
      card.style.cursor = 'pointer';
      card.addEventListener('click', () => onPick(c));
      inner.append(card);
    }
    return { inner, W, H: L.height };
  }

  function stackTable(v) {
    const col = 'display: grid; grid-template-columns: 1.1fr 1.4fr 1fr 0.9fr; gap: 12px; padding: 10px 14px';
    const rows = v.stack.rows;
    return el('div', 'border: 1px solid #262D37; border-radius: 10px; overflow-x: auto', null,
      el('div', `min-width: 520px; font-family: ${calm() ? 'inherit' : MONO}; font-size: ${calm() ? 13 : 12}px; line-height: 1.5`, { 'data-role': 'stack-table' },
        el('div', `${col}; color: #8B95A3; border-bottom: 1px solid #262D37`, null, ...['component', 'chosen', 'why', 'challenge'].map((t) => el('span', '', null, t))),
        ...rows.map((r, i) => el('div', `${col}${i < rows.length - 1 ? '; border-bottom: 1px solid #1B2129' : ''}`, { 'data-row': r.component },
          el('span', '', null, r.component), el('span', '', null, r.chosen), el('span', 'color: #8B95A3', null, r.why),
          el('span', `color: ${r.challenge === 'passed' ? '#6FD3AE' : '#E3A73B'}`, null, r.challenge)))));
  }

  function renderStack(v) {
    const sec = el('section', 'display: flex; flex-direction: column; gap: 12px', { 'aria-label': 'Tech stack' },
      el('h2', 'margin: 0; font-size: 16px; font-weight: 600', null, 'Tech stack'), stackTable(v));
    const o = root.querySelector('section[aria-label="Tech stack"]');
    if (o) o.replaceWith(sec); else slotOf('stack').append(sec);
  }

  // Calm: the graph pane is narrower than a wide diagram, so the picture shrinks to the pane (never grows) instead of scrolling sideways.
  function fitDiagram() {
    if (!calm()) return;
    const inner = root.querySelector('[data-role="diagram"]'); if (!inner) return;
    inner.style.zoom = '';
    const box = inner.parentElement; const w = parseFloat(inner.style.width) || inner.offsetWidth;
    const room = box.clientWidth - 16;
    if (w > 0 && room > 0 && w > room) inner.style.zoom = String(Math.max(0.5, room / w));
  }
  addEventListener('resize', () => fitDiagram());

  // ---- middle: architecture + stack table ----
  function renderMiddle() {
    const v = ui.view; if (!v) return null;
    const a = v.arch;
    const added = a.components.filter((c) => c.new);
    const cm = calm();
    const sec = el('section', cm ? 'display: flex; flex-direction: column; gap: 14px; padding-right: 4px' : 'flex: 999 1 600px; min-width: 0; background: #0E1116; padding: 20px; display: flex; flex-direction: column; gap: 16px', { 'aria-label': cm ? 'Shape graph' : 'Architecture and stack' });
    sec.append(el('div', `display: flex; justify-content: space-between; flex-wrap: wrap; gap: 8px; font-family: ${MONO}; font-size: 12px`, null,
      el('span', cm ? 'color: #9AA3B0; font-family: inherit; font-size: 14px; font-weight: 600' : 'color: #8B95A3', null, cm ? 'Architecture so far' : 'architecture · rebuilt on every answer'),
      el('span', 'color: #6FD3AE', { 'data-role': 'added' }, added.length ? added.map((c) => `+ ${c.label}${c.addedBy ? ` added by ${c.addedBy}` : ''}`).join(' · ') : '')));
    // T-769: a graph drawn before shapes existed has boxes with no kind; one press asks the model once for all of them.
    if (a.missingKinds > 0 && !v.closed) sec.append(el('div', 'display: flex; align-items: center; gap: 10px; font-family: ' + MONO + '; font-size: 12px; color: #8B95A3', { 'data-role': 'add-shapes-row' },
      (() => { const b = el('button', `font-family: ${MONO}; font-size: 12px; padding: 8px 12px; border-radius: 8px; border: 1px solid #262D37; background: transparent; color: #E6EAF0; cursor: pointer; min-height: 36px`, { type: 'button', 'data-role': 'add-shapes' }, 'Add shapes'); b.addEventListener('click', () => act('/api/kinds', {})); return b; })(),
      el('span', '', null, `${a.missingKinds} box${a.missingKinds === 1 ? '' : 'es'} with no kind: one model call picks them; the boxes and links stay as they are`)));
    let legendEl = null;
    const box = el('div', 'overflow-x: auto; border: 1px solid #262D37; border-radius: 10px; background: #0B0E12');
    if (!a.components.length) {
      box.append(el('div', `padding: 28px 20px; font-family: ${MONO}; font-size: 13px; color: #8B95A3; text-align: center`, { 'data-role': 'arch-empty' }, a.note || 'no components yet'));
    } else {
      const { inner, W, H } = buildDiagram(a, { arrowPrefix: 'dc-arrow-', onPick: (c) => { ui.picked = ui.picked === c.id ? null : c.id; renderMiddle(); } });
      const L = { height: H };
      const cv = el('canvas', `position: absolute; left: 0; top: 0; width: ${W}px; height: ${L.height}px; display: none; pointer-events: none`, { 'data-converge': true, width: W, height: L.height, 'aria-hidden': 'true' });
      inner.append(cv);
      box.append(inner);
      if (cm) legendEl = buildLegend(); else box.append(buildLegend());
    }
    // FR-738: the tapped box's contract card (what it does, in and out, who calls it, what it keeps, choices).
    const pk = ui.picked && a.components.find((x) => x.id === ui.picked);
    if (pk) {
      const row = (k, v) => (v && (!Array.isArray(v) || v.length) ? el('div', '', null, el('span', 'color: #8B95A3', null, `${k} `), Array.isArray(v) ? v.join('; ') : v) : null);
      const cd = pk.card;
      box.append(el('div', `padding: 12px 14px; border-top: 1px solid #262D37; font-family: ${MONO}; font-size: 12px; line-height: 1.55; color: #E6EAF0; display: flex; flex-direction: column; gap: 4px`, { 'data-role': 'piece-card', 'data-piece': pk.id },
        el('div', 'color: #6FD3AE; font-weight: 700', { 'data-role': 'sheet-title' }, pk.label),
        ...(cd ? [row('does', cd.does), row('in', cd.inputs), row('out', cd.outputs), row('called by', cd.calledBy), row('keeps', cd.keeps), row('choices', cd.choices)] : [el('div', 'color: #8B95A3', null, 'no card yet: spec cards drafts one for every box')]),
        ...(pk.kind ? [el('div', 'display: flex; align-items: center; gap: 8px', { 'data-role': 'kind-row' },
          el('span', 'color: #8B95A3', null, 'kind'),
          (() => { const sel = el('select', 'background: #151A21; color: #E6EAF0; border: 1px solid #2F3743; border-radius: 4px; font: inherit; padding: 2px 4px', { 'data-role': 'kind-select', 'aria-label': `kind of ${pk.label}` },
            ...(v.kinds || []).map((k) => { const o = el('option', '', { value: k.kind }, k.label); if (k.kind === pk.kind) o.selected = true; return o; }));
            sel.addEventListener('change', () => act('/api/kind', { id: pk.id, kind: sel.value })); return sel; })(),
          el('span', 'color: #8B95A3', null, `${pk.open || 0} open question${pk.open === 1 ? '' : 's'}; changing the kind asks the checklist again`))] : []),
        ...(() => {
          const more = [row('tech stack', pk.tech && pk.tech !== '[to choose]' ? pk.tech : null), row('runs on', pk.where), row('why', pk.why), row('alternative', pk.alternative)].filter(Boolean);
          if (!cm) return more;
          if (!more.length) return [];
          const k = `more:${pk.id}`;
          const dd = el('details', 'margin-top: 4px', { class: 'dd', 'data-role': 'piece-more', open: ui.open.has(k) ? true : null }, el('summary', '', null, 'Build details'), el('div', 'display: flex; flex-direction: column; gap: 4px', null, ...more));
          dd.addEventListener('toggle', () => { ui.open[dd.open ? 'add' : 'delete'](k); });
          return [dd];
        })()));
    }
    if (a.note && a.components.length) box.append(el('div', `padding: 10px 14px; border-top: 1px solid #262D37; font-family: ${MONO}; font-size: 12px; color: #E3A73B`, { 'data-role': 'arch-note' }, a.note));
    sec.append(box);
    if (cm && legendEl) sec.insertBefore(legendEl, box.nextSibling);
    if (cm) { const o = root.querySelector('section[aria-label="Shape graph"]'); if (o) o.replaceWith(sec); else slotOf('interview').append(sec); renderStack(v); fitDiagram(); return sec; }

    const table = stackTable(v);
    sec.append(table);
    const old = root.querySelector('section[aria-label="Architecture and stack"]');
    if (old) old.replaceWith(sec); else mainEl().append(sec);
    return sec;
  }

  // ---- right: spec.md ----
  const INLINE = /(\*\*[^*]+\*\*|`[^`]+`|_[^_]+_)/g;
  function inline(text) {
    const out = [];
    String(text).split(INLINE).forEach((p) => {
      if (!p) return;
      if (p.startsWith('**')) out.push(el('strong', '', null, p.slice(2, -2)));
      else if (p.startsWith('`')) out.push(el('code', `font-family: ${MONO}; font-size: 13px`, null, p.slice(1, -1)));
      else if (p.length > 2 && p.startsWith('_') && p.endsWith('_')) out.push(el('em', '', null, p.slice(1, -1)));
      else out.push(p);
    });
    return out;
  }
  const blocksOf = (body) => body.split('\n').map((l) => l.trim()).filter(Boolean);
  const plain = (s) => s.replace(/^[-*]\s+/, '').replace(/\*\*|`/g, '').replace(/^_(.*)_$/, '$1');

  function renderRight(prevTexts) {
    const v = ui.view; if (!v) return null;
    const sp = v.spec;
    const cm = calm();
    const sec = el('section', cm ? 'display: flex; flex-direction: column; gap: 10px; font-size: 14px; line-height: 1.6; padding-right: 4px' : 'flex: 1 1 420px; min-width: 0; background: #0E1116; padding: 20px 24px; display: flex; flex-direction: column; gap: 14px; font-size: 14px; line-height: 1.6', { 'aria-label': 'Written spec' });
    sec.append(el('div', `display: flex; justify-content: space-between; flex-wrap: wrap; gap: 8px; ${cm ? 'font-size: 14px; font-weight: 600; color: #9AA3B0' : `font-family: ${MONO}; font-size: 12px; color: #8B95A3`}`, null,
      el('span', '', null, cm ? 'Written spec' : 'spec.md'), el('span', `${cm ? 'font-size: 12px; font-weight: 400; color: #8B95A3' : ''}`, { 'data-role': 'words' }, `${sp.words} words · ${v.header.tier} needs ${sp.minWords}`)));
    if (!cm) sec.append(el('h2', 'margin: 0; font-size: 20px; font-weight: 600', null, sp.title || v.name));
    const decodes = [];
    const para = (text, isNewText) => {
      const p = el('p', 'margin: 0; color: #B6BFCB', null, ...inline(plain(text) === text ? text : text.replace(/^[-*]\s+/, '• ')));
      if (isNewText) { p.dataset.decode = 'pending'; p.dataset.full = p.textContent; decodes.push(p); }
      return p;
    };
    const fresh = (text) => prevTexts && !prevTexts.has(plain(text));
    if (sp.intro) blocksOf(sp.intro).forEach((t) => sec.append(para(t, fresh(t))));
    if (cm) {
      // Calm: every section is a drop-down. The first three and any section that just changed start open; the rest stay folded.
      sp.sections.forEach((s, i) => {
        const key = `spec:${s.heading}`;
        const texts = s.waiting ? [] : blocksOf(s.body);
        const changed = texts.some(fresh);
        if (!ui.seen.has(key)) { ui.seen.add(key); if (i < 3) ui.open.add(key); }
        if (changed) ui.open.add(key);
        if (s.waiting) { sec.append(el('div', 'display: flex; align-items: center; gap: 10px; min-height: 36px; font-size: 13px; font-weight: 600; color: #E3A73B', { 'data-waiting': true, 'data-role': 'spec-section' }, `${s.heading} · waiting on you`)); return; }
        const dd = el('details', 'border-top: 1px solid #262D37; padding: 2px 0 8px', { class: 'dd', 'data-role': 'spec-section', 'data-heading': s.heading, open: ui.open.has(key) ? true : null },
          el('summary', 'color: #E6EAF0', null, s.heading), el('div', 'display: flex; flex-direction: column; gap: 10px; padding: 4px 0 4px 20px', null, ...texts.map((t) => para(t, fresh(t)))));
        dd.addEventListener('toggle', () => { ui.open[dd.open ? 'add' : 'delete'](key); });
        sec.append(dd);
      });
      const oldc = root.querySelector('section[aria-label="Written spec"]');
      if (oldc) oldc.replaceWith(sec); else slotOf('interview').append(sec);
      return decodes;
    }
    for (const s of sp.sections) {
      const head = el('h3', `margin: 6px 0 0; font-family: ${MONO}; font-size: 13px; color: ${s.waiting ? '#E3A73B' : '#6FD3AE'}`, s.waiting ? { 'data-waiting': true } : null, `## ${s.heading}${s.waiting ? ' · waiting on you' : ''}`);
      sec.append(head);
      if (!s.waiting) blocksOf(s.body).forEach((t) => sec.append(para(t, fresh(t))));
    }
    const old = root.querySelector('section[aria-label="Written spec"]');
    if (old) old.replaceWith(sec); else mainEl().append(sec);
    return decodes;
  }

  // ---- the Converge animation (ported from the approved mock) ----
  function targets(nodes) {
    const pts = [];
    for (const n of nodes) {
      for (let i = 0; i < 46; i++) {
        const s = i / 46; const per = 2 * (n.w + n.h); const d = s * per;
        let x; let y;
        if (d < n.w) { x = n.x + d; y = n.y; } else if (d < n.w + n.h) { x = n.x + n.w; y = n.y + (d - n.w); }
        else if (d < 2 * n.w + n.h) { x = n.x + n.w - (d - n.w - n.h); y = n.y + n.h; } else { x = n.x; y = n.y + n.h - (d - 2 * n.w - n.h); }
        pts.push([x, y]);
      }
    }
    return pts;
  }

  function converge(decodes) {
    cancelAnimationFrame(ui.anim);
    const v = ui.view;
    const cards = [...root.querySelectorAll('[data-card]')];
    const edges = [...root.querySelectorAll('svg[data-edge]')];
    const cv = root.querySelector('canvas[data-converge]');
    const L = v.arch.layout;
    const g = cv ? cv.getContext('2d') : null;
    const W = cv ? cv.width : 0; const H = cv ? cv.height : 0;
    const parts = targets(L.nodes || []).map(([tx, ty]) => ({ tx, ty, sx: Math.random() * W, sy: Math.random() * H, ph: Math.random() * 6.28 }));
    const glyphs = '01<>/{}[]#*+=~';
    if (cv) cv.style.display = 'block';
    const frame = (t, decode) => {
      if (g) {
        g.clearRect(0, 0, W, H);
        const e = 1 - Math.pow(1 - Math.min(1, t / 0.8), 3);
        const noise = (1 - e) * 40;
        g.fillStyle = `rgba(111,211,174,${0.85 - 0.6 * Math.max(0, (t - 0.8) / 0.2)})`;
        for (const p of parts) {
          g.fillRect(p.sx + (p.tx - p.sx) * e + Math.sin(p.ph + t * 9) * noise, p.sy + (p.ty - p.sy) * e + Math.cos(p.ph + t * 7) * noise, 1.6, 1.6);
        }
      }
      const cardsIn = clamp((t - 0.7) / 0.2); const pop = clamp((t - 0.88) / 0.12);
      for (const c of cards) {
        const isNew = c.dataset.new === 'true';
        c.style.opacity = String(isNew ? pop : cardsIn);
        c.style.transform = `scale(${isNew ? 0.85 + 0.15 * pop : 1})`;
        if (isNew) c.style.boxShadow = `0 0 ${Math.round(24 * pop)}px rgba(111,211,174,0.55)`;
      }
      for (const e of edges) e.style.opacity = String(cardsIn);
      for (const p of decodes) {
        const full = p.dataset.full; const n = full.length; const k = Math.floor(n * decode);
        let line = full.slice(0, k);
        for (let i = k; i < n; i++) line += full[i] === ' ' ? ' ' : glyphs[(i * 7 + Math.floor(t * 60)) % glyphs.length];
        p.textContent = line;
        p.style.fontFamily = decode < 1 ? MONO : '';
      }
    };
    frame(0, 0); // first paint is already the start state: no flash of the finished diagram
    const start = performance.now(); const dur = 1500;
    const step = (now) => {
      const t = Math.min(1, (now - start) / dur);
      frame(t, clamp((t - 0.45) / 0.5));
      if (t < 1) { ui.anim = requestAnimationFrame(step); return; }
      if (cv) { cv.style.display = 'none'; }
      for (const c of cards) { c.style.opacity = ''; c.style.transform = ''; if (c.dataset.new === 'true') c.style.boxShadow = '0 0 24px rgba(111,211,174,0.55)'; }
      for (const e of edges) e.style.opacity = '';
      for (const p of decodes) { p.replaceChildren(...inline(p.dataset.full)); p.style.fontFamily = ''; p.dataset.decode = 'done'; }
    };
    ui.anim = requestAnimationFrame(step);
  }

  // ---- apply a view ----
  const sigOf = (v) => ({ arch: JSON.stringify([v.arch.components, v.arch.edges]), spec: JSON.stringify(v.spec.sections.map((s) => s.body).concat(v.spec.intro)) });
  const textsOf = (v) => new Set([v.spec.intro, ...v.spec.sections.map((s) => s.body)].join('\n').split('\n').map((l) => plain(l.trim())).filter(Boolean));

  function apply(v) {
    // Spec 008: a closed spec shows the close-out screen (closed.js) instead of the working page.
    if (window.__closed && window.__closed(v)) { ui.view = v; return; }
    const prev = ui.view;
    const body = (x) => JSON.stringify({ ...x, version: 0 });
    if (prev && body(prev) === body(v)) return; // a push for a change this page already shows
    const sig = sigOf(v);
    const changed = prev && (sig.arch !== ui.sig.arch || sig.spec !== ui.sig.spec);
    const prevTexts = prev ? textsOf(prev) : null;
    ui.view = v; ui.sig = sig;
    root.classList.toggle('calm', calm());
    if (calm() !== ui.wasCalm) { root.replaceChildren(); ui.wasCalm = calm(); ui.seen = new Set(); }
    renderHeader(v);
    renderLeft();
    renderMiddle();
    const decodes = renderRight(changed && !reduced ? prevTexts : null);
    document.title = `spec: ${v.name}`;
    if (calm()) setTab(ui.tab);
    if (changed && !reduced) converge(decodes);
    if (window.__specDash.hook) window.__specDash.hook();
  }

  // ---- live: server-sent events, with the page re-fetching on each push ----
  function connect() {
    const es = new EventSource(withSpec('/api/events'));
    es.addEventListener('hello', () => { ui.live = true; if (ui.view) renderHeader(ui.view); if (window.__specDash.hook) window.__specDash.hook(); });
    es.addEventListener('update', () => { refresh().catch(() => {}); });
    es.onerror = () => { ui.live = false; if (ui.view) renderHeader(ui.view); if (window.__specDash.hook) window.__specDash.hook(); };
  }

  calmMQ.addEventListener('change', () => { if (ui.view) { const v = ui.view; ui.view = null; apply(v); } });
  window.__specDash = { ui, api, apply, hook: null, withSpec, specId, buildDiagram, buildLegend };
  refresh().then(connect).catch((e) => { root.append(el('div', `padding: 20px; font-family: ${MONO}; color: #E3A73B`, null, `cannot load: ${e.message}`)); });
})();
