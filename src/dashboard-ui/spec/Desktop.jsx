// The desktop page (spec 006 stage 3, spec 010): header, the question, the written spec and the architecture graph. From 1024px up it is the calm
// layout (three panes side by side, detail folded into drop-downs, tabs only for Log and Stack); under 1024px it is the older single-flow layout.
// The data-role / data-testid / aria-label attributes are the page's contract with its tests and with the people who script it: keep them.
import { Fragment, useEffect, useLayoutEffect, useRef, useSyncExternalStore } from 'react';
import { s, MONO } from './css.js';
import { Diagram, Legend } from './diagram.jsx';
import { subscribeAnim, getAnim, GLYPHS } from './converge.js';
import { act, api, apply, blocksOf, INLINE, plain, set, setIn, submit, useStore, withSpec } from './store.js';

const TABS = [['interview', 'Interview'], ['log', 'Log'], ['stack', 'Stack']];

// ---- the written spec's inline marks: **bold**, `code`, _italic_ ----
const partsOf = (text) => String(text).split(INLINE).filter(Boolean).map((p) => {
  if (p.startsWith('**')) return { k: 'strong', t: p.slice(2, -2) };
  if (p.startsWith('`')) return { k: 'code', t: p.slice(1, -1) };
  if (p.length > 2 && p.startsWith('_') && p.endsWith('_')) return { k: 'em', t: p.slice(1, -1) };
  return { k: 'text', t: p };
});
const inline = (text) => partsOf(text).map((p, i) => (p.k === 'strong' ? <strong key={i}>{p.t}</strong> : p.k === 'code' ? <code key={i} style={s(`font-family: ${MONO}; font-size: 13px`)}>{p.t}</code> : p.k === 'em' ? <em key={i}>{p.t}</em> : p.t));

const useAnim = () => useSyncExternalStore(subscribeAnim, getAnim);

// One paragraph of the written spec. New text decodes from glyphs into the real words while the animation runs (FR-675).
function Para({ text, fresh }) {
  const a = useAnim();
  const shown = plain(text) === text ? text : text.replace(/^[-*]\s+/, '• ');
  const full = partsOf(shown).map((p) => p.t).join('');
  const decoding = fresh && a.running;
  let content;
  if (decoding) {
    const k = Math.floor(full.length * a.decode);
    let line = full.slice(0, k);
    for (let i = k; i < full.length; i += 1) line += full[i] === ' ' ? ' ' : GLYPHS[(i * 7 + Math.floor(a.t * 60)) % GLYPHS.length];
    content = line;
  } else content = inline(shown);
  return <p data-decode={fresh ? (a.finished ? 'done' : 'pending') : undefined} data-full={fresh ? full : undefined} style={{ ...s('margin: 0; color: #B6BFCB'), ...(decoding && a.decode < 1 ? { fontFamily: MONO } : null) }}>{content}</p>;
}

const Bar = ({ label, text, color }) => (
  <div style={s('display: flex; align-items: center; gap: 10px; font-size: 13px')}>
    <span style={s(`width: 8px; height: 8px; border-radius: 50%; background: ${color}`)} />
    <span style={s(`font-weight: 600; color: ${color}`)}>{label}</span>
    {text ? <span style={s('color: #8B95A3')}>{text}</span> : null}
  </div>
);

// ---- header ----
function StakesSelect({ h, style }) {
  return (
    <select style={style} aria-label="what is at stake" data-role="stakes-select" value={h.stakes || ''} onChange={(e) => { if (e.target.value) act('/api/stakes', { level: e.target.value }); }}>
      {h.stakes ? null : <option value="">not answered yet</option>}
      {h.stakesChoices.map((c) => <option key={c.key} value={c.key}>{c.label}</option>)}
    </select>
  );
}

