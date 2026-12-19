// The phone layout (spec 007 follow-up; the 2026-12-16 design Eric approved). Under 760px the page is four tabs built from the very same view
// as the desktop: Ask, Graph, Spec, Wrap-up. Every box, question, section, review and ticket comes from the view, and every action posts to the same
// endpoints as the desktop. Every button, link and field in it is at least 44px tall (FR-1604).
import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { s } from './css.js';
import { Diagram, Legend } from './diagram.jsx';
import { api, apply, blocksOf, INLINE, useStore, withSpec } from './store.js';

const GV_KEY = 'specdash.graphView';
const loadGv = () => { try { return localStorage.getItem(GV_KEY) === 'list' ? 'list' : 'diagram'; } catch { return 'diagram'; } };
const saveGv = (m) => { try { localStorage.setItem(GV_KEY, m); } catch { /* storage blocked: the choice just is not remembered */ } };
const plural = (n, w) => `${n} ${w}${n === 1 ? '' : 's'}`;
const boxes = (n) => plural(n, 'box').replace('boxs', 'boxes');
const hhmm = (at) => { const d = new Date(at); return Number.isNaN(d.getTime()) ? '' : `${d.toISOString().slice(11, 16)} UTC`; };

const inline = (text) => String(text).split(INLINE).filter(Boolean).map((p, i) => {
  if (p.startsWith('**')) return <strong key={i}>{p.slice(2, -2)}</strong>;
  if (p.startsWith('`')) return <code key={i} className="mono" style={s('font-size:13px')}>{p.slice(1, -1)}</code>;
  if (p.length > 2 && p.startsWith('_') && p.endsWith('_')) return <em key={i}>{p.slice(1, -1)}</em>;
  return p;
});

const Svg = ({ children, className }) => <svg viewBox="0 0 24 24" className={className}>{children}</svg>;
const Chev = () => <Svg className="chev"><path d="M9 6l6 6-6 6" /></Svg>;

// the pan and zoom of the diagram, kept outside the render so a drag does not redraw the page, and kept across the sheet opening and closing
const dzState = { dz: null };
const TAP_SLOP = 8;
const MIN_HIT = 44;

function Header({ ps, up, v, live }) {
  const hd = v.header;
  return (
    <header data-testid="status-bar">
      <div className="r1">
        <span><span className="brand">$ spec</span>{' '}<span className="nm">{`specs/${v.name}`}</span></span>
        <span className="live" data-role="live" style={live ? undefined : s('color:var(--amb)')}>{live ? '● live' : '● reconnecting'}</span>
      </div>
      <div className="r2">
        <span className={hd.status === 'approved' ? '' : 'amber'} style={hd.status === 'approved' ? s('color:var(--acc)') : undefined}>{`● ${hd.status}`}</span>
        <span>{`${hd.answered}/${hd.total} answered`}</span>
        <span>{`model: $${hd.usd.toFixed(2)}`}</span>
        <label data-role="stakes" style={s('display:flex;align-items:center')}>{'stakes: '}
          <select data-role="stakes-select" aria-label="what is at stake" value={hd.stakes || ''} onChange={(e) => { if (e.target.value) ps.act('/api/stakes', { level: e.target.value }); }}>
            {hd.stakes ? null : <option value="">not answered yet</option>}
            {hd.stakesChoices.map((c) => <option key={c.key} value={c.key}>{c.label}</option>)}
          </select>
        </label>
      </div>
    </header>
  );
}

function Tabs({ ps, up, v }) {
  const badge = ((v.reviews?.suggested || []).length) + ((v.cuts || []).filter((c) => !c.decision).length);
  const t = (id, label, icon, extra) => (
    <a className={ps.tab === id ? 'on' : ''} href={`#${id}`} data-testid={`tab-${id}`} role="tab" aria-selected={ps.tab === id ? 'true' : 'false'} aria-label={`${label} tab`}
      onClick={(e) => { e.preventDefault(); up({ tab: id, menu: false, picked: null }); }}><Svg>{icon}</Svg><span>{label}</span>{extra}</a>
  );
  return (
    <nav className="tabs" data-testid="tab-bar" aria-label="Sections" role="tablist">
      {t('ask', 'Ask', <path d="M4 5h16v11H9l-5 4z" />)}
      {t('graph', 'Graph', <><rect x="3" y="3" width="7" height="6" rx="1.5" /><rect x="14" y="3" width="7" height="6" rx="1.5" /><rect x="8.5" y="15" width="7" height="6" rx="1.5" /><path d="M6.5 9v3h11V9M12 12v3" /></>)}
      {t('spec', 'Spec', <><path d="M6 3h9l4 4v14H6z" /><path d="M14 3v5h5M9 13h7M9 17h7" /></>)}
      {t('wrap', 'Wrap-up', <path d="M4 12l5 5L20 6" />, badge && !v.approved ? <span className="badge mono" data-role="wrap-badge">{String(badge)}</span> : null)}
    </nav>
  );
}

// ---- Ask: Now / Rounds ----
function Seg({ ps, up, v }) {
  const q = v.question;
  const sg = (id, label) => <a className={ps.ask === id ? 'on' : ''} href={`#${id}`} data-testid={`seg-${id}`} onClick={(e) => { e.preventDefault(); up({ ask: id }); }}>{label}</a>;
  return <div className="seg">{sg('now', q ? `Now · round ${q.index}` : 'Now · all answered')}{sg('rounds', `Rounds · ${v.answerLog.length} answered`)}</div>;
}

