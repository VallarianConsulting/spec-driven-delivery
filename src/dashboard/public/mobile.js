// The phone layout (spec 007 follow-up; the 2026-12-16 design Eric approved). Under 760px this builds a
// four-tab page from the very same /api/view the desktop page renders: Ask, Graph, Spec, Wrap-up.
// Nothing here is typed in: every box, question, section, review and ticket comes from the view, and every
// action posts to the same endpoints as the desktop. Above the breakpoint nothing is built at all.
(() => {
  'use strict';
  const sd = window.__specDash;
  if (!sd) return;
  const MQ = matchMedia('(max-width: 760px)');
  const CSS = `
#mroot{--bg:#0E1116;--hd:#0B0E12;--panel:#151A21;--bd:#262D37;--cbd:#2F3743;--tx:#E6EAF0;--mut:#8B95A3;--body:#B6BFCB;--acc:#6FD3AE;--accl:#9BE5C8;--new:#12251F;--amb:#E3A73B}
#mroot, #mroot *{box-sizing:border-box;-webkit-tap-highlight-color:transparent}
#mroot .mono{font-family:'JetBrains Mono',ui-monospace,'DejaVu Sans Mono',Menlo,monospace}
#mroot .app{width:100%;max-width:430px;min-height:100vh;margin:0 auto;position:relative}
#mroot header{position:sticky;top:0;z-index:20;background:var(--hd);border-bottom:1px solid var(--bd);padding:calc(env(safe-area-inset-top) + 18px) 16px 10px;font-family:'JetBrains Mono',ui-monospace,'DejaVu Sans Mono',monospace;font-size:12px}
#mroot header .r1{display:flex;justify-content:space-between;align-items:center;gap:8px;min-height:24px}
#mroot header .brand{color:var(--acc);font-weight:700}
#mroot header .nm{color:var(--body)}
#mroot header .live{color:var(--acc)}
#mroot header .r2{display:flex;gap:12px;color:var(--body);margin-top:4px;font-size:12px;flex-wrap:wrap}
#mroot .amber{color:var(--amb)}
#mroot main{padding:14px 16px 92px}
#mroot main.hasbar{padding-bottom:176px}
#mroot nav.tabs{position:fixed;bottom:0;left:50%;transform:translateX(-50%);width:100%;max-width:430px;z-index:30;height:60px;display:grid;grid-template-columns:repeat(4,1fr);background:var(--hd);border-top:1px solid var(--bd);padding-bottom:env(safe-area-inset-bottom)}
#mroot nav.tabs a{display:flex;flex-direction:column;align-items:center;justify-content:center;gap:3px;min-height:58px;color:var(--body);text-decoration:none;font-family:'JetBrains Mono',ui-monospace,monospace;font-size:12px;letter-spacing:.02em;position:relative}
#mroot nav.tabs a svg{width:22px;height:22px;stroke:currentColor;fill:none;stroke-width:1.7;stroke-linecap:round;stroke-linejoin:round}
#mroot nav.tabs a.on{color:var(--acc)}
#mroot nav.tabs a.on::before{content:'';position:absolute;top:0;left:22%;right:22%;height:2px;background:var(--acc);border-radius:0 0 2px 2px}
#mroot nav.tabs .badge{position:absolute;top:7px;left:calc(50% + 6px);background:var(--amb);color:#0E1116;border-radius:9px;font-size:12px;font-weight:700;padding:0 5px;min-width:16px;text-align:center;line-height:16px}
#mroot .lbl{font-family:'JetBrains Mono',ui-monospace,monospace;font-size:12px;letter-spacing:.08em;text-transform:uppercase;color:var(--body)}
#mroot .seg{display:grid;grid-template-columns:1fr 1fr;background:var(--panel);border:1px solid var(--bd);border-radius:10px;padding:3px;margin-bottom:12px}
#mroot .seg a{display:flex;align-items:center;justify-content:center;min-height:44px;border-radius:8px;color:var(--body);text-decoration:none;font-family:'JetBrains Mono',ui-monospace,monospace;font-size:12px}
#mroot .seg a.on{background:var(--new);color:var(--accl);border:1px solid #1d3a30}
#mroot .card{background:var(--panel);border:1px solid var(--bd);border-radius:12px}
#mroot .chip{display:inline-block;margin:0;font-family:'JetBrains Mono',ui-monospace,monospace;font-size:12px;letter-spacing:.06em;text-transform:uppercase;padding:2px 7px;border-radius:999px;border:1px solid var(--cbd);color:var(--body)}
#mroot .chip.new{background:var(--new);color:var(--accl);border-color:#1d3a30}
#mroot .chip.ext{border-style:dashed}
#mroot .chip.amb{color:var(--amb);border-color:#4a3a14}
#mroot .btn{display:flex;align-items:center;justify-content:center;gap:8px;width:100%;min-height:52px;border-radius:12px;border:1px solid var(--acc);background:var(--acc);color:#0B1A14;font-weight:700;font-size:16px;font-family:inherit;text-decoration:none;cursor:pointer}
#mroot .btn.ghost{background:transparent;color:var(--accl);border-color:var(--cbd)}
#mroot .btn.dis{background:var(--panel);color:var(--body);border-color:var(--bd)}
#mroot .stick{position:fixed;bottom:60px;left:50%;transform:translateX(-50%);width:100%;max-width:430px;z-index:25;background:linear-gradient(to top,var(--bg) 70%,transparent);padding:10px 16px 12px;border-top:1px solid var(--bd);background:var(--hd)}
#mroot details>summary{list-style:none;cursor:pointer}
#mroot details>summary::-webkit-details-marker{display:none}
#mroot .chev{width:18px;height:18px;stroke:var(--mut);fill:none;stroke-width:2;stroke-linecap:round;stroke-linejoin:round;transition:transform .15s;flex:none}
#mroot details[open]>summary .chev{transform:rotate(90deg)}
#mroot .chatbox{background:var(--hd);border:1px solid var(--bd);border-radius:12px;display:flex;flex-direction:column}
#mroot .chatlog{padding:10px;display:flex;flex-direction:column;gap:8px}
#mroot .chatin{display:flex;gap:8px;border-top:1px solid var(--bd);padding:7px}
#mroot .chatin input{flex:1;min-height:44px;background:var(--bg);border:1px solid var(--bd);border-radius:10px;color:var(--tx);padding:0 12px;font-size:15px;font-family:inherit}
#mroot .chatin button{width:48px;min-height:44px;border-radius:10px;border:1px solid var(--cbd);background:var(--panel);color:var(--accl);font-size:18px}
#mroot .opt{display:flex;gap:11px;width:100%;text-align:left;border-radius:12px;padding:11px 12px;margin-bottom:8px;color:var(--body);font-family:inherit;font-size:14px;min-height:58px;align-items:flex-start;cursor:pointer}
#mroot .opt .k{font-weight:700;font-size:14px;margin-top:1px}
#mroot .opt .tt{display:block;line-height:1.42}
#mroot .opt.sel{color:var(--tx)}
#mroot .opt .t{display:block;flex:1}
#mroot .opt .t .chip{margin-top:6px}
#mroot .dbox{width:100%;min-height:48px;background:var(--bg);border:1.5px dashed var(--cbd);border-radius:12px;color:var(--tx);padding:11px 12px;font-size:15px;font-family:inherit;resize:none}
#mroot .more{font-family:'JetBrains Mono',monospace;font-size:12px;color:var(--body);margin:-3px 0 8px 36px}
#mroot .lane{background:transparent}
#mroot .lh{font-size:12px;letter-spacing:.1em;color:var(--body);margin:0 0 7px;display:flex;align-items:center;gap:8px}
#mroot .lh .ln{width:20px;height:20px;border-radius:50%;border:1px solid var(--cbd);display:inline-flex;align-items:center;justify-content:center;color:var(--accl);font-size:12px}
#mroot .flow{text-align:center;color:var(--cbd);font-size:16px;line-height:1;margin:8px 0}
#mroot .node{display:flex;flex-direction:column;gap:5px;width:100%;text-align:left;background:var(--panel);border:1px solid var(--cbd);border-radius:12px;padding:11px 13px;margin-bottom:8px;color:var(--body);font-family:inherit;min-height:76px;cursor:pointer}
#mroot .node.nw{background:var(--new);border-color:#2a5a47}
#mroot .node .nt{display:flex;align-items:center;gap:8px;flex-wrap:wrap}
#mroot .node .nl{color:var(--tx);font-weight:600;font-size:15px;margin-right:2px}
#mroot .node .nd{font-size:13px;color:var(--body);line-height:1.4;display:-webkit-box;-webkit-line-clamp:2;-webkit-box-orient:vertical;overflow:hidden}
#mroot .node .nk{display:flex;gap:12px;font-size:12px;color:var(--body)}
#mroot .scrim{position:fixed;inset:0;z-index:40;background:rgba(3,5,8,.9);opacity:0;pointer-events:none;transition:opacity .18s}
#mroot .sheet{position:fixed;z-index:50;left:0;right:0;margin:0 auto;max-width:430px;bottom:0;max-height:80%;background:var(--panel);border:1px solid var(--cbd);border-bottom:0;border-radius:18px 18px 0 0;transform:translateY(102%);transition:transform .22s;display:flex;flex-direction:column;overflow:hidden}
#mroot .open .scrim{opacity:1;pointer-events:auto}
#mroot .open .sheet{transform:none}
#mroot .sheet .grab{width:44px;height:5px;border-radius:3px;background:var(--cbd);margin:9px auto 4px;flex:none}
#mroot .sheet .sh{display:flex;align-items:flex-start;gap:10px;padding:2px 12px 8px 16px;border-bottom:1px solid var(--bd);flex:none}
#mroot .sheet .x{width:44px;height:44px;border-radius:10px;border:1px solid var(--cbd);background:var(--bg);color:var(--tx);font-size:20px;flex:none}
#mroot .sheet .sb{overflow-y:auto;padding:0 16px 32px}
#mroot .sheet .row{padding:11px 0;border-bottom:1px solid var(--bd)}
#mroot .sheet .row:last-child{border:0}
#mroot .sheet .row .lbl{margin-bottom:5px}
#mroot .sheet .row div.v{font-size:14px;color:var(--body)}
#mroot .sheet ul{margin:0;padding-left:18px}
#mroot .sheet li{margin-bottom:5px;font-size:14px;color:var(--body)}
#mroot .scrim{position:fixed;inset:0;z-index:40;background:rgba(3,5,8,.9);opacity:0;pointer-events:none;transition:opacity .18s}
#mroot .open .scrim{opacity:1;pointer-events:auto}
#mroot .menu{position:fixed;z-index:50;left:0;right:0;margin:0 auto;max-width:430px;bottom:0;background:var(--panel);border:1px solid var(--cbd);border-bottom:0;border-radius:18px 18px 0 0;padding:6px 16px 20px;transform:translateY(102%);transition:transform .22s}
#mroot .open .menu{transform:none}
#mroot .menu .grab{width:44px;height:5px;border-radius:3px;background:var(--cbd);margin:9px auto 10px}
#mroot .menu a{display:flex;align-items:center;justify-content:space-between;min-height:54px;border-bottom:1px solid var(--bd);color:var(--tx);text-decoration:none;font-size:15px}
#mroot .menu a span:last-child{font-family:'JetBrains Mono',monospace;font-size:12px;color:var(--body)}
#mroot{font-family:Inter,system-ui,-apple-system,'Segoe UI',Roboto,'Helvetica Neue',Arial,sans-serif;font-size:15px;line-height:1.45;color:var(--tx);background:var(--bg);min-height:100vh}
#mroot button{font-family:inherit}
#mroot select{min-height:44px;background:var(--bg);color:var(--tx);border:1px solid var(--cbd);border-radius:10px;font:inherit;font-size:14px;padding:0 10px;max-width:100%}
#mroot header select{min-height:44px;margin:-9px 0;background:transparent;border:0;color:var(--tx);font-family:inherit;font-size:12px;padding:0 4px}
#mroot .alert{margin-top:12px;font-family:'JetBrains Mono',ui-monospace,monospace;font-size:12px;line-height:1.5;color:var(--amb)}
#mroot .gr2{display:grid;grid-template-columns:1fr 1fr;gap:8px;margin-top:8px}
#mroot .gr2 .btn{min-height:44px;font-size:14px}
#mroot .node .nk .oc{color:var(--amb)}
#mroot .sheet .pick{display:flex;flex-direction:column;gap:6px}
#mroot .dframe{position:relative;overflow:hidden;touch-action:none;-webkit-user-select:none;user-select:none;border:1px solid var(--bd);border-radius:12px;background:#0B0E12;cursor:grab}
#mroot .dframe [data-role="diagram"]{position:absolute;left:0;top:0;margin:0;transform-origin:0 0;will-change:transform}
#mroot .dframe [data-role="hit"]{position:absolute;left:50%;top:50%;transform:translate(-50%,-50%);background:transparent}
#mroot .dtools{display:flex;gap:8px;margin-top:8px}
#mroot .dtools button{flex:1;min-height:44px;border-radius:10px;border:1px solid var(--cbd);background:var(--panel);color:var(--accl);font-family:'JetBrains Mono',ui-monospace,monospace;font-size:14px;cursor:pointer}
#mroot .dtools button.fit{flex:2}
`;
  const GV_KEY = 'specdash.graphView';
  const loadGv = () => { try { return localStorage.getItem(GV_KEY) === 'list' ? 'list' : 'diagram'; } catch { return 'diagram'; } };
  const saveGv = (m) => { try { localStorage.setItem(GV_KEY, m); } catch { /* storage blocked: the choice just is not remembered */ } };
  const state = { tab: 'ask', ask: 'now', picked: null, menu: false, selected: null, qid: null, custom: '', chat: '', pending: null, error: '', doneRefused: null, openSpec: new Set(['0']), openRound: new Set(), allSpec: null, busy: false, focusChat: false, gv: loadGv(), dz: null, post: null };
  let host = null;

  const h = (tag, cls, attrs, ...kids) => {
    const e = document.createElement(tag);
    if (cls) e.className = cls;
    for (const [k, v] of Object.entries(attrs || {})) { if (v === false || v == null) continue; if (k === 'style') e.style.cssText = v; else e.setAttribute(k, v === true ? '' : v); }
    for (const k of kids.flat()) if (k != null && k !== false) e.append(k.nodeType ? k : document.createTextNode(k));
    return e;
  };
  const svg = (inner, cls) => { const s = document.createElementNS('http://www.w3.org/2000/svg', 'svg'); s.setAttribute('viewBox', '0 0 24 24'); if (cls) s.setAttribute('class', cls); s.innerHTML = inner; return s; };
  const chev = () => svg('<path d="M9 6l6 6-6 6"/>', 'chev');
  const view = () => sd.ui.view;
  const on = (e, ev, fn) => { e.addEventListener(ev, fn); return e; };
  const plural = (n, w) => `${n} ${w}${n === 1 ? '' : 's'}`;
  const hhmm = (at) => { const d = new Date(at); return Number.isNaN(d.getTime()) ? '' : `${d.toISOString().slice(11, 16)} UTC`; };

  // ---- actions: the same endpoints and refresh path as the desktop ----
  async function act(path, body) {
    try { state.error = ''; const r = await sd.api(path, body); if (path === '/api/done') state.doneRefused = r.doneRefused || null; sd.apply(r); } catch (e) { state.error = e.message; }
    render();
  }
  function submit() {
    const v = view(); if (!v || !v.question) return;
    const input = state.custom.trim() || state.selected || v.question.recommended;
    state.custom = '';
    act('/api/answer', { qid: v.question.id, input });
  }
  async function sendChat() {
    const t = state.chat.trim(); if (!t || state.pending) return;
    state.chat = ''; state.pending = t; render();
    try { state.error = ''; const r = await sd.api('/api/chat', { text: t }); state.pending = null; state.focusChat = true; sd.apply(r); } catch (e) { state.pending = null; state.chat = t; state.error = e.message; }
    render();
  }

  // ---- small pieces ----
  const INLINE = /(\*\*[^*]+\*\*|`[^`]+`|_[^_]+_)/g;
  function inline(text) {
    return String(text).split(INLINE).filter(Boolean).map((p) => {
      if (p.startsWith('**')) return h('strong', null, null, p.slice(2, -2));
      if (p.startsWith('`')) return h('code', 'mono', { style: 'font-size:13px' }, p.slice(1, -1));
      if (p.length > 2 && p.startsWith('_') && p.endsWith('_')) return h('em', null, null, p.slice(1, -1));
      return p;
    });
  }
  const lines = (body) => String(body).split('\n').map((l) => l.trim()).filter(Boolean);

  function header(v) {
    const hd = v.header;
    const sel = h('select', null, { 'data-role': 'stakes-select', 'aria-label': 'what is at stake' },
      ...(hd.stakes ? [] : [h('option', null, { value: '' }, 'not answered yet')]),
      ...hd.stakesChoices.map((c) => h('option', null, { value: c.key, selected: c.key === hd.stakes }, c.label)));
    on(sel, 'change', () => { if (sel.value) act('/api/stakes', { level: sel.value }); });
    return h('header', null, { 'data-testid': 'status-bar' },
      h('div', 'r1', null, h('span', null, null, h('span', 'brand', null, '$ spec'), ' ', h('span', 'nm', null, `specs/${v.name}`)),
        h('span', 'live', { 'data-role': 'live', style: sd.ui.live ? '' : 'color:var(--amb)' }, sd.ui.live ? '● live' : '● reconnecting')),
      h('div', 'r2', null,
        h('span', hd.status === 'approved' ? '' : 'amber', { style: hd.status === 'approved' ? 'color:var(--acc)' : '' }, `● ${hd.status}`),
        h('span', null, null, `${hd.answered}/${hd.total} answered`),
        h('span', null, null, `model: $${hd.usd.toFixed(2)}`),
        h('label', null, { 'data-role': 'stakes', style: 'display:flex;align-items:center' }, 'stakes: ', sel)));
  }

  function tabs(v) {
    const badge = ((v.reviews?.suggested || []).length) + ((v.cuts || []).filter((c) => !c.decision).length);
    const t = (id, label, icon, extra) => on(h('a', state.tab === id ? 'on' : '', { href: `#${id}`, 'data-testid': `tab-${id}`, role: 'tab', 'aria-selected': state.tab === id ? 'true' : 'false', 'aria-label': `${label} tab` }, svg(icon), h('span', null, null, label), extra), 'click', (e) => { e.preventDefault(); state.tab = id; state.menu = false; state.picked = null; render({ top: true }); });
    return h('nav', 'tabs', { 'data-testid': 'tab-bar', 'aria-label': 'Sections', role: 'tablist' },
      t('ask', 'Ask', '<path d="M4 5h16v11H9l-5 4z"/>'),
      t('graph', 'Graph', '<rect x="3" y="3" width="7" height="6" rx="1.5"/><rect x="14" y="3" width="7" height="6" rx="1.5"/><rect x="8.5" y="15" width="7" height="6" rx="1.5"/><path d="M6.5 9v3h11V9M12 12v3"/>'),
      t('spec', 'Spec', '<path d="M6 3h9l4 4v14H6z"/><path d="M14 3v5h5M9 13h7M9 17h7"/>'),
      t('wrap', 'Wrap-up', '<path d="M4 12l5 5L20 6"/>', badge && !v.approved ? h('span', 'badge mono', { 'data-role': 'wrap-badge' }, String(badge)) : null));
  }

  // ---- Ask: Now / Rounds ----
  function seg(v) {
    const q = v.question;
    const s = (id, label) => on(h('a', state.ask === id ? 'on' : '', { href: `#${id}`, 'data-testid': `seg-${id}` }, label), 'click', (e) => { e.preventDefault(); state.ask = id; render({ top: true }); });
    return h('div', 'seg', null,
      s('now', q ? `Now · round ${q.index}` : 'Now · all answered'),
      s('rounds', `Rounds · ${v.answerLog.length} answered`));
  }

  function bubble(m) {
    const mine = m.from !== 'spec-model';
    const name = m.from === 'spec-model' ? 'spec model' : m.from === 'agent' ? 'agent' : (m.who || 'you');
    return h('div', null, { style: `align-self:${mine ? 'flex-end' : 'flex-start'};max-width:88%;background:var(--${mine ? 'new' : 'panel'});border:1px solid ${mine ? '#1d3a30' : 'var(--bd)'};border-radius:12px;padding:8px 11px` },
      h('div', 'mono', { style: 'font-size:12px;color:var(--body);margin-bottom:2px' }, [name, m.at ? hhmm(m.at) : ''].filter(Boolean).join(' · ')),
      h('div', null, { style: 'font-size:14px;color:var(--tx);white-space:pre-wrap;overflow-wrap:anywhere' }, m.text));
  }

  function chatBox(v) {
    const msgs = (v.chat || []).map(bubble);
    if (state.pending) msgs.push(bubble({ from: 'human', who: v.header.human, text: state.pending }), h('div', 'mono', { 'data-thinking': true, style: 'font-size:12px;color:var(--acc)' }, 'spec model is thinking…'));
    if (!msgs.length) msgs.push(h('div', 'mono', { style: 'font-size:12px;color:var(--body)' }, 'Talk to the spec model: ask why a piece is there, correct it, or add something.'));
    const input = h('input', null, { type: 'text', placeholder: 'Tell the spec model something…', 'aria-label': 'Chat message', 'data-testid': 'chat-input', autocomplete: 'off', enterkeyhint: 'send' });
    input.value = state.chat;
    on(input, 'input', () => { state.chat = input.value; });
    on(input, 'keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); sendChat(); } });
    const send = on(h('button', null, { type: 'button', 'aria-label': 'Send chat message', 'data-testid': 'chat-send', disabled: state.pending ? true : null }, '↑'), 'click', sendChat);
    return [h('div', 'lbl', { style: 'margin-bottom:6px' }, 'Session chat'),
      h('div', 'chatbox', { 'data-role': 'chat' }, h('div', 'chatlog', { 'data-testid': 'chat-log', 'aria-live': 'polite' }, ...msgs), h('div', 'chatin', null, input, send))];
  }

  function questionCard(v) {
    const q = v.question;
    if (state.qid !== q.id) { state.selected = q.recommended; state.qid = q.id; state.custom = ''; }
    const opts = q.options.map((o) => {
      const rec = o.key === q.recommended; const sel = state.selected === o.key;
      return on(h('button', `opt${sel ? ' sel' : ''}`, { type: 'button', 'data-k': o.key, 'data-option': o.key, 'data-recommended': rec ? 'true' : 'false', 'data-testid': `option-${o.key}`, 'aria-pressed': sel ? 'true' : 'false', 'aria-label': `Option ${o.key}${rec ? ' recommended' : ''}`, style: `background:var(--${sel ? 'new' : 'panel'});border:1.5px solid ${sel ? 'var(--acc)' : 'var(--bd)'}` },
        h('span', 'k mono', { style: `color:var(--${sel ? 'acc' : 'body'})` }, o.key),
        h('span', 't', null, h('span', 'tt', null, o.text), rec ? h('span', 'chip new', null, 'recommended') : null)), 'click', () => { state.selected = o.key; state.custom = ''; render(); });
    });
    const dbox = h('textarea', 'dbox', { rows: '2', placeholder: 'Type an answer, or combine options…', 'aria-label': 'Custom answer D', 'data-testid': 'option-D' });
    dbox.value = state.custom;
    on(dbox, 'input', () => { state.custom = dbox.value; const b = host.querySelector('[data-testid="answer-send"]'); if (b) b.textContent = sendLabel(v); });
    const optKey = state.selected || q.recommended;
    return h('div', null, null,
      h('div', 'lbl', { style: 'margin:12px 0 7px;display:flex;justify-content:space-between', 'data-needs-you': true }, h('span', null, null, `Question · round ${q.index}`), h('span', 'amber', null, `${v.open.length} open`)),
      h('div', 'card', { style: 'padding:14px;border-color:var(--cbd)', 'data-role': 'question' },
        h('div', null, { style: 'font-size:15px;font-weight:600;line-height:1.38;color:var(--tx);margin-bottom:10px', 'data-testid': 'question-text' }, q.prompt),
        ...(q.generic ? [h('div', 'mono', { style: 'font-size:12px;color:var(--body);margin-bottom:8px', 'data-generic': true }, v.hasModel === false ? '(generic options: no model configured)' : '(generic options)')] : []),
        ...opts,
        h('div', 'lbl', { style: 'margin:4px 0 6px' }, 'D · your own words (or A+C)'), dbox,
        h('div', 'gr2', null,
          on(h('button', 'btn ghost', { type: 'button', 'data-action': 'skip', 'data-testid': 'skip' }, 'Skip'), 'click', () => act('/api/skip', { qid: q.id })),
          on(h('button', 'btn ghost', { type: 'button', 'data-action': 'undo', 'data-testid': 'undo' }, 'Undo last'), 'click', () => act('/api/undo', {}))),
        q.reason ? h('div', null, { style: 'margin-top:10px;font-size:13px;color:var(--body)' }, h('span', null, { style: 'color:var(--acc)' }, `Why ${q.recommended}:`), ` ${q.reason}`) : null));
  }
  const sendLabel = (v) => (state.custom.trim() ? 'Send my answer' : `Send ${state.selected || v.question.recommended}${(state.selected || v.question.recommended) === v.question.recommended ? ' (recommended)' : ''}`);

  function askNow(v) {
    const out = [seg(v), ...chatBox(v)];
    if (v.question) out.push(questionCard(v));
    else out.push(h('div', 'card', { style: 'padding:14px;margin-top:12px;border-color:#2a5a47;background:var(--new)', 'data-done': true },
      h('div', 'mono', { style: 'color:var(--accl);font-size:12px;margin-bottom:4px' }, 'ALL REQUIRED QUESTIONS ANSWERED'),
      h('div', null, { style: 'font-size:14px;color:var(--body);margin-bottom:12px' }, v.blockers.length ? 'Something still blocks approval; see Wrap-up.' : 'Nothing blocks approval.'),
      on(h('button', 'btn ghost', { type: 'button', 'data-testid': 'go-wrap' }, 'Go to Wrap-up'), 'click', () => { state.tab = 'wrap'; render({ top: true }); })));
    if (state.error) out.push(h('div', 'alert', { role: 'alert', 'data-error': true }, state.error));
    return out;
  }

  function askRounds(v) {
    const log = v.answerLog.map((l, i) => ({ l, n: i + 1 })).reverse();
    const out = [seg(v), h('div', 'lbl', { style: 'margin-bottom:8px;display:flex;justify-content:space-between' }, h('span', null, null, 'Spec rounds'), h('span', null, null, 'newest first'))];
    if (!log.length) out.push(h('div', 'mono', { style: 'font-size:12px;color:var(--body)' }, 'No rounds answered yet.'));
    for (const { l, n } of log) {
      const picked = `${l.qid} → ${l.choice}`;
      const d = h('details', 'card rd', { 'data-testid': `round-${n}`, style: 'margin-bottom:8px', open: state.openRound.has(n) ? true : null },
        h('summary', null, { style: 'display:flex;align-items:center;gap:10px;padding:0 14px;min-height:56px' },
          h('span', 'mono', { style: 'font-size:12px;color:var(--acc)' }, '✓'),
          h('span', null, { style: 'flex:1;min-width:0' }, h('span', 'mono', { style: 'font-size:12px;color:var(--tx)' }, `Round ${n} answered · ${l.by}`),
            h('span', null, { style: 'display:-webkit-box;font-size:12px;color:var(--body);-webkit-line-clamp:2;-webkit-box-orient:vertical;overflow:hidden' }, picked)), chev()),
        h('div', null, { style: 'padding:2px 14px 14px;border-top:1px solid var(--bd)' },
          h('div', 'lbl', { style: 'margin:10px 0 4px' }, 'Picked'), h('div', null, { style: 'font-size:14px;color:var(--body);overflow-wrap:anywhere' }, picked),
          l.because ? [h('div', 'lbl', { style: 'margin:12px 0 4px' }, 'Because'), h('div', null, { style: 'font-size:14px;color:var(--body)' }, l.because)] : null,
          n === v.answerLog.length ? on(h('button', 'btn ghost', { type: 'button', style: 'min-height:44px;margin-top:12px;font-size:14px', 'data-testid': `reopen-${n}` }, 'Reopen this round'), 'click', () => act('/api/undo', {})) : null));
      on(d, 'toggle', () => { if (d.open) state.openRound.add(n); else state.openRound.delete(n); });
      out.push(d);
    }
    if (state.error) out.push(h('div', 'alert', { role: 'alert', 'data-error': true }, state.error));
    return out;
  }

  function stickBar(v) {
    if (state.tab === 'ask' && state.ask === 'now' && v.question) {
      return h('div', 'stick', { 'data-testid': 'answer-bar' }, on(h('button', 'btn', { type: 'button', 'data-action': 'answer', 'data-testid': 'answer-send', 'aria-label': 'Send answer' }, sendLabel(v)), 'click', submit));
    }
    if (state.tab === 'wrap' && !v.approved) {
      return h('div', 'stick', null, on(h('button', 'btn', { type: 'button', 'data-action': 'done', 'data-testid': 'done-button', 'aria-label': 'Done, export report and tickets' }, 'Done · export report and tickets'), 'click', () => act('/api/done', {})));
    }
    return null;
  }

  // ---- Graph ----
  const cardOf = (c) => c.card || null;
  function graph(v) {
    const a = v.arch;
    const out = [];
    if (!a || !a.components || !a.components.length) {
      return [h('div', 'card', { style: 'padding:14px;font-size:14px;color:var(--body)', 'data-role': 'arch-empty' }, (a && a.note) || 'no components yet')];
    }
    const gseg = (id, label) => on(h('a', state.gv === id ? 'on' : '', { href: `#${id}`, 'data-testid': `seg-${id}`, role: 'button', 'aria-pressed': state.gv === id ? 'true' : 'false' }, label), 'click', (e) => { e.preventDefault(); if (state.gv === id) return; state.gv = id; saveGv(id); render({ keep: true }); });
    const switcher = h('div', 'seg', { 'data-testid': 'graph-switch' }, gseg('diagram', 'Diagram'), gseg('list', 'List'));
    const addShapes = a.missingKinds > 0 ? h('div', null, { style: 'margin:8px 0', 'data-role': 'add-shapes-row' }, on(h('button', 'btn', { type: 'button', 'data-role': 'add-shapes', style: 'min-height:44px' }, 'Add shapes'), 'click', () => act('/api/kinds', {})), h('div', 'mono', { style: 'font-size:12px;color:var(--body);margin-top:4px' }, `${a.missingKinds} with no kind: one model call picks them`)) : null;
    if (state.gv === 'diagram' && a.layout && a.layout.nodes && a.layout.nodes.length) {
      return [switcher, ...(addShapes ? [addShapes] : []), h('div', 'mono', { style: 'font-size:12px;color:var(--body);margin-bottom:8px' }, `${plural(a.components.length, 'box').replace('boxs', 'boxes')} · ${plural((a.edges || []).length, 'link')} · pinch to zoom, drag to move, tap a box`), diagramView(a)];
    }
    const by = Object.fromEntries(a.components.map((c) => [c.id, c]));
    const ins = {}; const outs = {};
    for (const [f, t] of a.edges || []) { outs[f] = (outs[f] || 0) + 1; ins[t] = (ins[t] || 0) + 1; }
    out.push(switcher);
    if (addShapes) out.push(addShapes);
    out.push(h('div', null, { style: 'margin-bottom:10px' }, h('div', null, { style: 'font-size:16px;font-weight:700' }, 'Architecture and stack'),
      h('div', 'mono', { style: 'font-size:12px;color:var(--body)' }, `${plural(a.components.length, 'box').replace('boxs', 'boxes')} · ${plural((a.edges || []).length, 'link')} · tap a box`)));
    out.push(h('div', null, { style: 'display:flex;gap:8px;flex-wrap:wrap;margin-bottom:14px' }, h('span', 'chip new', null, 'new'), h('span', 'chip ext', null, 'external'), h('span', 'chip', null, 'already ours'), h('span', 'chip', null, 'flows top → down')));
    (a.stages || []).forEach((st, i) => {
      if (i) out.push(h('div', 'flow mono', { 'aria-hidden': 'true' }, '↓'));
      out.push(h('div', 'lane', { 'data-testid': `lane-${st.n}` }, h('div', 'lh mono', null, h('span', 'ln', null, String(st.n)), `STAGE ${st.n}`),
        ...st.ids.map((id) => by[id]).filter(Boolean).map((c) => {
          const cd = cardOf(c);
          const desc = (cd && cd.does) || c.why || '';
          return on(h('button', `node${c.new ? ' nw' : ''}`, { type: 'button', 'data-id': c.id, 'data-testid': `node-${c.id}`, 'data-kind': c.kind || null, 'aria-label': `Open contract card for ${c.label}` },
            h('span', 'nt', null, h('span', 'nl', null, c.label), c.new ? h('span', 'chip new', null, 'new') : null, c.external ? h('span', 'chip ext', null, 'external') : null,
              c.kind ? h('span', `chip${c.kind === 'unknown' ? ' amb' : ''}`, { 'data-role': 'kind-label' }, c.kindLabel || c.kind) : null),
            desc ? h('span', 'nd', null, desc) : null,
            h('span', 'nk mono', null, h('span', null, null, `← ${ins[c.id] || 0} in`), h('span', null, null, `→ ${outs[c.id] || 0} out`),
              c.kind ? h('span', c.open ? 'oc' : '', { 'data-role': 'open-count', 'data-open': String(c.open || 0) }, `${c.open || 0} open`) : null,
              h('span', null, { style: 'margin-left:auto;color:var(--acc)' }, 'open ›'))), 'click', () => { state.picked = c.id; render({ keep: true, animate: true }); });
        })));
    });
    if (a.note) out.push(h('div', 'alert', { 'data-role': 'arch-note' }, a.note));
    return out;
  }

  // The Diagram view: the desktop's own picture (sd.buildDiagram, laid out by elkjs on the server) inside a frame that pans and zooms.
  // Pointer events only, no library. A press that moves less than TAP_SLOP is a tap and opens the contract sheet; anything else pans or pinches.
  const TAP_SLOP = 8;
  const MIN_HIT = 44;
  function diagramView(a) {
    const { inner, W, H } = sd.buildDiagram(a, { arrowPrefix: 'mc-arrow-', onPick: () => {} });
    const key = `${W}x${H}:${a.components.length}`;
    const fh = Math.round(Math.max(260, Math.min(innerHeight * 0.62, (H * Math.min(1, (Math.min(innerWidth, 430) - 34) / W)) + 24)));
    const frame = h('div', 'dframe', { 'data-testid': 'diagram-frame', role: 'group', 'aria-label': 'Architecture diagram, pinch to zoom and drag to move', style: `height:${fh}px` }, inner);
    const hits = [];
    for (const c of inner.querySelectorAll('[data-card]')) { const hit = h('span', null, { 'data-role': 'hit', 'aria-hidden': 'true' }); c.append(hit); hits.push([hit, c]); }
    const fitOf = () => {
      const fw = frame.clientWidth || 358; const fhh = frame.clientHeight || fh;
      const s = Math.min((fw - 16) / W, (fhh - 16) / H, 1);
      return { s, tx: (fw - W * s) / 2, ty: (fhh - H * s) / 2 };
    };
    const apply = () => {
      const z = state.dz;
      frame.dataset.scale = String(z.s); frame.dataset.tx = String(z.tx); frame.dataset.ty = String(z.ty);
      inner.style.transform = `translate(${z.tx}px,${z.ty}px) scale(${z.s})`;
      for (const [hit, c] of hits) { hit.style.width = `${Math.max(parseFloat(c.style.width), MIN_HIT / z.s)}px`; hit.style.height = `${Math.max(parseFloat(c.style.height), MIN_HIT / z.s)}px`; }
    };
    const zoomAt = (px, py, ns) => {
      const z = state.dz; const lo = fitOf().s * 0.6; ns = Math.max(lo, Math.min(6, ns));
      state.dz = { ...z, s: ns, tx: px - (px - z.tx) * (ns / z.s), ty: py - (py - z.ty) * (ns / z.s) };
      apply();
    };
    const local = (e) => { const r = frame.getBoundingClientRect(); return [e.clientX - r.left, e.clientY - r.top]; };
    const ptrs = new Map(); let moved = false; let multi = false; let pinch = null;
    on(frame, 'pointerdown', (e) => {
      if (e.pointerType === 'mouse' && e.button !== 0) return;
      try { frame.setPointerCapture(e.pointerId); } catch { /* not capturable */ }
      ptrs.set(e.pointerId, { x: e.clientX, y: e.clientY, sx: e.clientX, sy: e.clientY });
      if (ptrs.size === 1) { moved = false; multi = false; }
      if (ptrs.size === 2) { multi = true; const [p, q] = [...ptrs.values()]; pinch = { d: Math.hypot(p.x - q.x, p.y - q.y) || 1 }; }
    });
    on(frame, 'pointermove', (e) => {
      const p = ptrs.get(e.pointerId); if (!p) return;
      const dx = e.clientX - p.x; const dy = e.clientY - p.y;
      if (ptrs.size === 1) {
        if (!moved && Math.hypot(e.clientX - p.sx, e.clientY - p.sy) < TAP_SLOP) return;
        moved = true; p.x = e.clientX; p.y = e.clientY;
        state.dz = { ...state.dz, tx: state.dz.tx + dx, ty: state.dz.ty + dy }; apply();
      } else if (ptrs.size === 2 && pinch) {
        p.x = e.clientX; p.y = e.clientY; moved = true;
        const [a1, b1] = [...ptrs.values()]; const d = Math.hypot(a1.x - b1.x, a1.y - b1.y) || 1;
        const r = frame.getBoundingClientRect(); const mx = (a1.x + b1.x) / 2 - r.left; const my = (a1.y + b1.y) / 2 - r.top;
        zoomAt(mx, my, state.dz.s * (d / pinch.d)); pinch.d = d;
      }
    });
    const up = (e, cancelled) => {
      const had = ptrs.delete(e.pointerId);
      if (!had) return;
      if (ptrs.size < 2) pinch = null;
      if (ptrs.size === 0 && !moved && !multi && !cancelled) {
        const hitEl = document.elementFromPoint(e.clientX, e.clientY);
        const card = hitEl && hitEl.closest && hitEl.closest('[data-card]');
        if (card && frame.contains(card)) { state.picked = card.dataset.card; state.openedAt = Date.now(); render({ keep: true, animate: true }); }
      }
    };
    on(frame, 'pointerup', (e) => up(e, false));
    on(frame, 'pointercancel', (e) => up(e, true));
    frame.addEventListener('wheel', (e) => { e.preventDefault(); const [x, y] = local(e); zoomAt(x, y, state.dz.s * (e.deltaY < 0 ? 1.15 : 1 / 1.15)); }, { passive: false });
    const centre = () => [frame.clientWidth / 2, frame.clientHeight / 2];
    const tool = (testid, cls, label, aria, fn) => on(h('button', cls, { type: 'button', 'data-testid': testid, 'aria-label': aria }, label), 'click', fn);
    state.post = () => {
      if (!state.dz || state.dz.key !== key) state.dz = { ...fitOf(), key };
      apply();
    };
    return h('div', null, { 'data-testid': 'graph-diagram' }, frame,
      h('div', 'dtools', null,
        tool('diagram-zoom-out', '', '−', 'Zoom out', () => zoomAt(...centre(), state.dz.s / 1.4)),
        tool('diagram-fit', 'fit', 'Fit', 'Fit the whole diagram', () => { state.dz = { ...fitOf(), key }; apply(); }),
        tool('diagram-zoom-in', '', '+', 'Zoom in', () => zoomAt(...centre(), state.dz.s * 1.4))),
      sd.buildLegend());
  }

  function sheet(v) {
    const a = v.arch; const c = state.picked && a && a.components.find((x) => x.id === state.picked);
    if (!c) return null;
    const cd = cardOf(c);
    const nameOf = (id) => (a.components.find((x) => x.id === id) || {}).label || id;
    const edgeIn = (a.edges || []).filter(([, t]) => t === c.id).map(([f]) => `from ${nameOf(f)}`);
    const edgeOut = (a.edges || []).filter(([f]) => f === c.id).map(([, t]) => `to ${nameOf(t)}`);
    const li = (xs) => (xs && xs.length ? h('ul', null, null, ...xs.map((x) => h('li', null, null, x))) : h('div', 'v', null, '—'));
    const row = (l, body) => h('div', 'row', null, h('div', 'lbl', null, l), body);
    const txt = (t) => h('div', 'v', null, t || '—');
    const rows = [];
    if (cd) rows.push(row('Does', txt(cd.does)), row('In', li(cd.inputs && cd.inputs.length ? cd.inputs : edgeIn)), row('Out', li(cd.outputs && cd.outputs.length ? cd.outputs : edgeOut)),
      row('Called by', txt((cd.calledBy || []).join(' · '))), row('Keeps', txt(Array.isArray(cd.keeps) ? cd.keeps.join('; ') : cd.keeps)), row('Choices', li(cd.choices)));
    else rows.push(row('Contract', h('div', 'v', null, 'no card yet: spec cards drafts one for every box')), row('In', li(edgeIn)), row('Out', li(edgeOut)));
    if (c.kind) {
      const sel = h('select', null, { 'data-role': 'kind-select', 'aria-label': `kind of ${c.label}` }, ...(v.kinds || []).map((k) => h('option', null, { value: k.kind, selected: k.kind === c.kind }, k.label)));
      on(sel, 'change', () => act('/api/kind', { id: c.id, kind: sel.value }));
      rows.push(row('Kind', h('div', 'pick', { 'data-role': 'kind-row' }, sel, h('div', 'v', { style: 'font-size:13px' }, `${plural(c.open || 0, 'open question')}; changing the kind asks the checklist again`))));
    }
    rows.push(row('Tech stack', txt(c.tech && c.tech !== '[to choose]' ? c.tech : null)));
    rows.push(row('Runs on', c.where ? txt(c.where) : h('div', 'v', null, h('span', null, { style: 'color:var(--amb)' }, 'not set yet'))));
    if (c.why) rows.push(row('Why', txt(c.why)));
    if (c.alternative) rows.push(row('Alternative', txt(c.alternative)));
    const close = () => { state.picked = null; render({ keep: true }); };
    // the click a finger tap sends after pointerup lands on the new scrim; it must not close the sheet it just opened
    return [on(h('div', 'scrim', { 'data-role': 'scrim' }), 'click', () => { if (Date.now() - (state.openedAt || 0) < 400) return; close(); }),
      h('div', 'sheet', { role: 'dialog', 'aria-label': 'Contract card', 'data-testid': 'contract-sheet', 'data-piece': c.id },
        h('div', 'grab'), h('div', 'sh', null,
          h('div', null, { style: 'flex:1;min-width:0' }, h('div', 'lbl', { style: 'margin-bottom:3px' }, 'Contract card'), h('div', null, { style: 'font-size:18px;font-weight:700;overflow-wrap:anywhere', 'data-role': 'sheet-title' }, c.label),
            h('div', null, { style: 'margin-top:6px;display:flex;gap:8px;flex-wrap:wrap' }, c.new ? h('span', 'chip new', null, 'new') : null, c.external ? h('span', 'chip ext', null, 'external') : null, c.kind ? h('span', 'chip', null, c.kindLabel || c.kind) : null)),
          on(h('button', 'x', { type: 'button', 'aria-label': 'Close contract card', 'data-testid': 'sheet-close' }, '×'), 'click', close)),
        h('div', 'sb', { 'data-role': 'piece-card' }, ...rows))];
  }

  // ---- Spec ----
  function specTab(v) {
    const sp = v.spec;
    const out = [];
    out.push(h('div', 'mono', { style: 'display:flex;gap:8px;flex-wrap:wrap' }, h('span', `chip ${v.header.status === 'approved' ? 'new' : 'amb'}`, null, v.header.status), h('span', 'chip', null, `tier: ${v.header.tier}`), h('span', 'chip', { 'data-role': 'words' }, `${sp.words} words · needs ${sp.minWords}`)));
    out.push(h('div', null, { style: 'font-size:17px;font-weight:700;line-height:1.3;margin:10px 0 4px' }, sp.title || v.name));
    if (sp.intro) out.push(h('div', null, { style: 'font-size:13px;color:var(--body);margin-bottom:12px' }, ...lines(sp.intro).map((t) => h('p', null, { style: 'margin:0 0 6px' }, ...inline(t)))));
    const all = (open) => { sp.sections.forEach((_, i) => (open ? state.openSpec.add(String(i)) : state.openSpec.delete(String(i)))); render({ keep: true }); };
    out.push(h('div', null, { style: 'display:flex;gap:8px;margin:12px 0 14px' },
      on(h('button', 'btn ghost', { type: 'button', style: 'min-height:44px;font-size:13px', 'data-testid': 'spec-expand' }, 'Expand all'), 'click', () => all(true)),
      on(h('button', 'btn ghost', { type: 'button', style: 'min-height:44px;font-size:13px', 'data-testid': 'spec-collapse' }, 'Collapse all'), 'click', () => all(false))));
    sp.sections.forEach((s, i) => {
      const d = h('details', 'card', { 'data-testid': `spec-sec-${i}`, 'data-waiting': s.waiting ? 'true' : null, style: `margin-bottom:8px${s.waiting ? ';border-color:#4a3a14' : ''}`, open: state.openSpec.has(String(i)) ? true : null },
        h('summary', null, { style: 'display:flex;align-items:center;gap:10px;padding:0 14px;min-height:52px' },
          h('span', null, { style: `flex:1;font-weight:600;font-size:15px;color:${s.waiting ? 'var(--amb)' : 'var(--tx)'};overflow-wrap:anywhere` }, s.heading),
          s.waiting ? h('span', 'chip amb', { 'data-role': 'blocking' }, 'blocking') : null, chev()),
        h('div', null, { style: 'padding:12px 14px 14px;border-top:1px solid var(--bd)' },
          s.waiting ? h('p', null, { style: 'margin:0;font-size:14px;color:var(--amb)' }, 'Waiting on you: this section has no answer yet.')
            : lines(s.body).map((t) => h('p', null, { style: 'margin:0 0 9px;font-size:14px;color:var(--body);overflow-wrap:anywhere' }, ...inline(/^[-*]\s+/.test(t) ? t.replace(/^[-*]\s+/, '• ') : t)))));
      on(d, 'toggle', () => { if (d.open) state.openSpec.add(String(i)); else state.openSpec.delete(String(i)); });
      out.push(d);
    });
    return out;
  }

  // ---- Wrap-up ----
  function wrapTab(v) {
    const out = [];
    const r = v.reviews || { suggested: [], run: [], menu: [] };
    if (v.approved) {
      out.push(h('div', 'card', { style: 'padding:14px;background:var(--new);border-color:#2a5a47;margin-bottom:16px', 'data-done': true },
        h('div', 'mono', { style: 'color:var(--accl);font-size:12px;margin-bottom:4px' }, 'DONE · approved, plan drafted'),
        h('div', null, { style: 'font-size:14px;color:var(--body)' }, 'The spec is approved. Report and tickets are ready below; close it when the build is done.')));
      out.push(h('div', 'lbl', { style: 'margin-bottom:8px' }, 'Report downloads'));
      [['architecture.svg', 'Graph picture', 'SVG · the architecture'], ['stack.md', 'Tech stack', 'MD · what runs where and why'], ['build-prompt.md', 'Build prompt', 'MD · hand to the builder agent']].forEach(([f, t, sub], i) => {
        out.push(h('a', 'card', { href: sd.withSpec(`/api/report/${f}`), download: f, 'data-testid': `download-${i}`, 'aria-label': `Download ${t}`, style: 'display:flex;align-items:center;gap:12px;padding:0 14px;min-height:64px;text-decoration:none;margin-bottom:8px' },
          h('span', null, { style: 'flex:1' }, h('span', null, { style: 'display:block;font-weight:600;color:var(--tx)' }, t), h('span', 'mono', { style: 'font-size:12px;color:var(--body)' }, sub)),
          h('span', null, { style: 'width:44px;height:44px;border:1px solid var(--acc);border-radius:10px;display:flex;align-items:center;justify-content:center;color:var(--acc);font-size:18px' }, '↓')));
      });
      const tk = v.tickets;
      if (tk) {
        out.push(h('div', 'lbl', { style: 'margin:18px 0 8px;display:flex;justify-content:space-between' }, h('span', null, null, 'Tickets under the epic'), h('span', null, null, String(tk.items.length))));
        out.push(h('div', 'card', { style: 'overflow:hidden', 'data-testid': 'tickets' },
          h('div', null, { style: 'padding:12px 14px;display:flex;gap:10px;align-items:center' }, h('span', 'chip new', null, 'epic'), h('span', null, { style: 'font-weight:600;font-size:15px;overflow-wrap:anywhere' }, tk.epic)),
          ...tk.items.map((t, i) => h('div', null, { 'data-testid': `ticket-${i + 1}`, style: 'display:flex;align-items:center;gap:10px;padding:8px 14px;min-height:52px;border-top:1px solid var(--bd)' },
            h('span', 'mono', { style: 'font-size:12px;color:var(--body);flex:none;max-width:42%;overflow-wrap:anywhere' }, t.id), h('span', null, { style: 'flex:1;font-size:14px;color:var(--tx);overflow-wrap:anywhere' }, t.title)))));
        out.push(on(h('button', 'btn ghost', { type: 'button', style: 'margin:16px 0 8px;min-height:52px', 'data-testid': 'close-spec' }, 'Close this spec'), 'click', () => act('/api/close', {})));
        out.push(h('div', 'mono', { style: 'font-size:12px;color:var(--body)' }, 'Closing locks its answers. Reopen it later as a new version.'));
      } else out.push(h('div', 'mono', { style: 'font-size:12px;color:var(--body);margin-top:14px' }, 'No tickets were drafted for this spec.'));
      return out;
    }
    out.push(h('div', 'lbl', { style: 'margin-bottom:8px' }, 'Suggested reviews'));
    if (r.suggested.length) r.suggested.forEach((x) => out.push(h('div', 'card', { style: 'padding:14px;border-color:#4a3a14;margin-bottom:8px', 'data-suggested': x.kind, 'data-testid': 'suggested' },
      h('div', null, { style: 'display:flex;gap:8px;align-items:center;margin-bottom:8px' }, h('span', 'chip amb', null, 'suggested'), h('span', 'mono', { style: 'font-size:12px;color:var(--body)' }, x.label)),
      h('div', null, { style: 'font-size:14px;color:var(--body);margin-bottom:12px' }, x.reason),
      on(h('button', 'btn ghost', { type: 'button', style: 'min-height:48px;font-size:14px', 'data-testid': `run-suggested-${x.kind}` }, `Run it · ${x.label}`), 'click', () => act('/api/review', { kind: x.kind })))));
    else out.push(h('div', 'mono', { style: 'font-size:12px;color:var(--body);margin-bottom:16px' }, 'no reviews suggested right now'));
    const q = r.run.reduce((n, x) => n + x.questions, 0);
    out.push(h('div', 'lbl', { style: 'margin:12px 0 8px;display:flex;justify-content:space-between' }, h('span', null, null, 'Reviews run'), h('span', null, null, `${r.run.length} · ${plural(q, 'question')}`)));
    r.run.forEach((x) => out.push(h('div', 'card', { 'data-testid': `review-${x.kind}`, style: 'display:flex;align-items:center;gap:10px;padding:0 14px;min-height:56px;margin-bottom:8px' },
      h('span', null, { style: 'color:var(--acc)' }, '✓'), h('span', null, { style: 'flex:1;font-weight:600' }, x.label), h('span', 'mono', { style: 'font-size:12px;color:var(--body)' }, `${x.questions} asked`))));
    out.push(on(h('button', 'btn ghost', { type: 'button', style: 'margin:4px 0 18px;min-height:52px', 'data-testid': 'review-menu-open' }, '+ Run a review'), 'click', () => { state.menu = true; render({ keep: true, animate: true }); }));
    const cuts = v.cuts || [];
    if (cuts.length) {
      out.push(h('div', 'lbl', { style: 'margin-bottom:8px' }, 'What we could cut'));
      cuts.forEach((c) => out.push(h('div', 'card', { 'data-cut': c.id, style: 'padding:14px;margin-bottom:8px' + (c.decision ? '' : ';border-color:#4a3a14') },
        h('div', null, { style: 'font-size:14px;color:var(--tx);margin-bottom:4px;overflow-wrap:anywhere' }, `Cut? ${c.what}`), h('div', null, { style: 'font-size:13px;color:var(--body);overflow-wrap:anywhere' }, c.why),
        c.decision ? h('div', 'mono', { style: 'font-size:12px;color:var(--acc);margin-top:8px', 'data-role': 'cut-decision' }, c.decision === 'accept' || c.decision === 'accepted' ? 'accepted' : String(c.decision))
          : h('div', 'gr2', null, ...['accept', 'reject'].map((d) => on(h('button', `btn${d === 'accept' ? '' : ' ghost'}`, { type: 'button', 'data-cut-action': d, 'data-testid': `cut-${c.id}-${d}` }, d === 'accept' ? 'Accept cut' : 'Reject cut'), 'click', () => act('/api/cut', { id: c.id, decision: d })))))));
    }
    out.push(h('div', 'lbl', { style: 'margin-bottom:8px' }, v.question ? 'Required questions still open' : 'All required questions answered'));
    out.push(h('div', 'card', { style: `padding:14px;${v.blockers.length || v.question ? 'border-color:#4a3a14' : ''}`, 'data-role': 'blockers' },
      h('div', null, { style: `font-weight:600;margin-bottom:${v.blockers.length ? 8 : 0}px;color:var(--${v.blockers.length || v.question ? 'amb' : 'acc'})` }, v.question ? `${v.open.length} still to answer` : v.blockers.length ? 'Still blocking approval' : 'Nothing blocks approval'),
      ...v.blockers.map((b) => h('div', null, { style: 'font-size:14px;color:var(--body);padding:6px 0;border-top:1px solid var(--bd)' }, `· ${b}`)),
      !v.blockers.length ? null : h('div', null, { style: 'font-size:12px;color:var(--body);margin-top:10px' }, 'Approval is a human act: spec approve --by "<name>"')));
    if (state.doneRefused && state.doneRefused.length) out.push(h('div', 'alert', { role: 'alert', 'data-done-refused': true }, `Not done yet: ${state.doneRefused.join(' · ')}`));
    if (state.error) out.push(h('div', 'alert', { role: 'alert', 'data-error': true }, state.error));
    return out;
  }

  function menuSheet(v) {
    const r = v.reviews || { menu: [], run: [] };
    const ran = new Set(r.run.map((x) => x.kind));
    const close = () => { state.menu = false; render({ keep: true }); };
    return [on(h('div', 'scrim', { 'data-role': 'scrim' }), 'click', close),
      h('div', 'menu', { role: 'dialog', 'aria-label': 'Run a review', 'data-testid': 'review-menu' }, h('div', 'grab'), h('div', 'lbl', { style: 'margin-bottom:4px' }, 'Run a review'),
        ...r.menu.map((m) => on(h('a', null, { href: '#', 'data-testid': `run-${m.kind}`, 'data-review': m.kind }, h('span', null, null, m.label), h('span', null, null, ran.has(m.kind) ? 'run again' : 'run')), 'click', (e) => { e.preventDefault(); state.menu = false; act('/api/review', { kind: m.kind }); })),
        on(h('a', null, { href: '#', 'data-testid': 'review-menu-close' }, h('span', null, null, 'Close'), h('span', null, null, '×')), 'click', (e) => { e.preventDefault(); close(); }))];
  }

  // ---- render: rebuild the page, keep the scroll, the open sheet and what is being typed ----
  function render(opt = {}) {
    const v = view();
    if (!host || !v) return;
    const prevY = window.scrollY;
    const ae = document.activeElement;
    const focusId = ae && host.contains(ae) ? ae.getAttribute('data-testid') : null;
    const sel = focusId && ae.selectionStart != null ? [ae.selectionStart, ae.selectionEnd] : null;
    const body = state.tab === 'ask' ? (state.ask === 'now' ? askNow(v) : askRounds(v)) : state.tab === 'graph' ? graph(v) : state.tab === 'spec' ? specTab(v) : wrapTab(v);
    const bar = stickBar(v);
    const overlay = state.tab === 'graph' ? sheet(v) : state.tab === 'wrap' && state.menu ? menuSheet(v) : null;
    const app = h('div', `app${overlay && !opt.animate ? ' open' : ''}`, null, header(v), h('main', bar ? 'hasbar' : '', { 'data-testid': `${state.tab}-main` }, ...body), bar, tabs(v), ...(overlay || []));
    host.replaceChildren(app);
    if (state.post) { state.post(); state.post = null; }
    document.body.style.overflow = overlay ? 'hidden' : '';
    if (overlay && opt.animate) { void app.offsetWidth; app.classList.add('open'); }
    window.scrollTo(0, opt.top ? 0 : prevY);
    const f = focusId && host.querySelector(`[data-testid="${focusId}"]`);
    if (state.focusChat) { state.focusChat = false; const c = host.querySelector('[data-testid="chat-input"]'); if (c) c.focus(); } else if (f) { f.focus({ preventScroll: true }); if (sel && f.setSelectionRange) { try { f.setSelectionRange(sel[0], sel[1]); } catch { /* not a text field */ } } }
  }

  // ---- mount only under the breakpoint ----
  let styleEl = null;
  function mount() {
    if (host) return;
    styleEl = h('style', null, { 'data-role': 'mobile-style' }, CSS);
    host = h('div', null, { id: 'mroot', 'data-role': 'phone' });
    document.head.append(styleEl); document.body.append(host);
    sd.hook = () => render();
    render();
  }
  function unmount() {
    if (!host) return;
    sd.hook = null; host.remove(); styleEl.remove(); host = null; styleEl = null; document.body.style.overflow = '';
  }
  const sync = () => (MQ.matches ? mount() : unmount());
  MQ.addEventListener('change', sync);
  sync();
})();