function CalmHeader({ st, v }) {
  const h = v.header;
  const pct = h.total ? Math.round((100 * h.answered) / h.total) : 0;
  const max = Number(h.maxUsd);
  const cpct = max ? Math.min(100, Math.round((100 * h.usd) / max)) : 0;
  const meter = (role, label, p, color) => (
    <div style={s('display: flex; flex-direction: column; gap: 6px; width: 170px')} data-role={role}>
      <span style={s('font-size: 12px; color: #9AA3B0')}>{label}</span>
      <div style={s('height: 4px; background: #262D37; border-radius: 2px')}><div style={s(`width: ${p}%; height: 4px; background: ${color}; border-radius: 2px`)} /></div>
    </div>
  );
  const r = v.reviews || { suggested: [], run: [], menu: [] };
  const ready = !v.question;
  return (
    <header style={s('display: flex; align-items: center; gap: 20px; padding: 0 32px; min-height: 64px; box-sizing: border-box; border-bottom: 1px solid #262D37; background: #0B0E12; font-family: Inter, system-ui, sans-serif; font-size: 13px; flex: none')} data-role="status">
      <div style={s('display: flex; flex-direction: column; gap: 3px; flex: 1; min-width: 0')}>
        <div style={s('display: flex; align-items: center; gap: 12px; min-width: 0')}>
          <h1 style={s('margin: 0; font-size: 18px; font-weight: 600; min-width: 0; white-space: nowrap; overflow: hidden; text-overflow: ellipsis')} title={v.spec.title || v.name}>{v.spec.title || v.name}</h1>
          <span style={s(`font-size: 12px; font-weight: 500; border-radius: 999px; padding: 2px 10px; border: 1px solid ${h.status === 'approved' ? '#2B5A49' : '#5A4423'}; color: ${h.status === 'approved' ? '#6FD3AE' : '#E3A73B'}`)} data-role="status-pill">{h.status}</span>
          <label style={s('color: #9AA3B0; font-size: 12px; display: flex; align-items: center; gap: 6px')} data-role="stakes">Stakes
            <StakesSelect h={h} style={s('background: #0B0E12; color: #E6EAF0; border: 1px solid #262D37; border-radius: 6px; font: inherit; font-size: 12px; padding: 2px 4px')} />
          </label>
        </div>
        <div style={s('display: flex; gap: 14px; font-size: 12px; color: #8B95A3; min-width: 0; white-space: nowrap')}>
          <span style={s(`font-family: ${MONO}; overflow: hidden; text-overflow: ellipsis; min-width: 0; flex: 0 1 auto`)} title={`specs/${v.name}`}>{`specs/${v.name}`}</span>
          <span style={s('overflow: hidden; text-overflow: ellipsis; min-width: 0; flex: 0 1 auto')} title={`floor ${h.floor}${h.floorWhy ? `, ${h.floorWhy}` : ''}`}>{`${h.tier} tier`}</span>
          <span>{`${h.mode} mode`}</span>
          <span>{`stack rounds ${h.stackRounds}`}</span>
        </div>
      </div>
      {meter('meter-progress', `${h.answered} of ${h.total} answered`, pct, '#6FD3AE')}
      {meter('meter-cost', `Model spend $${h.usd.toFixed(2)} of $${max.toFixed(2)}`, cpct, '#9AA3B0')}
      <span style={s(`font-size: 12px; color: ${st.live ? '#6FD3AE' : '#E3A73B'}`)} data-role="live">{st.live ? '● live' : '● reconnecting'}</span>
      <details style={s('position: relative')} data-role="review-dropdown" open={st.menu} onToggle={(e) => set({ menu: e.currentTarget.open })}>
        <summary style={s('list-style: none; cursor: pointer; height: 36px; padding: 0 14px; border: 1px solid #2F3743; border-radius: 8px; display: flex; align-items: center; gap: 8px; font-size: 13px; font-weight: 500; box-sizing: border-box')} data-role="review-summary">
          Ask for a review{r.suggested.length ? <span style={s('color: #E3A73B; font-size: 12px')}>{`${r.suggested.length} suggested`}</span> : null}<span style={s('color: #9AA3B0')}>▾</span>
        </summary>
        <div style={s('position: absolute; right: 0; top: 44px; width: 380px; z-index: 5; background: #151A21; border: 1px solid #2F3743; border-radius: 10px; padding: 14px; box-shadow: 0 12px 32px rgba(0,0,0,0.45)')}><ReviewsBlock st={st} v={v} inMenu /></div>
      </details>
      {v.approved
        ? <span style={s('font-size: 13px; font-weight: 600; color: #6FD3AE')} data-done="">Approved, plan drafted</span>
        : <button style={s(`height: 36px; padding: 0 16px; border-radius: 8px; font: 600 13px Inter, system-ui, sans-serif; cursor: pointer; border: ${ready ? '0' : '1px solid #2F3743'}; background: ${ready ? '#6FD3AE' : 'transparent'}; color: ${ready ? '#0B0E12' : '#E6EAF0'}`)} type="button" data-action="done" onClick={() => act('/api/done', {})}>Done</button>}
    </header>
  );
}

function PlainHeader({ st, v }) {
  const h = v.header;
  return (
    <header style={s(`display: flex; flex-wrap: wrap; align-items: center; justify-content: space-between; gap: 12px; padding: 12px 20px; border-bottom: 1px solid #262D37; background: #0B0E12; font-family: ${MONO}; font-size: 13px`)} data-role="status">
      <div style={s('display: flex; flex-wrap: wrap; align-items: center; gap: 16px')}>
        <span style={s('font-weight: 700; color: #6FD3AE')}>$ spec</span>
        <span style={s('color: #8B95A3')}>{`specs/${v.name}`}</span>
        <span style={s(`color: ${h.status === 'approved' ? '#6FD3AE' : '#E3A73B'}`)}>{`● ${h.status}`}</span>
        <span style={s('color: #8B95A3')}>{`tier: ${h.tier} (floor: ${h.floor}${h.floorWhy ? `, ${h.floorWhy}` : ''})`}</span>
        <span style={s('color: #8B95A3')}>{`mode: ${h.mode}`}</span>
        <label style={s('color: #8B95A3')} data-role="stakes">{'stakes: '}
          <StakesSelect h={h} style={s(`background: #0B0E12; color: #E6EAF0; border: 1px solid #262D37; font-family: ${MONO}; font-size: 13px`)} />
        </label>
      </div>
      <div style={s('display: flex; flex-wrap: wrap; align-items: center; gap: 16px; color: #8B95A3')}>
        <span>{`${h.answered}/${h.total} answered`}</span>
        <span>{`stack rounds: ${h.stackRounds}`}</span>
        <span>{`model: $${h.usd.toFixed(2)} / $${Number(h.maxUsd).toFixed(2)}`}</span>
        <span style={s(`color: ${st.live ? '#6FD3AE' : '#E3A73B'}`)} data-role="live">{st.live ? '● live' : '● reconnecting'}</span>
      </div>
    </header>
  );
}