function Bubble({ m }) {
  const mine = m.from !== 'spec-model';
  const name = m.from === 'spec-model' ? 'spec model' : m.from === 'agent' ? 'agent' : (m.who || 'you');
  return (
    <div style={s(`align-self:${mine ? 'flex-end' : 'flex-start'};max-width:88%;background:var(--${mine ? 'new' : 'panel'});border:1px solid ${mine ? '#1d3a30' : 'var(--bd)'};border-radius:12px;padding:8px 11px`)}>
      <div className="mono" style={s('font-size:12px;color:var(--body);margin-bottom:2px')}>{[name, m.at ? hhmm(m.at) : ''].filter(Boolean).join(' · ')}</div>
      <div style={s('font-size:14px;color:var(--tx);white-space:pre-wrap;overflow-wrap:anywhere')}>{m.text}</div>
    </div>
  );
}

function ChatBox({ ps, up, v }) {
  const input = useRef(null);
  useEffect(() => { if (ps.focusChat && !ps.pending) { up({ focusChat: false }); if (input.current) input.current.focus(); } });
  const sendChat = async () => {
    const t = ps.chat.trim(); if (!t || ps.pending) return;
    up({ chat: '', pending: t });
    try { up({ error: '' }); const r = await api('/api/chat', { text: t }); up({ pending: null, focusChat: true }); apply(r); } catch (e) { up({ pending: null, chat: t, error: e.message }); }
  };
  return (
    <>
      <div className="lbl" style={s('margin-bottom:6px')}>Session chat</div>
      <div className="chatbox" data-role="chat">
        <div className="chatlog" data-testid="chat-log" aria-live="polite">
          {(v.chat || []).map((m, i) => <Bubble key={i} m={m} />)}
          {ps.pending ? <><Bubble m={{ from: 'human', who: v.header.human, text: ps.pending }} /><div className="mono" data-thinking="" style={s('font-size:12px;color:var(--acc)')}>spec model is thinking…</div></> : null}
          {!(v.chat || []).length && !ps.pending ? <div className="mono" style={s('font-size:12px;color:var(--body)')}>Talk to the spec model: ask why a piece is there, correct it, or add something.</div> : null}
        </div>
        <div className="chatin">
          <input ref={input} type="text" placeholder="Tell the spec model something…" aria-label="Chat message" data-testid="chat-input" autoComplete="off" enterKeyHint="send" value={ps.chat}
            onChange={(e) => up({ chat: e.target.value })} onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); sendChat(); } }} />
          <button type="button" aria-label="Send chat message" data-testid="chat-send" disabled={!!ps.pending} onClick={sendChat}>↑</button>
        </div>
      </div>
    </>
  );
}

const sendLabel = (ps, v) => (ps.custom.trim() ? 'Send my answer' : `Send ${ps.selected || v.question.recommended}${(ps.selected || v.question.recommended) === v.question.recommended ? ' (recommended)' : ''}`);

function QuestionCard({ ps, up, v }) {
  const q = v.question;
  return (
    <div>
      <div className="lbl" style={s('margin:12px 0 7px;display:flex;justify-content:space-between')} data-needs-you=""><span>{`Question · round ${q.index}`}</span><span className="amber">{`${v.open.length} open`}</span></div>
      <div className="card" style={s('padding:14px;border-color:var(--cbd)')} data-role="question">
        <div style={s('font-size:15px;font-weight:600;line-height:1.38;color:var(--tx);margin-bottom:10px')} data-testid="question-text">{q.prompt}</div>
        {q.generic ? <div className="mono" style={s('font-size:12px;color:var(--body);margin-bottom:8px')} data-generic="">{v.hasModel === false ? '(generic options: no model configured)' : '(generic options)'}</div> : null}
        {q.options.map((o) => {
          const rec = o.key === q.recommended; const sel = ps.selected === o.key;
          return (
            <button key={o.key} className={`opt${sel ? ' sel' : ''}`} type="button" data-k={o.key} data-option={o.key} data-recommended={rec ? 'true' : 'false'} data-testid={`option-${o.key}`} aria-pressed={sel ? 'true' : 'false'} aria-label={`Option ${o.key}${rec ? ' recommended' : ''}`}
              style={s(`background:var(--${sel ? 'new' : 'panel'});border:1.5px solid ${sel ? 'var(--acc)' : 'var(--bd)'}`)} onClick={() => up({ selected: o.key, custom: '' })}>
              <span className="k mono" style={s(`color:var(--${sel ? 'acc' : 'body'})`)}>{o.key}</span>
              <span className="t"><span className="tt">{o.text}</span>{rec ? <span className="chip new">recommended</span> : null}</span>
            </button>
          );
        })}
        <div className="lbl" style={s('margin:4px 0 6px')}>D · your own words (or A+C)</div>
        <textarea className="dbox" rows={2} placeholder="Type an answer, or combine options…" aria-label="Custom answer D" data-testid="option-D" value={ps.custom} onChange={(e) => up({ custom: e.target.value })} />
        <div className="gr2">
          <button className="btn ghost" type="button" data-action="skip" data-testid="skip" onClick={() => ps.act('/api/skip', { qid: q.id })}>Skip</button>
          <button className="btn ghost" type="button" data-action="undo" data-testid="undo" onClick={() => ps.act('/api/undo', {})}>Undo last</button>
        </div>
        {q.reason ? <div style={s('margin-top:10px;font-size:13px;color:var(--body)')}><span style={s('color:var(--acc)')}>{`Why ${q.recommended}:`}</span>{` ${q.reason}`}</div> : null}
      </div>
    </div>
  );
}

function AskNow({ ps, up, v }) {
  return (
    <>
      <Seg ps={ps} up={up} v={v} />
      <ChatBox ps={ps} up={up} v={v} />
      {v.question
        ? <QuestionCard ps={ps} up={up} v={v} />
        : (
          <div className="card" style={s('padding:14px;margin-top:12px;border-color:#2a5a47;background:var(--new)')} data-done="">
            <div className="mono" style={s('color:var(--accl);font-size:12px;margin-bottom:4px')}>ALL REQUIRED QUESTIONS ANSWERED</div>
            <div style={s('font-size:14px;color:var(--body);margin-bottom:12px')}>{v.blockers.length ? 'Something still blocks approval; see Wrap-up.' : 'Nothing blocks approval.'}</div>
            <button className="btn ghost" type="button" data-testid="go-wrap" onClick={() => up({ tab: 'wrap' })}>Go to Wrap-up</button>
          </div>
        )}
      {ps.error ? <div className="alert" role="alert" data-error="">{ps.error}</div> : null}
    </>
  );
}

function AskRounds({ ps, up, v }) {
  const log = v.answerLog.map((l, i) => ({ l, n: i + 1 })).reverse();
  return (
    <>
      <Seg ps={ps} up={up} v={v} />
      <div className="lbl" style={s('margin-bottom:8px;display:flex;justify-content:space-between')}><span>Spec rounds</span><span>newest first</span></div>
      {!log.length ? <div className="mono" style={s('font-size:12px;color:var(--body)')}>No rounds answered yet.</div> : null}
      {log.map(({ l, n }) => {
        const picked = `${l.qid} → ${l.choice}`;
        return (
          <details key={n} className="card rd" data-testid={`round-${n}`} style={s('margin-bottom:8px')} open={ps.openRound.has(n)} onToggle={(e) => { const o = e.currentTarget.open; if (o !== ps.openRound.has(n)) up((p) => { const r = new Set(p.openRound); if (o) r.add(n); else r.delete(n); return { openRound: r }; }); }}>
            <summary style={s('display:flex;align-items:center;gap:10px;padding:0 14px;min-height:56px')}>
              <span className="mono" style={s('font-size:12px;color:var(--acc)')}>✓</span>
              <span style={s('flex:1;min-width:0')}><span className="mono" style={s('font-size:12px;color:var(--tx)')}>{`Round ${n} answered · ${l.by}`}</span>
                <span style={s('display:-webkit-box;font-size:12px;color:var(--body);-webkit-line-clamp:2;-webkit-box-orient:vertical;overflow:hidden')}>{picked}</span></span>
              <Chev />
            </summary>
            <div style={s('padding:2px 14px 14px;border-top:1px solid var(--bd)')}>
              <div className="lbl" style={s('margin:10px 0 4px')}>Picked</div><div style={s('font-size:14px;color:var(--body);overflow-wrap:anywhere')}>{picked}</div>
              {l.because ? <><div className="lbl" style={s('margin:12px 0 4px')}>Because</div><div style={s('font-size:14px;color:var(--body)')}>{l.because}</div></> : null}
              {n === v.answerLog.length ? <button className="btn ghost" type="button" style={s('min-height:44px;margin-top:12px;font-size:14px')} data-testid={`reopen-${n}`} onClick={() => ps.act('/api/undo', {})}>Reopen this round</button> : null}
            </div>
          </details>
        );
      })}
      {ps.error ? <div className="alert" role="alert" data-error="">{ps.error}</div> : null}
    </>
  );
}

function StickBar({ ps, v }) {
  if (ps.tab === 'ask' && ps.ask === 'now' && v.question) {
    return <div className="stick" data-testid="answer-bar"><button className="btn" type="button" data-action="answer" data-testid="answer-send" aria-label="Send answer" onClick={() => ps.submit()}>{sendLabel(ps, v)}</button></div>;
  }
  if (ps.tab === 'wrap' && !v.approved) {
    return <div className="stick"><button className="btn" type="button" data-action="done" data-testid="done-button" aria-label="Done, export report and tickets" onClick={() => ps.act('/api/done', {})}>Done · export report and tickets</button></div>;
  }
  return null;
}