// ---- reviews + the Done button (FR-726..729): suggestions with reasons, a menu, one pass each ----
function ReviewsBlock({ st, v, inMenu }) {
  const r = v.reviews || { suggested: [], run: [], menu: [] };
  const btn = (label, onClick, attrs = {}, strong = false) => (
    <button style={s(`font-family: ${MONO}; font-size: 12px; padding: 8px 12px; border-radius: 8px; border: ${strong ? '0' : '1px solid #262D37'}; background: ${strong ? '#6FD3AE' : 'transparent'}; color: ${strong ? '#0B0E12' : '#E6EAF0'}; font-weight: ${strong ? 700 : 400}; cursor: pointer; min-height: 36px`)} type="button" {...attrs} onClick={onClick}>{label}</button>
  );
  const run = (kind) => act('/api/review', { kind });
  return (
    <div style={s(inMenu ? 'display: flex; flex-direction: column; gap: 10px' : 'display: flex; flex-direction: column; gap: 8px; border-bottom: 1px solid #262D37; padding-bottom: 16px')} data-role="reviews">
      {inMenu ? null : <div style={s(`font-family: ${MONO}; font-size: 12px; color: #8B95A3; letter-spacing: 0.04em`)}>REVIEWS</div>}
      {r.suggested.length ? r.suggested.map((x) => (
        <div key={x.kind} style={s('display: flex; gap: 10px; align-items: center')} data-suggested={x.kind}>
          <div style={s('flex: 1; font-size: 13px; line-height: 1.45')}><span style={s(`font-family: ${MONO}; color: #6FD3AE`)}>{`suggested · ${x.label}`}</span>{` ${x.reason}`}</div>
          {btn('run', () => run(x.kind))}
        </div>
      )) : <div style={s(`font-family: ${MONO}; font-size: 12px; color: #8B95A3`)}>no reviews suggested right now</div>}
      <div style={s('display: flex; flex-wrap: wrap; gap: 6px')} data-role="review-menu">{r.menu.map((m) => <Fragment key={m.kind}>{btn(m.label, () => run(m.kind), { 'data-review': m.kind })}</Fragment>)}</div>
      {r.run.length ? <div style={s(`font-family: ${MONO}; font-size: 12px; color: #8B95A3`)}>{`run: ${r.run.map((x) => `${x.label} (${x.questions} q)`).join(', ')}`}</div> : null}
      {inMenu ? null : (
        <>
          {!v.approved && st.doneRefused && st.doneRefused.length ? <div style={s(`font-family: ${MONO}; font-size: 12px; line-height: 1.5; color: #E3A73B`)} role="alert" data-done-refused="">{`Not done yet: ${st.doneRefused.join(' · ')}`}</div> : null}
          <div style={s('display: flex; justify-content: flex-end')}>
            {v.approved ? <span style={s(`font-family: ${MONO}; font-size: 12px; color: #6FD3AE`)} data-done="">DONE · approved, plan drafted</span> : btn('Done', () => act('/api/done', {}), { 'data-action': 'done' }, true)}
          </div>
        </>
      )}
    </div>
  );
}

// ---- the session chat (FR-719, Eric 2026-12-16: at the top, a real chat) ----
function ChatBlock({ st, v, inDrop }) {
  const who = (m) => (m.from === 'spec-model' ? 'spec model' : m.from === 'agent' ? 'lead agent' : (m.who || 'you'));
  const mine = (m) => m.from === 'human';
  const bubble = (m, faded, key) => (
    <div key={key} style={s(`display: flex; flex-direction: column; align-items: ${mine(m) ? 'flex-end' : 'flex-start'}; gap: 3px; opacity: ${faded ? 0.6 : 1}`)}>
      <span style={s(`font-family: ${MONO}; font-size: 11px; color: ${m.from === 'spec-model' ? '#6FD3AE' : m.from === 'agent' ? '#E3A73B' : '#8B95A3'}`)}>{who(m)}</span>
      <div style={s(`max-width: 88%; padding: 9px 12px; border-radius: 10px; font-size: 14px; line-height: 1.5; white-space: pre-wrap; overflow-wrap: anywhere; background: ${mine(m) ? '#1B2430' : m.from === 'agent' ? '#2A2115' : '#12251F'}; border: 1px solid #262D37`)}>{m.text}</div>
    </div>
  );
  const msgs = (v.chat || []).map((m, i) => bubble(m, false, `m${i}`));
  if (st.pending) msgs.push(bubble({ from: 'human', who: v.header.human, text: st.pending }, true, 'pending'), <div key="thinking" style={s(`font-family: ${MONO}; font-size: 12px; color: #6FD3AE`)} data-thinking="">spec model is thinking…</div>);
  if (!msgs.length) msgs.push(<div key="empty" style={s(`font-family: ${MONO}; font-size: 12px; color: #8B95A3`)}>Talk to the spec model: ask why a piece is there, correct it, or add something.</div>);
  const input = useRef(null); const log = useRef(null);
  useEffect(() => { if (log.current) log.current.scrollTop = log.current.scrollHeight; });
  useEffect(() => { if (!st.pending && st.focusChat) { set({ focusChat: false }); if (input.current) input.current.focus(); } });
  const sendChat = async () => {
    const t = st.chat.trim(); if (!t || st.pending) return;
    set({ chat: '', pending: t });
    try { set({ error: '' }); const view = await api('/api/chat', { text: t }); set({ pending: null, focusChat: true }); apply(view); } catch (e) { set({ pending: null, chat: t, error: e.message }); }
  };
  return (
    <div style={s(inDrop ? 'display: flex; flex-direction: column; gap: 10px; padding: 4px 0 8px' : 'display: flex; flex-direction: column; gap: 10px; border-bottom: 1px solid #262D37; padding-bottom: 16px')} data-role="chat">
      {inDrop ? null : <div style={s(`font-family: ${MONO}; font-size: 12px; color: #8B95A3; letter-spacing: 0.04em`)}>SESSION CHAT</div>}
      <div ref={log} style={s('display: flex; flex-direction: column; gap: 10px; max-height: 46vh; min-height: 120px; overflow-y: auto; padding: 4px 2px')} data-role="chat-log" aria-live="polite">{msgs}</div>
      <div style={s('display: flex; gap: 8px; align-items: flex-end')}>
        <textarea ref={input} style={s('font-family: inherit; font-size: 14px; padding: 10px 12px; border-radius: 8px; border: 1px solid #262D37; background: #0B0E12; color: #E6EAF0; min-height: 44px; max-height: 140px; resize: vertical; box-sizing: border-box; flex: 1; min-width: 0')} id="chat" rows={2} placeholder="message the spec model… (Enter sends, Shift+Enter new line)" autoComplete="off" disabled={!!st.pending}
          value={st.chat} onChange={(e) => set({ chat: e.target.value })} onKeyDown={(e) => { if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); sendChat(); } }} />
        <button style={s(`font-family: ${MONO}; font-size: 13px; font-weight: 700; padding: 11px 16px; border-radius: 8px; border: 0; background: #6FD3AE; color: #0B0E12; cursor: pointer; min-height: 44px; align-self: flex-end`)} type="button" data-action="chat" disabled={!!st.pending} onClick={sendChat}>send</button>
      </div>
    </div>
  );
}

// ---- the log: one quiet line per round; the full answer and reason open on tap (FR-734) ----
function LogBlock({ v }) {
  return (
    <div style={s(`margin-top: 8px; border-top: 1px solid #262D37; padding-top: 14px; display: flex; flex-direction: column; gap: 8px; font-family: ${MONO}; font-size: 12px; line-height: 1.5`)} data-role="log">
      <div style={s('color: #8B95A3')}>answer log</div>
      {v.answerLog.map((l, i) => ({ l, n: i + 1 })).slice(-12).map(({ l, n }) => (
        <details key={n} data-round={n}>
          <summary style={s('cursor: pointer; list-style-position: inside; white-space: nowrap; overflow: hidden; text-overflow: ellipsis')}>{`Round ${n} answered · `}<span style={s(`color: ${l.by === 'agent' ? '#6FD3AE' : '#E6EAF0'}`)}>{l.by}</span></summary>
          <div style={s('padding: 4px 0 2px 14px; color: #E6EAF0; white-space: normal')}>{`${l.qid} → ${l.choice}`}{l.because ? <div style={s('color: #8B95A3')}>{`because ${l.because}`}</div> : null}</div>
        </details>
      ))}
      <div data-role="report"><span style={s('color: #8B95A3')}>report </span>
        {[['architecture.svg', 'graph'], ['stack.md', 'stack'], ['build-prompt.md', 'build prompt']].map(([f, t], i) => <span key={f}>{i ? ' · ' : ''}<a style={s('color: #6FD3AE')} href={withSpec(`/api/report/${f}`)} download={f}>{t}</a></span>)}
      </div>
      {v.approved && v.tickets ? <button style={s(`font-family: ${MONO}; font-size: 13px; padding: 11px 16px; border-radius: 8px; border: 1px solid #262D37; background: transparent; color: #E6EAF0; cursor: pointer; min-height: 44px; align-self: flex-start`)} data-testid="close-spec" title="Lock its answers; reopen it later as a new version" onClick={() => act('/api/close', {})}>Close this spec</button> : null}
      {v.open.length ? <div><span style={s('color: #E3A73B')}>open</span>{` ${v.open.slice(0, 8).join(', ')}${v.open.length > 8 ? ` +${v.open.length - 8}` : ''}`}</div> : null}
    </div>
  );
}

// ---- the question ----
function Option({ st, q, o, cm }) {
  const rec = o.key === q.recommended;
  const sel = st.selected === o.key;
  const border = rec ? '#6FD3AE' : (sel ? '#8B95A3' : '#262D37');
  return (
    <button style={s(`text-align: left; display: flex; gap: 12px; padding: 12px 14px; border-radius: 8px; border: 1px solid ${border}; background: ${rec ? '#12251F' : '#151A21'}; font: inherit; color: inherit; cursor: pointer; min-height: 44px`)}
      type="button" data-option={o.key} data-recommended={rec ? 'true' : 'false'} data-selected={sel ? 'true' : 'false'} aria-pressed={sel ? 'true' : 'false'} onClick={() => set({ selected: o.key, custom: '' })}>
      <span style={s(`font-family: ${MONO}; color: ${rec ? '#6FD3AE' : '#8B95A3'}`)}>{o.key}</span>
      {rec
        ? <span style={s('display: flex; flex-direction: column; gap: 6px')}><span style={s('font-size: 14px; line-height: 1.45')}>{o.text}</span><span style={s(`${cm ? '' : `font-family: ${MONO}; `}font-size: ${cm ? 13 : 12}px; line-height: 1.45; color: #6FD3AE`)}>{`recommended: ${q.reason}`}</span></span>
        : <span style={s('font-size: 14px; line-height: 1.45')}>{o.text}</span>}
    </button>
  );
}

function Cuts({ v, mono }) {
  return (v.cuts || []).filter((c) => !c.decision).map((c) => (
    <div key={c.id} style={s(`${mono ? `font-family: ${MONO}; font-size: 12px` : 'font-size: 13px'}; line-height: 1.5; display: flex; flex-wrap: wrap; gap: 8px; align-items: center`)} data-cut={c.id}>
      <span style={s('color: #E6EAF0')}>{`Cut? ${c.what} (${c.why})`}</span>
      {['accept', 'reject'].map((d) => <button key={d} style={s(mono ? `font-family: ${MONO}; font-size: 12px` : 'font: inherit; font-size: 12px')} data-cut-action={d} onClick={() => act('/api/cut', { id: c.id, decision: d })}>{d}</button>)}
    </div>
  ));
}