// ---- Graph ----
function DiagramView({ a, ps, up }) {
  const L = a.layout;
  const W = Math.max(L.width, 200); const H = L.height;
  const key = `${W}x${H}:${a.components.length}`;
  const fh = Math.round(Math.max(260, Math.min(innerHeight * 0.62, (H * Math.min(1, (Math.min(innerWidth, 430) - 34) / W)) + 24)));
  const frame = useRef(null); const inner = useRef(null);
  const fitOf = () => {
    const f = frame.current;
    const fw = f.clientWidth || 358; const fhh = f.clientHeight || fh;
    const sc = Math.min((fw - 16) / W, (fhh - 16) / H, 1);
    return { s: sc, tx: (fw - W * sc) / 2, ty: (fhh - H * sc) / 2 };
  };
  const paint = () => {
    const f = frame.current; const i = inner.current; const z = dzState.dz; if (!f || !i || !z) return;
    f.dataset.scale = String(z.s); f.dataset.tx = String(z.tx); f.dataset.ty = String(z.ty);
    i.style.transform = `translate(${z.tx}px,${z.ty}px) scale(${z.s})`;
    for (const hit of i.querySelectorAll('[data-role="hit"]')) { const c = hit.parentElement; hit.style.width = `${Math.max(parseFloat(c.style.width), MIN_HIT / z.s)}px`; hit.style.height = `${Math.max(parseFloat(c.style.height), MIN_HIT / z.s)}px`; }
  };
  // the picture opens fitted to the frame; a zoom the person made stays across the sheet opening and closing
  useLayoutEffect(() => { if (!dzState.dz || dzState.dz.key !== key) dzState.dz = { ...fitOf(), key }; paint(); });
  useEffect(() => {
    const f = frame.current;
    const zoomAt = (px, py, ns) => {
      const z = dzState.dz; const lo = fitOf().s * 0.6; const n2 = Math.max(lo, Math.min(6, ns));
      dzState.dz = { ...z, s: n2, tx: px - (px - z.tx) * (n2 / z.s), ty: py - (py - z.ty) * (n2 / z.s) };
      paint();
    };
    const local = (e) => { const r = f.getBoundingClientRect(); return [e.clientX - r.left, e.clientY - r.top]; };
    const ptrs = new Map(); let moved = false; let multi = false; let pinch = null;
    const down = (e) => {
      if (e.pointerType === 'mouse' && e.button !== 0) return;
      try { f.setPointerCapture(e.pointerId); } catch { /* not capturable */ }
      ptrs.set(e.pointerId, { x: e.clientX, y: e.clientY, sx: e.clientX, sy: e.clientY });
      if (ptrs.size === 1) { moved = false; multi = false; }
      if (ptrs.size === 2) { multi = true; const [p, q] = [...ptrs.values()]; pinch = { d: Math.hypot(p.x - q.x, p.y - q.y) || 1 }; }
    };
    const move = (e) => {
      const p = ptrs.get(e.pointerId); if (!p) return;
      const dx = e.clientX - p.x; const dy = e.clientY - p.y;
      if (ptrs.size === 1) {
        if (!moved && Math.hypot(e.clientX - p.sx, e.clientY - p.sy) < TAP_SLOP) return;
        moved = true; p.x = e.clientX; p.y = e.clientY;
        dzState.dz = { ...dzState.dz, tx: dzState.dz.tx + dx, ty: dzState.dz.ty + dy }; paint();
      } else if (ptrs.size === 2 && pinch) {
        p.x = e.clientX; p.y = e.clientY; moved = true;
        const [a1, b1] = [...ptrs.values()]; const d = Math.hypot(a1.x - b1.x, a1.y - b1.y) || 1;
        const r = f.getBoundingClientRect(); const mx = (a1.x + b1.x) / 2 - r.left; const my = (a1.y + b1.y) / 2 - r.top;
        zoomAt(mx, my, dzState.dz.s * (d / pinch.d)); pinch.d = d;
      }
    };
    const up2 = (e, cancelled) => {
      const had = ptrs.delete(e.pointerId);
      if (!had) return;
      if (ptrs.size < 2) pinch = null;
      if (ptrs.size === 0 && !moved && !multi && !cancelled) {
        const hitEl = document.elementFromPoint(e.clientX, e.clientY);
        const card = hitEl && hitEl.closest && hitEl.closest('[data-card]');
        if (card && f.contains(card)) up({ picked: card.dataset.card, openedAt: Date.now(), animate: true });
      }
    };
    const pu = (e) => up2(e, false); const pc = (e) => up2(e, true);
    const wheel = (e) => { e.preventDefault(); const [x, y] = local(e); zoomAt(x, y, dzState.dz.s * (e.deltaY < 0 ? 1.15 : 1 / 1.15)); };
    f.addEventListener('pointerdown', down); f.addEventListener('pointermove', move); f.addEventListener('pointerup', pu); f.addEventListener('pointercancel', pc); f.addEventListener('wheel', wheel, { passive: false });
    const tools = f.parentElement;
    const centre = () => [f.clientWidth / 2, f.clientHeight / 2];
    const zin = () => zoomAt(...centre(), dzState.dz.s * 1.4); const zout = () => zoomAt(...centre(), dzState.dz.s / 1.4);
    const fit = () => { dzState.dz = { ...fitOf(), key }; paint(); };
    const bIn = tools.querySelector('[data-testid="diagram-zoom-in"]'); const bOut = tools.querySelector('[data-testid="diagram-zoom-out"]'); const bFit = tools.querySelector('[data-testid="diagram-fit"]');
    bIn.addEventListener('click', zin); bOut.addEventListener('click', zout); bFit.addEventListener('click', fit);
    return () => {
      f.removeEventListener('pointerdown', down); f.removeEventListener('pointermove', move); f.removeEventListener('pointerup', pu); f.removeEventListener('pointercancel', pc); f.removeEventListener('wheel', wheel);
      bIn.removeEventListener('click', zin); bOut.removeEventListener('click', zout); bFit.removeEventListener('click', fit);
    };
  }, [key]);
  return (
    <div data-testid="graph-diagram">
      <div className="dframe" data-testid="diagram-frame" role="group" aria-label="Architecture diagram, pinch to zoom and drag to move" ref={frame} style={s(`height:${fh}px`)}>
        <Diagram a={a} prefix="mc-arrow-" onPick={() => {}} hit innerRef={inner} innerStyle={s('margin:0')} />
      </div>
      <div className="dtools">
        <button type="button" data-testid="diagram-zoom-out" aria-label="Zoom out">−</button>
        <button type="button" className="fit" data-testid="diagram-fit" aria-label="Fit the whole diagram">Fit</button>
        <button type="button" data-testid="diagram-zoom-in" aria-label="Zoom in">+</button>
      </div>
      <Legend />
    </div>
  );
}

function Graph({ ps, up, v }) {
  const a = v.arch;
  if (!a || !a.components || !a.components.length) return <div className="card" style={s('padding:14px;font-size:14px;color:var(--body)')} data-role="arch-empty">{(a && a.note) || 'no components yet'}</div>;
  const gseg = (id, label) => <a className={ps.gv === id ? 'on' : ''} href={`#${id}`} data-testid={`seg-${id}`} role="button" aria-pressed={ps.gv === id ? 'true' : 'false'} onClick={(e) => { e.preventDefault(); if (ps.gv === id) return; saveGv(id); up({ gv: id }); }}>{label}</a>;
  const switcher = <div className="seg" data-testid="graph-switch">{gseg('diagram', 'Diagram')}{gseg('list', 'List')}</div>;
  const addShapes = a.missingKinds > 0 ? (
    <div style={s('margin:8px 0')} data-role="add-shapes-row">
      <button className="btn" type="button" data-role="add-shapes" style={s('min-height:44px')} onClick={() => ps.act('/api/kinds', {})}>Add shapes</button>
      <div className="mono" style={s('font-size:12px;color:var(--body);margin-top:4px')}>{`${a.missingKinds} with no kind: one model call picks them`}</div>
    </div>
  ) : null;
  if (ps.gv === 'diagram' && a.layout && a.layout.nodes && a.layout.nodes.length) {
    return (
      <>
        {switcher}{addShapes}
        <div className="mono" style={s('font-size:12px;color:var(--body);margin-bottom:8px')}>{`${boxes(a.components.length)} · ${plural((a.edges || []).length, 'link')} · pinch to zoom, drag to move, tap a box`}</div>
        <DiagramView a={a} ps={ps} up={up} />
      </>
    );
  }
  const by = Object.fromEntries(a.components.map((c) => [c.id, c]));
  const ins = {}; const outs = {};
  for (const [f, t] of a.edges || []) { outs[f] = (outs[f] || 0) + 1; ins[t] = (ins[t] || 0) + 1; }
  return (
    <>
      {switcher}{addShapes}
      <div style={s('margin-bottom:10px')}><div style={s('font-size:16px;font-weight:700')}>Architecture and stack</div>
        <div className="mono" style={s('font-size:12px;color:var(--body)')}>{`${boxes(a.components.length)} · ${plural((a.edges || []).length, 'link')} · tap a box`}</div></div>
      <div style={s('display:flex;gap:8px;flex-wrap:wrap;margin-bottom:14px')}><span className="chip new">new</span><span className="chip ext">external</span><span className="chip">already ours</span><span className="chip">flows top → down</span></div>
      {(a.stages || []).map((st, i) => (
        <div key={st.n}>
          {i ? <div className="flow mono" aria-hidden="true">↓</div> : null}
          <div className="lane" data-testid={`lane-${st.n}`}>
            <div className="lh mono"><span className="ln">{String(st.n)}</span>{`STAGE ${st.n}`}</div>
            {st.ids.map((id) => by[id]).filter(Boolean).map((c) => {
              const cd = c.card || null;
              const desc = (cd && cd.does) || c.why || '';
              return (
                <button key={c.id} className={`node${c.new ? ' nw' : ''}`} type="button" data-id={c.id} data-testid={`node-${c.id}`} data-kind={c.kind || undefined} aria-label={`Open contract card for ${c.label}`} onClick={() => up({ picked: c.id, openedAt: 0, animate: true })}>
                  <span className="nt"><span className="nl">{c.label}</span>{c.new ? <span className="chip new">new</span> : null}{c.external ? <span className="chip ext">external</span> : null}
                    {c.kind ? <span className={`chip${c.kind === 'unknown' ? ' amb' : ''}`} data-role="kind-label">{c.kindLabel || c.kind}</span> : null}</span>
                  {desc ? <span className="nd">{desc}</span> : null}
                  <span className="nk mono"><span>{`← ${ins[c.id] || 0} in`}</span><span>{`→ ${outs[c.id] || 0} out`}</span>
                    {c.kind ? <span className={c.open ? 'oc' : ''} data-role="open-count" data-open={String(c.open || 0)}>{`${c.open || 0} open`}</span> : null}
                    <span style={s('margin-left:auto;color:var(--acc)')}>open ›</span></span>
                </button>
              );
            })}
          </div>
        </div>
      ))}
      {a.note ? <div className="alert" data-role="arch-note">{a.note}</div> : null}
    </>
  );
}