function CalmAnswer({ st, v }) {
  const q = v.question;
  return (
    <section style={s('display: flex; flex-direction: column; gap: 20px; padding-right: 4px')} aria-label="Questions">
      <details className="dd" data-role="chat-dropdown" style={s('background: #11161C; border: 1px solid #262D37; border-radius: 12px; padding: 10px 16px 12px')} open={st.open.has('chat')} onToggle={(e) => setIn('open', 'chat', e.currentTarget.open)}>
        <summary style={s('font-size: 15px; color: #E6EAF0')}>Chat with the spec model{v.chat && v.chat.length ? <span style={s('color: #8B95A3; font-weight: 400')}>{`${v.chat.length} message${v.chat.length === 1 ? '' : 's'}`}</span> : null}</summary>
        <ChatBlock st={st} v={v} inDrop />
      </details>
      <div style={s('background: #151A21; border: 1px solid #262D37; border-radius: 12px; padding: 20px 24px; flex: none; display: flex; flex-direction: column; gap: 16px')} data-role="question-card">
        {q ? (
          <>
            <div style={s('color: #E3A73B')} data-needs-you=""><Bar label="Needs you" text={`${q.id} · question ${q.index} of ${q.total}`} color="#E3A73B" /></div>
            <h2 style={s('margin: 0; font-size: 22px; line-height: 1.3; font-weight: 600')}>{q.prompt}</h2>
            {q.generic ? <div style={s('font-size: 12px; color: #8B95A3')} data-generic="">{v.hasModel === false ? '(generic options: no model configured)' : '(generic options)'}</div> : null}
            <div style={s('display: flex; flex-direction: column; gap: 10px; flex: 1 1 0; min-height: 130px; overflow-y: auto; padding: 2px')} data-role="options">{q.options.map((o) => <Option key={o.key} st={st} q={q} o={o} cm />)}</div>
            <input style={s('font-family: inherit; font-size: 14px; padding: 11px 12px; border-radius: 8px; border: 1px dashed #2F3743; background: #0B0E12; color: #E6EAF0; min-height: 44px; box-sizing: border-box')} id="custom" type="text" placeholder="Something else…" autoComplete="off" aria-label="custom answer (free text, or A+C)"
              value={st.custom} onChange={(e) => set({ custom: e.target.value })} onKeyDown={(e) => { if (e.key === 'Enter') submit(); }} />
            <div style={s('display: flex; align-items: center; gap: 8px')}>
              {[['Answer', 'answer', true, submit], ['Skip', 'skip', false, () => act('/api/skip', { qid: q.id })], ['Undo last', 'undo', false, () => act('/api/undo', {})]].map(([label, action, strong, fn]) => (
                <button key={action} style={s(`font: ${strong ? 600 : 500} 14px Inter, system-ui, sans-serif; height: 44px; padding: 0 ${strong ? 22 : 16}px; border-radius: 8px; border: 0; background: ${strong ? '#6FD3AE' : 'transparent'}; color: ${strong ? '#0B0E12' : '#9AA3B0'}; cursor: pointer`)} type="button" data-action={action} onClick={fn}>{label}</button>
              ))}
            </div>
          </>
        ) : (
          <>
            <div data-done=""><Bar label="All required questions answered" text="" color="#6FD3AE" /></div>
            <h2 style={s('margin: 0; font-size: 22px; line-height: 1.3; font-weight: 600')}>{v.blockers.length ? 'Still blocking approval' : 'Nothing blocks approval'}</h2>
            {v.blockers.map((x) => <div key={x} style={s('font-size: 13px; line-height: 1.5; color: #E3A73B')}>{`- ${x}`}</div>)}
            <Cuts v={v} />
            <div style={s('font-size: 13px; color: #8B95A3')}>{v.blockers.length ? '' : 'Approval is a human act: spec approve --by "<name>"'}</div>
          </>
        )}
        {!v.approved && st.doneRefused && st.doneRefused.length ? <div style={s('font-size: 13px; line-height: 1.5; color: #E3A73B')} role="alert" data-done-refused="">{`Not done yet: ${st.doneRefused.join(' · ')}`}</div> : null}
        {st.error ? <div style={s('font-size: 13px; color: #E3A73B')} role="alert" data-error="">{st.error}</div> : null}
      </div>
      {v.answerLog.length ? (
        <div style={s('display: flex; flex-direction: column; gap: 8px')} data-role="recent">
          <div style={s('display: flex; justify-content: space-between; align-items: baseline')}>
            <h3 style={s('margin: 0; font-size: 13px; font-weight: 600; color: #9AA3B0')}>Recent answers</h3>
            <a style={s('font-size: 13px')} href="#log" data-role="to-log" onClick={(e) => { e.preventDefault(); set({ tab: 'log' }); }}>{`All ${v.answerLog.length} in Log`}</a>
          </div>
          {v.answerLog.map((l, i) => ({ l, n: i + 1 })).slice(-3).reverse().map(({ l, n }) => (
            <div key={n} style={s('display: flex; gap: 12px; font-size: 14px')}>
              <span style={s('color: #8B95A3; width: 28px; flex: none')}>{String(n)}</span>
              <span style={s('flex: 1; overflow-wrap: anywhere')}>{`${l.qid} → ${l.choice}`}</span>
              <span style={s(`color: ${l.by === 'agent' ? '#6FD3AE' : '#9AA3B0'}`)}>{l.by}</span>
            </div>
          ))}
        </div>
      ) : null}
    </section>
  );
}