function Sheet({ ps, up, v, open }) {
  const a = v.arch; const c = ps.picked && a && a.components.find((x) => x.id === ps.picked);
  if (!c) return null;
  const cd = c.card || null;
  const nameOf = (id) => (a.components.find((x) => x.id === id) || {}).label || id;
  const edgeIn = (a.edges || []).filter(([, t]) => t === c.id).map(([f]) => `from ${nameOf(f)}`);
  const edgeOut = (a.edges || []).filter(([f]) => f === c.id).map(([, t]) => `to ${nameOf(t)}`);
  const li = (xs) => (xs && xs.length ? <ul>{xs.map((x, i) => <li key={i}>{x}</li>)}</ul> : <div className="v">—</div>);
  const row = (l, body) => <div className="row" key={l}><div className="lbl">{l}</div>{body}</div>;
  const txt = (t) => <div className="v">{t || '—'}</div>;
  const rows = [];
  if (cd) rows.push(row('Does', txt(cd.does)), row('In', li(cd.inputs && cd.inputs.length ? cd.inputs : edgeIn)), row('Out', li(cd.outputs && cd.outputs.length ? cd.outputs : edgeOut)), row('Called by', txt((cd.calledBy || []).join(' · '))), row('Keeps', txt(Array.isArray(cd.keeps) ? cd.keeps.join('; ') : cd.keeps)), row('Choices', li(cd.choices)));
  else rows.push(row('Contract', <div className="v">no card yet: spec cards drafts one for every box</div>), row('In', li(edgeIn)), row('Out', li(edgeOut)));
  if (c.kind) {
    rows.push(row('Kind', (
      <div className="pick" data-role="kind-row">
        <select data-role="kind-select" aria-label={`kind of ${c.label}`} value={c.kind} onChange={(e) => ps.act('/api/kind', { id: c.id, kind: e.target.value })}>{(v.kinds || []).map((k) => <option key={k.kind} value={k.kind}>{k.label}</option>)}</select>
        <div className="v" style={s('font-size:13px')}>{`${plural(c.open || 0, 'open question')}; changing the kind asks the checklist again`}</div>
      </div>
    )));
  }
  rows.push(row('Tech stack', txt(c.tech && c.tech !== '[to choose]' ? c.tech : null)));
  rows.push(row('Runs on', c.where ? txt(c.where) : <div className="v"><span style={s('color:var(--amb)')}>not set yet</span></div>));
  if (c.why) rows.push(row('Why', txt(c.why)));
  if (c.alternative) rows.push(row('Alternative', txt(c.alternative)));
  const close = () => up({ picked: null });
  return (
    <>
      {/* the click a finger tap sends after pointerup lands on the new scrim; it must not close the sheet it just opened */}
      <div className="scrim" data-role="scrim" onClick={() => { if (Date.now() - (ps.openedAt || 0) < 400) return; close(); }} />
      <div className="sheet" role="dialog" aria-label="Contract card" data-testid="contract-sheet" data-piece={c.id}>
        <div className="grab" />
        <div className="sh">
          <div style={s('flex:1;min-width:0')}>
            <div className="lbl" style={s('margin-bottom:3px')}>Contract card</div>
            <div style={s('font-size:18px;font-weight:700;overflow-wrap:anywhere')} data-role="sheet-title">{c.label}</div>
            <div style={s('margin-top:6px;display:flex;gap:8px;flex-wrap:wrap')}>{c.new ? <span className="chip new">new</span> : null}{c.external ? <span className="chip ext">external</span> : null}{c.kind ? <span className="chip">{c.kindLabel || c.kind}</span> : null}</div>
          </div>
          <button className="x" type="button" aria-label="Close contract card" data-testid="sheet-close" onClick={close}>×</button>
        </div>
        <div className="sb" data-role="piece-card">{rows}</div>
      </div>
    </>
  );
}

// ---- Spec ----
function SpecTab({ ps, up, v }) {
  const sp = v.spec;
  const all = (on) => up({ openSpec: new Set(on ? sp.sections.map((_, i) => String(i)) : []) });
  return (
    <>
      <div className="mono" style={s('display:flex;gap:8px;flex-wrap:wrap')}><span className={`chip ${v.header.status === 'approved' ? 'new' : 'amb'}`}>{v.header.status}</span><span className="chip">{`tier: ${v.header.tier}`}</span><span className="chip" data-role="words">{`${sp.words} words · needs ${sp.minWords}`}</span></div>
      <div style={s('font-size:17px;font-weight:700;line-height:1.3;margin:10px 0 4px')}>{sp.title || v.name}</div>
      {sp.intro ? <div style={s('font-size:13px;color:var(--body);margin-bottom:12px')}>{blocksOf(sp.intro).map((t, i) => <p key={i} style={s('margin:0 0 6px')}>{inline(t)}</p>)}</div> : null}
      <div style={s('display:flex;gap:8px;margin:12px 0 14px')}>
        <button className="btn ghost" type="button" style={s('min-height:44px;font-size:13px')} data-testid="spec-expand" onClick={() => all(true)}>Expand all</button>
        <button className="btn ghost" type="button" style={s('min-height:44px;font-size:13px')} data-testid="spec-collapse" onClick={() => all(false)}>Collapse all</button>
      </div>
      {sp.sections.map((sec, i) => (
        <details key={i} className="card" data-testid={`spec-sec-${i}`} data-waiting={sec.waiting ? 'true' : undefined} style={s(`margin-bottom:8px${sec.waiting ? ';border-color:#4a3a14' : ''}`)} open={ps.openSpec.has(String(i))}
          onToggle={(e) => { const o = e.currentTarget.open; if (o !== ps.openSpec.has(String(i))) up((p) => { const r = new Set(p.openSpec); if (o) r.add(String(i)); else r.delete(String(i)); return { openSpec: r }; }); }}>
          <summary style={s('display:flex;align-items:center;gap:10px;padding:0 14px;min-height:52px')}>
            <span style={s(`flex:1;font-weight:600;font-size:15px;color:${sec.waiting ? 'var(--amb)' : 'var(--tx)'};overflow-wrap:anywhere`)}>{sec.heading}</span>
            {sec.waiting ? <span className="chip amb" data-role="blocking">blocking</span> : null}<Chev />
          </summary>
          <div style={s('padding:12px 14px 14px;border-top:1px solid var(--bd)')}>
            {sec.waiting ? <p style={s('margin:0;font-size:14px;color:var(--amb)')}>Waiting on you: this section has no answer yet.</p>
              : blocksOf(sec.body).map((t, k) => <p key={k} style={s('margin:0 0 9px;font-size:14px;color:var(--body);overflow-wrap:anywhere')}>{inline(/^[-*]\s+/.test(t) ? t.replace(/^[-*]\s+/, '• ') : t)}</p>)}
          </div>
        </details>
      ))}
    </>
  );
}