function PlainAnswer({ st, v }) {
  const q = v.question;
  return (
    <section style={s('flex: 1 1 380px; max-width: 520px; min-width: 0; background: #0E1116; padding: 20px; display: flex; flex-direction: column; gap: 16px')} aria-label="Questions">
      <ChatBlock st={st} v={v} />
      <ReviewsBlock st={st} v={v} />
      {q ? (
        <>
          <div style={s(`font-family: ${MONO}; font-size: 12px; color: #E3A73B; letter-spacing: 0.04em`)} data-needs-you="">{`NEEDS YOU · ${q.id} · ${q.index}/${q.total}`}</div>
          <h1 style={s('margin: 0; font-size: 19px; line-height: 1.35; font-weight: 600')}>{q.prompt}</h1>
          {q.generic ? <div style={s(`font-family: ${MONO}; font-size: 12px; color: #8B95A3`)} data-generic="">{v.hasModel === false ? '(generic options: no model configured)' : '(generic options)'}</div> : null}
          {q.options.map((o) => <Option key={o.key} st={st} q={q} o={o} cm={false} />)}
          <div style={s('display: flex; flex-direction: column; gap: 6px')}>
            <label style={s(`font-family: ${MONO}; font-size: 12px; color: #8B95A3`)} htmlFor="custom">D · custom (free text, or A+C)</label>
            <input style={s(`font-family: ${MONO}; font-size: 13px; padding: 11px 12px; border-radius: 8px; border: 1px solid #262D37; background: #0B0E12; color: #E6EAF0; min-height: 44px; box-sizing: border-box`)} id="custom" type="text" placeholder="answer…" autoComplete="off"
              value={st.custom} onChange={(e) => set({ custom: e.target.value })} onKeyDown={(e) => { if (e.key === 'Enter') submit(); }} />
          </div>
          <div style={s('display: flex; gap: 8px; flex-wrap: wrap')}>
            <button style={s(`font-family: ${MONO}; font-size: 13px; font-weight: 700; padding: 11px 16px; border-radius: 8px; border: 0; background: #6FD3AE; color: #0B0E12; cursor: pointer; min-height: 44px`)} type="button" data-action="answer" onClick={submit}>answer ⏎</button>
            <button style={s(`font-family: ${MONO}; font-size: 13px; padding: 11px 16px; border-radius: 8px; border: 1px solid #262D37; background: transparent; color: #E6EAF0; cursor: pointer; min-height: 44px`)} type="button" data-action="skip" onClick={() => act('/api/skip', { qid: q.id })}>skip</button>
            <button style={s(`font-family: ${MONO}; font-size: 13px; padding: 11px 16px; border-radius: 8px; border: 1px solid #262D37; background: transparent; color: #E6EAF0; cursor: pointer; min-height: 44px`)} type="button" data-action="undo" onClick={() => act('/api/undo', {})}>undo</button>
          </div>
        </>
      ) : (
        <>
          <div style={s(`font-family: ${MONO}; font-size: 12px; color: #6FD3AE; letter-spacing: 0.04em`)} data-done="">ALL REQUIRED QUESTIONS ANSWERED</div>
          <h1 style={s('margin: 0; font-size: 19px; line-height: 1.35; font-weight: 600')}>{v.blockers.length ? 'Still blocking approval' : 'Nothing blocks approval'}</h1>
          {v.blockers.map((x) => <div key={x} style={s(`font-family: ${MONO}; font-size: 12px; line-height: 1.5; color: #E3A73B`)}>{`- ${x}`}</div>)}
          <Cuts v={v} mono />
          <div style={s(`font-family: ${MONO}; font-size: 12px; color: #8B95A3`)}>{v.blockers.length ? '' : 'Approval is a human act: spec approve --by "<name>"'}</div>
        </>
      )}
      {st.error ? <div style={s(`font-family: ${MONO}; font-size: 12px; color: #E3A73B`)} role="alert" data-error="">{st.error}</div> : null}
      <LogBlock v={v} />
    </section>
  );
}

// ---- the stack table ----
function StackTable({ v, cm }) {
  const col = 'display: grid; grid-template-columns: 1.1fr 1.4fr 1fr 0.9fr; gap: 12px; padding: 10px 14px';
  const rows = v.stack.rows;
  return (
    <div style={s('border: 1px solid #262D37; border-radius: 10px; overflow-x: auto')}>
      <div style={s(`min-width: 520px; font-family: ${cm ? 'inherit' : MONO}; font-size: ${cm ? 13 : 12}px; line-height: 1.5`)} data-role="stack-table">
        <div style={s(`${col}; color: #8B95A3; border-bottom: 1px solid #262D37`)}>{['component', 'chosen', 'why', 'challenge'].map((t) => <span key={t}>{t}</span>)}</div>
        {rows.map((r, i) => (
          <div key={r.component} style={s(`${col}${i < rows.length - 1 ? '; border-bottom: 1px solid #1B2129' : ''}`)} data-row={r.component}>
            <span>{r.component}</span><span>{r.chosen}</span><span style={s('color: #8B95A3')}>{r.why}</span>
            <span style={s(`color: ${r.challenge === 'passed' ? '#6FD3AE' : '#E3A73B'}`)}>{r.challenge}</span>
          </div>
        ))}
      </div>
    </div>
  );
}