// ---- Wrap-up ----
function WrapTab({ ps, up, v }) {
  const r = v.reviews || { suggested: [], run: [], menu: [] };
  if (v.approved) {
    const tk = v.tickets;
    return (
      <>
        <div className="card" style={s('padding:14px;background:var(--new);border-color:#2a5a47;margin-bottom:16px')} data-done="">
          <div className="mono" style={s('color:var(--accl);font-size:12px;margin-bottom:4px')}>DONE · approved, plan drafted</div>
          <div style={s('font-size:14px;color:var(--body)')}>The spec is approved. Report and tickets are ready below; close it when the build is done.</div>
        </div>
        <div className="lbl" style={s('margin-bottom:8px')}>Report downloads</div>
        {[['architecture.svg', 'Graph picture', 'SVG · the architecture'], ['stack.md', 'Tech stack', 'MD · what runs where and why'], ['build-prompt.md', 'Build prompt', 'MD · hand to the builder agent']].map(([f, t, sub], i) => (
          <a key={f} className="card" href={withSpec(`/api/report/${f}`)} download={f} data-testid={`download-${i}`} aria-label={`Download ${t}`} style={s('display:flex;align-items:center;gap:12px;padding:0 14px;min-height:64px;text-decoration:none;margin-bottom:8px')}>
            <span style={s('flex:1')}><span style={s('display:block;font-weight:600;color:var(--tx)')}>{t}</span><span className="mono" style={s('font-size:12px;color:var(--body)')}>{sub}</span></span>
            <span style={s('width:44px;height:44px;border:1px solid var(--acc);border-radius:10px;display:flex;align-items:center;justify-content:center;color:var(--acc);font-size:18px')}>↓</span>
          </a>
        ))}
        {tk ? (
          <>
            <div className="lbl" style={s('margin:18px 0 8px;display:flex;justify-content:space-between')}><span>Tickets under the epic</span><span>{String(tk.items.length)}</span></div>
            <div className="card" style={s('overflow:hidden')} data-testid="tickets">
              <div style={s('padding:12px 14px;display:flex;gap:10px;align-items:center')}><span className="chip new">epic</span><span style={s('font-weight:600;font-size:15px;overflow-wrap:anywhere')}>{tk.epic}</span></div>
              {tk.items.map((t, i) => <div key={i} data-testid={`ticket-${i + 1}`} style={s('display:flex;align-items:center;gap:10px;padding:8px 14px;min-height:52px;border-top:1px solid var(--bd)')}><span className="mono" style={s('font-size:12px;color:var(--body);flex:none;max-width:42%;overflow-wrap:anywhere')}>{t.id}</span><span style={s('flex:1;font-size:14px;color:var(--tx);overflow-wrap:anywhere')}>{t.title}</span></div>)}
            </div>
            <button className="btn ghost" type="button" style={s('margin:16px 0 8px;min-height:52px')} data-testid="close-spec" onClick={() => ps.act('/api/close', {})}>Close this spec</button>
            <div className="mono" style={s('font-size:12px;color:var(--body)')}>Closing locks its answers. Reopen it later as a new version.</div>
          </>
        ) : <div className="mono" style={s('font-size:12px;color:var(--body);margin-top:14px')}>No tickets were drafted for this spec.</div>}
      </>
    );
  }
  const cuts = v.cuts || [];
  const q = r.run.reduce((n, x) => n + x.questions, 0);
  return (
    <>
      <div className="lbl" style={s('margin-bottom:8px')}>Suggested reviews</div>
      {r.suggested.length ? r.suggested.map((x) => (
        <div key={x.kind} className="card" style={s('padding:14px;border-color:#4a3a14;margin-bottom:8px')} data-suggested={x.kind} data-testid="suggested">
          <div style={s('display:flex;gap:8px;align-items:center;margin-bottom:8px')}><span className="chip amb">suggested</span><span className="mono" style={s('font-size:12px;color:var(--body)')}>{x.label}</span></div>
          <div style={s('font-size:14px;color:var(--body);margin-bottom:12px')}>{x.reason}</div>
          <button className="btn ghost" type="button" style={s('min-height:48px;font-size:14px')} data-testid={`run-suggested-${x.kind}`} onClick={() => ps.act('/api/review', { kind: x.kind })}>{`Run it · ${x.label}`}</button>
        </div>
      )) : <div className="mono" style={s('font-size:12px;color:var(--body);margin-bottom:16px')}>no reviews suggested right now</div>}
      <div className="lbl" style={s('margin:12px 0 8px;display:flex;justify-content:space-between')}><span>Reviews run</span><span>{`${r.run.length} · ${plural(q, 'question')}`}</span></div>
      {r.run.map((x) => <div key={x.kind} className="card" data-testid={`review-${x.kind}`} style={s('display:flex;align-items:center;gap:10px;padding:0 14px;min-height:56px;margin-bottom:8px')}><span style={s('color:var(--acc)')}>✓</span><span style={s('flex:1;font-weight:600')}>{x.label}</span><span className="mono" style={s('font-size:12px;color:var(--body)')}>{`${x.questions} asked`}</span></div>)}
      <button className="btn ghost" type="button" style={s('margin:4px 0 18px;min-height:52px')} data-testid="review-menu-open" onClick={() => up({ menu: true, animate: true })}>+ Run a review</button>
      {cuts.length ? (
        <>
          <div className="lbl" style={s('margin-bottom:8px')}>What we could cut</div>
          {cuts.map((c) => (
            <div key={c.id} className="card" data-cut={c.id} style={s(`padding:14px;margin-bottom:8px${c.decision ? '' : ';border-color:#4a3a14'}`)}>
              <div style={s('font-size:14px;color:var(--tx);margin-bottom:4px;overflow-wrap:anywhere')}>{`Cut? ${c.what}`}</div><div style={s('font-size:13px;color:var(--body);overflow-wrap:anywhere')}>{c.why}</div>
              {c.decision
                ? <div className="mono" style={s('font-size:12px;color:var(--acc);margin-top:8px')} data-role="cut-decision">{c.decision === 'accept' || c.decision === 'accepted' ? 'accepted' : String(c.decision)}</div>
                : <div className="gr2">{['accept', 'reject'].map((d) => <button key={d} className={`btn${d === 'accept' ? '' : ' ghost'}`} type="button" data-cut-action={d} data-testid={`cut-${c.id}-${d}`} onClick={() => ps.act('/api/cut', { id: c.id, decision: d })}>{d === 'accept' ? 'Accept cut' : 'Reject cut'}</button>)}</div>}
            </div>
          ))}
        </>
      ) : null}
      <div className="lbl" style={s('margin-bottom:8px')}>{v.question ? 'Required questions still open' : 'All required questions answered'}</div>
      <div className="card" style={s(`padding:14px;${v.blockers.length || v.question ? 'border-color:#4a3a14' : ''}`)} data-role="blockers">
        <div style={s(`font-weight:600;margin-bottom:${v.blockers.length ? 8 : 0}px;color:var(--${v.blockers.length || v.question ? 'amb' : 'acc'})`)}>{v.question ? `${v.open.length} still to answer` : v.blockers.length ? 'Still blocking approval' : 'Nothing blocks approval'}</div>
        {v.blockers.map((b) => <div key={b} style={s('font-size:14px;color:var(--body);padding:6px 0;border-top:1px solid var(--bd)')}>{`· ${b}`}</div>)}
        {!v.blockers.length ? null : <div style={s('font-size:12px;color:var(--body);margin-top:10px')}>Approval is a human act: spec approve --by "&lt;name&gt;"</div>}
      </div>
      {ps.doneRefused && ps.doneRefused.length ? <div className="alert" role="alert" data-done-refused="">{`Not done yet: ${ps.doneRefused.join(' · ')}`}</div> : null}
      {ps.error ? <div className="alert" role="alert" data-error="">{ps.error}</div> : null}
    </>
  );
}