// ---- the graph ----
function PieceCard({ st, v, pk, cm }) {
  const row = (k, val) => (val && (!Array.isArray(val) || val.length) ? <div key={k}><span style={s('color: #8B95A3')}>{`${k} `}</span>{Array.isArray(val) ? val.join('; ') : val}</div> : null);
  const cd = pk.card;
  const more = [row('tech stack', pk.tech && pk.tech !== '[to choose]' ? pk.tech : null), row('runs on', pk.where), row('why', pk.why), row('alternative', pk.alternative)].filter(Boolean);
  const k = `more:${pk.id}`;
  return (
    <div style={s(`padding: 12px 14px; border-top: 1px solid #262D37; font-family: ${MONO}; font-size: 12px; line-height: 1.55; color: #E6EAF0; display: flex; flex-direction: column; gap: 4px`)} data-role="piece-card" data-piece={pk.id}>
      <div style={s('color: #6FD3AE; font-weight: 700')} data-role="sheet-title">{pk.label}</div>
      {cd ? [row('does', cd.does), row('in', cd.inputs), row('out', cd.outputs), row('called by', cd.calledBy), row('keeps', cd.keeps), row('choices', cd.choices)] : <div style={s('color: #8B95A3')}>no card yet: spec cards drafts one for every box</div>}
      {pk.kind ? (
        <div style={s('display: flex; align-items: center; gap: 8px')} data-role="kind-row">
          <span style={s('color: #8B95A3')}>kind</span>
          <select style={s('background: #151A21; color: #E6EAF0; border: 1px solid #2F3743; border-radius: 4px; font: inherit; padding: 2px 4px')} data-role="kind-select" aria-label={`kind of ${pk.label}`} value={pk.kind} onChange={(e) => act('/api/kind', { id: pk.id, kind: e.target.value })}>
            {(v.kinds || []).map((kd) => <option key={kd.kind} value={kd.kind}>{kd.label}</option>)}
          </select>
          <span style={s('color: #8B95A3')}>{`${pk.open || 0} open question${pk.open === 1 ? '' : 's'}; changing the kind asks the checklist again`}</span>
        </div>
      ) : null}
      {!cm ? more : (more.length ? (
        <details className="dd" style={s('margin-top: 4px')} data-role="piece-more" open={st.open.has(k)} onToggle={(e) => setIn('open', k, e.currentTarget.open)}>
          <summary>Build details</summary>
          <div style={s('display: flex; flex-direction: column; gap: 4px')}>{more}</div>
        </details>
      ) : null)}
    </div>
  );
}

function GraphSection({ st, v, cm }) {
  const a = v.arch;
  const added = a.components.filter((c) => c.new);
  const boxRef = useRef(null);
  const innerRef = useRef(null);
  // Calm: the graph pane is narrower than a wide diagram, so the picture shrinks to the pane (never grows) instead of scrolling sideways.
  const fit = () => {
    if (!cm) return;
    const inner = innerRef.current; if (!inner) return;
    inner.style.zoom = '';
    const box = inner.parentElement; const w = parseFloat(inner.style.width) || inner.offsetWidth;
    const room = box.clientWidth - 16;
    if (w > 0 && room > 0 && w > room) inner.style.zoom = String(Math.max(0.5, room / w));
  };
  useLayoutEffect(fit);
  useEffect(() => { addEventListener('resize', fit); return () => removeEventListener('resize', fit); });
  const pk = st.picked && a.components.find((x) => x.id === st.picked);
  const legend = <Legend />;
  return (
    <section style={s(cm ? 'display: flex; flex-direction: column; gap: 14px; padding-right: 4px' : 'flex: 999 1 600px; min-width: 0; background: #0E1116; padding: 20px; display: flex; flex-direction: column; gap: 16px')} aria-label={cm ? 'Shape graph' : 'Architecture and stack'}>
      <div style={s(`display: flex; justify-content: space-between; flex-wrap: wrap; gap: 8px; font-family: ${MONO}; font-size: 12px`)}>
        <span style={s(cm ? 'color: #9AA3B0; font-family: inherit; font-size: 14px; font-weight: 600' : 'color: #8B95A3')}>{cm ? 'Architecture so far' : 'architecture · rebuilt on every answer'}</span>
        <span style={s('color: #6FD3AE')} data-role="added">{added.length ? added.map((c) => `+ ${c.label}${c.addedBy ? ` added by ${c.addedBy}` : ''}`).join(' · ') : ''}</span>
      </div>
      {/* T-769: a graph drawn before shapes existed has boxes with no kind; one press asks the model once for all of them. */}
      {a.missingKinds > 0 && !v.closed ? (
        <div style={s(`display: flex; align-items: center; gap: 10px; font-family: ${MONO}; font-size: 12px; color: #8B95A3`)} data-role="add-shapes-row">
          <button style={s(`font-family: ${MONO}; font-size: 12px; padding: 8px 12px; border-radius: 8px; border: 1px solid #262D37; background: transparent; color: #E6EAF0; cursor: pointer; min-height: 36px`)} type="button" data-role="add-shapes" onClick={() => act('/api/kinds', {})}>Add shapes</button>
          <span>{`${a.missingKinds} box${a.missingKinds === 1 ? '' : 'es'} with no kind: one model call picks them; the boxes and links stay as they are`}</span>
        </div>
      ) : null}
      <div ref={boxRef} style={s('overflow-x: auto; border: 1px solid #262D37; border-radius: 10px; background: #0B0E12')}>
        {!a.components.length
          ? <div style={s(`padding: 28px 20px; font-family: ${MONO}; font-size: 13px; color: #8B95A3; text-align: center`)} data-role="arch-empty">{a.note || 'no components yet'}</div>
          : <><Diagram a={a} prefix="dc-arrow-" animated innerRef={innerRef} onPick={(c) => set({ picked: st.picked === c.id ? null : c.id })} />{cm ? null : legend}</>}
        {pk ? <PieceCard st={st} v={v} pk={pk} cm={cm} /> : null}
        {a.note && a.components.length ? <div style={s(`padding: 10px 14px; border-top: 1px solid #262D37; font-family: ${MONO}; font-size: 12px; color: #E3A73B`)} data-role="arch-note">{a.note}</div> : null}
      </div>
      {cm && a.components.length ? legend : null}
      {cm ? null : <StackTable v={v} cm={false} />}
    </section>
  );
}