function MenuSheet({ ps, up, v }) {
  const r = v.reviews || { menu: [], run: [] };
  const ran = new Set(r.run.map((x) => x.kind));
  const close = () => up({ menu: false });
  return (
    <>
      <div className="scrim" data-role="scrim" onClick={close} />
      <div className="menu" role="dialog" aria-label="Run a review" data-testid="review-menu">
        <div className="grab" /><div className="lbl" style={s('margin-bottom:4px')}>Run a review</div>
        {r.menu.map((m) => <a key={m.kind} href="#" data-testid={`run-${m.kind}`} data-review={m.kind} onClick={(e) => { e.preventDefault(); up({ menu: false }); ps.act('/api/review', { kind: m.kind }); }}><span>{m.label}</span><span>{ran.has(m.kind) ? 'run again' : 'run'}</span></a>)}
        <a href="#" data-testid="review-menu-close" onClick={(e) => { e.preventDefault(); close(); }}><span>Close</span><span>×</span></a>
      </div>
    </>
  );
}

export function Phone() {
  const st = useStore(); const v = st.view;
  const [p, setP] = useState({ tab: 'ask', ask: 'now', picked: null, menu: false, selected: null, qid: null, custom: '', chat: '', pending: null, error: '', doneRefused: null, openSpec: new Set(['0']), openRound: new Set(), gv: loadGv(), openedAt: 0, focusChat: false, animate: false });
  const up = (patch) => setP((cur) => ({ ...cur, ...(typeof patch === 'function' ? patch(cur) : patch) }));
  // the option the page recommends is the highlighted one whenever a new question arrives
  const q = v && v.question;
  if (q && p.qid !== q.id) setP((cur) => ({ ...cur, qid: q.id, selected: q.recommended, custom: '' }));
  const ps = {
    ...p,
    act: async (path, body) => {
      try { up({ error: '' }); const r = await api(path, body); if (path === '/api/done') up({ doneRefused: r.doneRefused || null }); apply(r); } catch (e) { up({ error: e.message }); }
    },
    submit: () => { const cur = p; const vv = st.view; if (!vv || !vv.question) return; const input = cur.custom.trim() || cur.selected || vv.question.recommended; up({ custom: '' }); ps.act('/api/answer', { qid: vv.question.id, input }); },
  };
  // a sheet slides in: it is drawn closed first, then opened on the next frame
  const overlay = p.tab === 'graph' ? !!p.picked : p.tab === 'wrap' && p.menu;
  const [open, setOpen] = useState(false);
  useEffect(() => {
    if (!overlay) { setOpen(false); return undefined; }
    if (!p.animate) { setOpen(true); return undefined; }
    const id = requestAnimationFrame(() => requestAnimationFrame(() => setOpen(true)));
    return () => cancelAnimationFrame(id);
  }, [overlay]);
  useEffect(() => { document.body.style.overflow = overlay ? 'hidden' : ''; return () => { document.body.style.overflow = ''; }; }, [overlay]);
  useLayoutEffect(() => { window.scrollTo(0, 0); }, [p.tab, p.ask]);
  if (!v || st.closed || v.closed) return null;
  const bar = StickBar({ ps, v });
  const body = p.tab === 'ask' ? (p.ask === 'now' ? <AskNow ps={ps} up={up} v={v} /> : <AskRounds ps={ps} up={up} v={v} />) : p.tab === 'graph' ? <Graph ps={ps} up={up} v={v} /> : p.tab === 'spec' ? <SpecTab ps={ps} up={up} v={v} /> : <WrapTab ps={ps} up={up} v={v} />;
  return (
    <div className={`app${overlay && open ? ' open' : ''}`}>
      <Header ps={ps} up={up} v={v} live={st.live} />
      <main className={bar ? 'hasbar' : ''} data-testid={`${p.tab}-main`}>{body}</main>
      {bar}
      <Tabs ps={ps} up={up} v={v} />
      {p.tab === 'graph' ? <Sheet ps={ps} up={up} v={v} open={open} /> : p.tab === 'wrap' && p.menu ? <MenuSheet ps={ps} up={up} v={v} /> : null}
    </div>
  );
}