// ---- the written spec ----
function SpecSection({ st, v, cm }) {
  const sp = v.spec;
  const fresh = (t) => st.fresh && !st.fresh.has(plain(t));
  const body = (
    <>
      <div style={s(`display: flex; justify-content: space-between; flex-wrap: wrap; gap: 8px; ${cm ? 'font-size: 14px; font-weight: 600; color: #9AA3B0' : `font-family: ${MONO}; font-size: 12px; color: #8B95A3`}`)}>
        <span>{cm ? 'Written spec' : 'spec.md'}</span>
        <span style={s(cm ? 'font-size: 12px; font-weight: 400; color: #8B95A3' : '')} data-role="words">{`${sp.words} words · ${v.header.tier} needs ${sp.minWords}`}</span>
      </div>
      {cm ? null : <h2 style={s('margin: 0; font-size: 20px; font-weight: 600')}>{sp.title || v.name}</h2>}
      {sp.intro ? blocksOf(sp.intro).map((t, i) => <Para key={`i${i}`} text={t} fresh={fresh(t)} />) : null}
      {cm ? sp.sections.map((sec) => {
        const key = `spec:${sec.heading}`;
        if (sec.waiting) return <div key={key} style={s('display: flex; align-items: center; gap: 10px; min-height: 36px; font-size: 13px; font-weight: 600; color: #E3A73B')} data-waiting="" data-role="spec-section">{`${sec.heading} · waiting on you`}</div>;
        return (
          <details key={key} className="dd" style={s('border-top: 1px solid #262D37; padding: 2px 0 8px')} data-role="spec-section" data-heading={sec.heading} open={st.open.has(key)} onToggle={(e) => setIn('open', key, e.currentTarget.open)}>
            <summary style={s('color: #E6EAF0')}>{sec.heading}</summary>
            <div style={s('display: flex; flex-direction: column; gap: 10px; padding: 4px 0 4px 20px')}>{blocksOf(sec.body).map((t, i) => <Para key={i} text={t} fresh={fresh(t)} />)}</div>
          </details>
        );
      }) : sp.sections.map((sec) => (
        <Fragment key={sec.heading}>
          <h3 style={s(`margin: 6px 0 0; font-family: ${MONO}; font-size: 13px; color: ${sec.waiting ? '#E3A73B' : '#6FD3AE'}`)} data-waiting={sec.waiting ? '' : undefined}>{`## ${sec.heading}${sec.waiting ? ' · waiting on you' : ''}`}</h3>
          {sec.waiting ? null : blocksOf(sec.body).map((t, i) => <Para key={i} text={t} fresh={fresh(t)} />)}
        </Fragment>
      ))}
    </>
  );
  return <section style={s(cm ? 'display: flex; flex-direction: column; gap: 10px; font-size: 14px; line-height: 1.6; padding-right: 4px' : 'flex: 1 1 420px; min-width: 0; background: #0E1116; padding: 20px 24px; display: flex; flex-direction: column; gap: 14px; font-size: 14px; line-height: 1.6')} aria-label="Written spec">{body}</section>;
}

// ---- the page ----
function CalmPage({ st, v }) {
  const tab = st.tab;
  return (
    <>
      <CalmHeader st={st} v={v} />
      <nav style={s('display: flex; align-items: flex-end; gap: 28px; padding: 0 32px; height: 44px; box-sizing: border-box; border-bottom: 1px solid #262D37; flex: none')} data-role="dtabs" aria-label="Spec sections" role="tablist">
        {TABS.map(([id, label]) => <a key={id} href={`#${id}`} data-testid={`dtab-${id}`} data-tab={id} role="tab" aria-selected={tab === id ? 'true' : 'false'} onClick={(e) => { e.preventDefault(); set({ tab: id }); }}>{label}</a>)}
        <a style={s('margin-left: auto')} href="/library" data-testid="dtab-library">Library</a>
      </nav>
      <main data-role="calm-main">
        <div className="calm-grid" data-view="interview" hidden={tab !== 'interview'}>
          <CalmAnswer st={st} v={v} />
          <GraphSection st={st} v={v} cm />
          <SpecSection st={st} v={v} cm />
        </div>
        <div className="calm-view" data-view="log" hidden={tab !== 'log'}>
          <section aria-label="Log"><div style={s('background: #151A21; border: 1px solid #262D37; border-radius: 12px; padding: 20px')}><LogBlock v={v} /></div></section>
        </div>
        <div className="calm-view" data-view="stack" hidden={tab !== 'stack'}>
          <section style={s('display: flex; flex-direction: column; gap: 12px')} aria-label="Tech stack"><h2 style={s('margin: 0; font-size: 16px; font-weight: 600')}>Tech stack</h2><StackTable v={v} cm /></section>
        </div>
      </main>
    </>
  );
}

function PlainPage({ st, v }) {
  return (
    <>
      <PlainHeader st={st} v={v} />
      <main style={s('display: flex; flex-wrap: wrap; gap: 1px; background: #262D37; min-height: calc(100vh - 46px)')}>
        <PlainAnswer st={st} v={v} />
        <GraphSection st={st} v={v} cm={false} />
        <SpecSection st={st} v={v} cm={false} />
      </main>
    </>
  );
}

export function Desktop() {
  const st = useStore();
  const v = st.view;
  // the page's own container carries the layout class the stylesheet keys on
  useLayoutEffect(() => { document.getElementById('root').classList.toggle('calm', st.calm); }, [st.calm]);
  if (st.loadError) return <div style={s(`padding: 20px; font-family: ${MONO}; color: #E3A73B`)}>{`cannot load: ${st.loadError}`}</div>;
  if (!v || st.closed || v.closed) return null; // a closed spec shows the close-out screen (closed.js)
  return st.calm ? <CalmPage st={st} v={v} /> : <PlainPage st={st} v={v} />;
}
