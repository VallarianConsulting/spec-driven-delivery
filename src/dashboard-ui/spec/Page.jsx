// The spec page (spec 006 stage 3, spec 010, spec 017): the approved Graphite reference (docs/dashboard/reference/main.html) made live. One page at
// every width: the top bar, the page head with Close spec and Approve, the progress bar, the Answer / Spec / Graph switch and the cards; on a phone
// the grid is one column and the page links move to the bottom bar. Each card's data-testid / data-role / aria-label is the page's contract with
// its tests and with the people who script it.
import { Fragment, useEffect, useRef, useSyncExternalStore } from 'react';
import { Brackets, Brand } from '../shared/Brackets.jsx';
import { Legend, Pannable } from './diagram.jsx';
import { subscribeAnim, getAnim, GLYPHS } from './converge.js';
import { act, api, apply, blocksOf, INLINE, plain, set, setIn, specId, submit, useStore, withSpec } from './store.js';

const useAnim = () => useSyncExternalStore(subscribeAnim, getAnim);

// ---- the written spec's inline marks: **bold**, `code`, _italic_ ----
const partsOf = (text) => String(text).split(INLINE).filter(Boolean).map((p) => {
  if (p.startsWith('**')) return { k: 'strong', t: p.slice(2, -2) };
  if (p.startsWith('`')) return { k: 'code', t: p.slice(1, -1) };
  if (p.length > 2 && p.startsWith('_') && p.endsWith('_')) return { k: 'em', t: p.slice(1, -1) };
  return { k: 'text', t: p };
});
const inline = (text) => partsOf(text).map((p, i) => (p.k === 'strong' ? <strong key={i}>{p.t}</strong> : p.k === 'code' ? <code key={i}>{p.t}</code> : p.k === 'em' ? <em key={i}>{p.t}</em> : p.t));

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
  return <p data-decode={fresh ? (a.finished ? 'done' : 'pending') : undefined} data-full={fresh ? full : undefined} className={decoding && a.decode < 1 ? 'mono' : undefined}>{content}</p>;
}

const Chip = ({ kind = '', live, children, ...rest }) => <span className={`st ${kind}${live ? ' live' : ''}`} {...rest}>{children}</span>;

// ---- the top bar ----
function TopBar({ v, st }) {
  const who = v.header.human || '';
  const initials = who.split(/\s+/).filter(Boolean).slice(0, 2).map((x) => x[0].toUpperCase()).join('') || '·';
  return (
    <header className="top" data-testid="app-header">
      <a className="brand" href="/library" data-testid="brand"><Brand bare />Speckter</a>
      <nav className="nav" aria-label="Pages" data-testid="nav">
        <a href="/library" data-testid="nav-library">Library</a>
        <a href={specId ? `/s/${specId}` : '/'} data-testid="nav-spec" aria-current="page">Spec</a>
        <a href="/connections" data-testid="nav-connections">Connections</a>
      </nav>
      <div className="right"><div className="who"><span data-testid="who-name">{who}</span><div className="avatar" aria-hidden="true">{initials}</div></div><span id="signout-slot" /></div>
    </header>
  );
}

// ---- the page head: title, stakes, live, Close spec, Approve ----
function PageHead({ v, st }) {
  const h = v.header;
  const left = v.open.length;
  const closeable = !!(v.approved && v.tickets);
  const cost = Number(h.maxUsd);
  return (
    <>
      <div className="pagehead">
        <div>
          <span className="eyebrow">{`specs/${v.name} · ${h.tier} tier · ${h.mode} mode`}</span>
          <h1 data-testid="spec-title" title={v.spec.title || v.name}>{v.spec.title || v.name}</h1>
          <p><span data-role="meter-progress">{`${h.answered} of ${h.total} answered`}</span>{'. '}<span data-role="meter-cost">{`Model spend $${h.usd.toFixed(2)} of $${cost.toFixed(2)}`}</span>{'. The written spec and the graph below follow your answers.'}</p>
        </div>
        <div className="toolbar">
          <label className="field row-field" data-role="stakes"><span className="say">Stakes</span>
            <select className="input" aria-label="what is at stake" data-role="stakes-select" value={h.stakes || ''} onChange={(e) => { if (e.target.value) act('/api/stakes', { level: e.target.value }); }}>
              {h.stakes ? null : <option value="">not answered yet</option>}
              {h.stakesChoices.map((c) => <option key={c.key} value={c.key}>{c.label}</option>)}
            </select>
          </label>
          <Chip kind={st.live ? 'ok' : 'bad'} data-role="live">{st.live ? '● live' : '● reconnecting'}</Chip>
          <button className="btn hdr" type="button" data-testid="close-spec" aria-disabled={closeable ? undefined : 'true'} style={closeable ? undefined : { opacity: 0.45 }} title="Lock its answers; reopen it later as a new version" onClick={() => { if (closeable) act('/api/close', {}); }}>Close spec</button>
          {v.approved
            ? <Chip kind="ok" data-done="" data-testid="approve-spec" title={h.approvedBy ? `Approved by ${h.approvedBy}` : undefined}>{h.approvedAgent ? `Approved by ${h.approvedAgent.agent} for ${h.approvedAgent.for}` : 'Approved, plan drafted'}</Chip>
            : <button className="btn primary hdr" type="button" data-testid="approve-spec" data-action="done" aria-disabled={left ? 'true' : undefined} style={left ? { opacity: 0.45 } : undefined} onClick={() => act('/api/done', {})}>{left ? `Approve (${left} left)` : 'Approve'}</button>}
        </div>
      </div>
      <div className="bar ok" style={{ margin: '-8px 0 20px' }} data-testid="progress-bar" role="progressbar" aria-valuenow={h.answered} aria-valuemax={h.total}><i style={{ width: `${h.total ? Math.round((100 * h.answered) / h.total) : 0}%` }} /></div>
      {!v.approved && st.doneRefused && st.doneRefused.length ? <p className="note bad" role="alert" data-done-refused="">{`Not done yet: ${st.doneRefused.join(' · ')}`}</p> : null}
      {st.error ? <p className="note bad" role="alert" data-error="">{st.error}</p> : null}
    </>
  );
}

// the Answer / Spec / Graph switch: it takes you to that card (every card is always on the page)
function Seg({ st }) {
  const go = (id, target) => { set({ seg: id }); const el = document.querySelector(`[data-testid="${target}"]`); if (el && el.scrollIntoView) el.scrollIntoView({ block: 'start' }); };
  return (
    <div className="seg" role="tablist" style={{ marginBottom: 'var(--s4)' }}>
      {[['answer', 'Answer', 'card-answer'], ['spec', 'Spec', 'card-spec'], ['graph', 'Graph', 'card-graph']].map(([id, label, target]) => (
        <button key={id} role="tab" aria-pressed={st.seg === id ? 'true' : 'false'} data-testid={`dtab-${id}`} onClick={() => go(id, target)}>{label}</button>
      ))}
    </div>
  );
}

const Card = ({ cls, testid, label, state, children, ...rest }) => <section className={`card ${cls}`} data-testid={testid} aria-label={label} data-state={state} {...rest}><Brackets />{children}</section>;

// ---- Answer ----
function Cuts({ v }) {
  return (v.cuts || []).map((c) => (
    <div key={c.id} className="cut" data-cut={c.id}>
      <p className="say">{`Cut? ${c.what} (${c.why})`}</p>
      {c.decision
        ? <Chip kind="ok" data-role="cut-decision">{c.decision === 'accept' || c.decision === 'accepted' ? 'accepted' : String(c.decision)}</Chip>
        : <div className="toolbar">{['accept', 'reject'].map((d) => <button key={d} className={`btn sm${d === 'accept' ? '' : ''}`} type="button" data-cut-action={d} data-testid={`cut-${c.id}-${d}`} onClick={() => act('/api/cut', { id: c.id, decision: d })}>{d === 'accept' ? 'Accept cut' : 'Reject cut'}</button>)}</div>}
    </div>
  ));
}

function AnswerCard({ st, v }) {
  const q = v.question;
  return (
    <Card cls="c5" testid="card-answer" label="Questions" state={q ? 'open' : 'done'} data-role="question-card">
      {q ? (
        <>
          <div className="hd"><span className="eyebrow" data-needs-you="">{`Question ${q.index} of ${q.total} · ${q.id}`}</span><Chip live data-testid="needs-you">Needs you</Chip></div>
          <h2 data-testid="question-text" style={{ font: '600 18px/1.35 var(--sans)' }}>{q.prompt}</h2>
          {q.generic ? <p className="say" data-generic="">{v.hasModel === false ? '(generic options: no model configured)' : '(generic options)'}</p> : null}
          <div role="radiogroup" aria-label="Answer" data-role="options" style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
            {q.options.map((o) => {
              const rec = o.key === q.recommended; const sel = st.selected === o.key;
              return (
                <button key={o.key} className="choice" role="radio" aria-checked={sel ? 'true' : 'false'} type="button" data-testid={`choice-${o.key.toLowerCase()}`} data-option={o.key} data-recommended={rec ? 'true' : 'false'} data-selected={sel ? 'true' : 'false'} onClick={() => set({ selected: o.key, custom: '' })}>
                  <i className="dot" />
                  <div><b><span className="mono" style={{ fontWeight: 500, color: 'var(--dim2)', marginRight: 8 }}>{o.key}</span>{o.text}{rec ? <span className="mono" style={{ fontWeight: 500, color: 'var(--grn-soft)', fontSize: 12, marginLeft: 6 }}>RECOMMENDED</span> : null}</b>
                    {rec ? <span className="m">{`recommended: ${q.reason}`}</span> : null}</div>
                </button>
              );
            })}
          </div>
          <div className="field"><label htmlFor="custom">Or write your own answer (free text, or A+C)</label>
            <textarea id="custom" className="input" data-testid="answer-note" placeholder="Something else…" autoComplete="off" value={st.custom} onChange={(e) => set({ custom: e.target.value })} onKeyDown={(e) => { if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); submit(); } }} /></div>
          <div className="ft">
            <button className="btn" type="button" data-action="skip" data-testid="skip-question" onClick={() => act('/api/skip', { qid: q.id })}>Skip for now</button>
            <button className="btn" type="button" data-action="undo" data-testid="undo-answer" onClick={() => act('/api/undo', {})}>Undo last</button>
            <button className="btn primary" type="button" data-action="answer" data-testid="save-answer" onClick={submit}>Save answer</button>
          </div>
        </>
      ) : (
        <>
          <div className="hd"><span className="eyebrow" data-done="">All required questions answered</span><Chip kind="ok">Done</Chip></div>
          <h2 style={{ font: '600 18px/1.35 var(--sans)' }}>{v.blockers.length ? 'Still blocking approval' : 'Nothing blocks approval'}</h2>
          {v.blockers.map((x) => <p key={x} className="say bad" data-role="blocker">{`- ${x}`}</p>)}
          <p className="say">{v.blockers.length ? '' : 'Approval is a human act: spec approve --by "<name>"'}</p>
        </>
      )}
      {v.answerLog.length ? (
        <div className="ft" data-role="recent"><span className="say">{`${v.answerLog.length} answered so far`}</span><a className="btn sm" href="#card-log" data-role="to-log" onClick={(e) => { e.preventDefault(); const el = document.querySelector('[data-testid="card-log"]'); if (el) el.scrollIntoView({ block: 'start' }); }}>Answer log</a></div>
      ) : null}
    </Card>
  );
}

// ---- the written spec ----
function SpecCard({ st, v }) {
  const sp = v.spec;
  const fresh = (t) => st.fresh && !st.fresh.has(plain(t));
  return (
    <Card cls="c7" testid="card-spec" label="Written spec" state="ready">
      <div className="hd"><span className="eyebrow">Written spec</span><Chip data-role="words">{`${sp.words} words · ${v.header.tier} needs ${sp.minWords}`}</Chip></div>
      <div className="doc">
        {sp.intro ? blocksOf(sp.intro).map((t, i) => <Para key={`i${i}`} text={t} fresh={fresh(t)} />) : null}
        {sp.sections.map((sec) => (
          <Fragment key={sec.heading}>
            <h3 data-role="spec-section" data-heading={sec.heading}>{sec.heading}</h3>
            {sec.waiting ? <p className="say" data-waiting="">{`${sec.heading} · waiting on you`}</p> : blocksOf(sec.body).map((t, i) => <Para key={i} text={t} fresh={fresh(t)} />)}
          </Fragment>
        ))}
      </div>
      <div className="ft"><span className="say">{`${v.header.answered} of ${v.header.total} answered`}</span><a className="btn sm" data-testid="open-full-spec" href={withSpec('/api/report/spec.md')} download="spec.md">Open full spec</a></div>
    </Card>
  );
}

// ---- the graph ----
function PieceCard({ st, v, pk }) {
  const row = (k, val) => (val && (!Array.isArray(val) || val.length) ? <div key={k}><span className="say">{`${k} `}</span>{Array.isArray(val) ? val.join('; ') : val}</div> : null);
  const cd = pk.card;
  const more = [row('tech stack', pk.tech && pk.tech !== '[to choose]' ? pk.tech : null), row('runs on', pk.where), row('why', pk.why), row('alternative', pk.alternative)].filter(Boolean);
  const edgeIn = (v.arch.edges || []).filter(([, t]) => t === pk.id).length; const edgeOut = (v.arch.edges || []).filter(([f]) => f === pk.id).length;
  return (
    <div className="piece" data-role="piece-card" data-piece={pk.id}>
      <div className="hd"><h3 data-role="sheet-title">{pk.label}</h3><button className="btn sm" type="button" data-testid="sheet-close" aria-label="Close contract card" onClick={() => set({ picked: null })}>Close</button></div>
      <p className="say">{`${edgeIn} in · ${edgeOut} out${pk.kind ? ` · ${pk.open || 0} open question${pk.open === 1 ? '' : 's'}` : ''}`}</p>
      {cd ? [row('does', cd.does), row('in', cd.inputs), row('out', cd.outputs), row('called by', cd.calledBy), row('keeps', cd.keeps), row('choices', cd.choices)] : <p className="say">no card yet: spec cards drafts one for every box</p>}
      {pk.kind ? (
        <label className="field row-field" data-role="kind-row"><span className="say">kind</span>
          <select className="input" data-role="kind-select" aria-label={`kind of ${pk.label}`} value={pk.kind} onChange={(e) => act('/api/kind', { id: pk.id, kind: e.target.value })}>
            {(v.kinds || []).map((kd) => <option key={kd.kind} value={kd.kind}>{kd.label}</option>)}
          </select>
          <span className="say">changing the kind asks the checklist again</span>
        </label>
      ) : null}
      {more.length ? <details className="dd" data-role="piece-more" open={st.open.has(`more:${pk.id}`)} onToggle={(e) => setIn('open', `more:${pk.id}`, e.currentTarget.open)}><summary>Build details</summary>{more}</details> : null}
    </div>
  );
}

function GraphCard({ st, v }) {
  const a = v.arch;
  const added = a.components.filter((c) => c.new);
  const pk = st.picked && a.components.find((x) => x.id === st.picked);
  const onPick = (id) => set((cur) => ({ picked: cur.picked === id ? null : id }));
  return (
    <Card cls="c12" testid="card-graph" label="Shape graph" state="ready">
      <div className="hd"><span className="eyebrow">Architecture</span>
        <div className="toolbar">
          <Chip kind={added.length ? 'ok' : ''} data-role="added">{added.length ? added.map((c) => `+ ${c.label}${c.addedBy ? ` added by ${c.addedBy}` : ''}`).join(' · ') : 'nothing added'}</Chip>
          <button className="btn sm" type="button" data-testid="graph-fit">Fit</button>
        </div>
      </div>
      {a.missingKinds > 0 && !v.closed ? (
        <div className="ft" data-role="add-shapes-row">
          <button className="btn sm" type="button" data-role="add-shapes" onClick={() => act('/api/kinds', {})}>Add shapes</button>
          <span className="say">{`${a.missingKinds} box${a.missingKinds === 1 ? '' : 'es'} with no kind: one model call picks them; the boxes and links stay as they are`}</span>
        </div>
      ) : null}
      {!a.components.length
        ? <p className="say" data-role="arch-empty">{a.note || 'no components yet'}</p>
        : <GraphPicture a={a} onPick={onPick} />}
      {a.components.length ? <Legend /> : null}
      {a.components.length ? <Stages a={a} /> : null}
      {pk ? <PieceCard st={st} v={v} pk={pk} /> : null}
      {a.note && a.components.length ? <p className="say" data-role="arch-note">{a.note}</p> : null}
      <div className="ft"><span className="say">Laid out by elkjs. Boxes enter as answers add them; tap a box for its contract card.</span><span className="say mono">{`nodes ${a.components.length} · edges ${(a.edges || []).length}`}</span></div>
    </Card>
  );
}
// the boxes as stages derived from the links, top to bottom: the same graph as a list, one box per row (phone and desktop)
function Stages({ a }) {
  const by = Object.fromEntries(a.components.map((c) => [c.id, c]));
  const ins = {}; const outs = {};
  for (const [f, t] of a.edges || []) { outs[f] = (outs[f] || 0) + 1; ins[t] = (ins[t] || 0) + 1; }
  return (
    <details className="dd" data-testid="graph-stages">
      <summary>Boxes by stage</summary>
      {(a.stages || []).map((stg) => (
        <div key={stg.n} data-testid={`lane-${stg.n}`}>
          <p className="eyebrow">{`Stage ${stg.n}`}</p>
          <div className="rows">
            {stg.ids.map((id) => by[id]).filter(Boolean).map((c) => (
              <button key={c.id} type="button" className="row" data-id={c.id} data-testid={`node-${c.id}`} data-kind={c.kind || undefined} aria-label={`Open contract card for ${c.label}`} onClick={() => set({ picked: c.id })}>
                <div className="grow"><div className="t">{c.label}{c.new ? <Chip kind="ok">new</Chip> : null}{c.external ? <Chip>external</Chip> : null}{c.kind ? <Chip data-role="kind-label">{c.kindLabel || c.kind}</Chip> : null}</div>
                  <div className="m">{((c.card && c.card.does) || c.why || '')}</div>
                  <div className="m mono">{`← ${ins[c.id] || 0} in · → ${outs[c.id] || 0} out`}{c.kind ? <span data-role="open-count" data-open={String(c.open || 0)}>{` · ${c.open || 0} open`}</span> : null}</div></div>
              </button>
            ))}
          </div>
        </div>
      ))}
    </details>
  );
}
const GraphPicture = ({ a, onPick }) => <Pannable a={a} onPick={onPick} />;

// ---- the cards the reference does not draw but the page has always had: chat, reviews, the log, the stack, the report ----
function ChatCard({ st, v }) {
  const who = (m) => (m.from === 'spec-model' ? 'spec model' : m.from === 'agent' ? 'lead agent' : (m.who || 'you'));
  const mine = (m) => m.from === 'human';
  const input = useRef(null); const log = useRef(null);
  useEffect(() => { if (log.current) log.current.scrollTop = log.current.scrollHeight; });
  useEffect(() => { if (!st.pending && st.focusChat) { set({ focusChat: false }); if (input.current) input.current.focus(); } });
  const sendChat = async () => {
    const t = st.chat.trim(); if (!t || st.pending) return;
    set({ chat: '', pending: t });
    try { set({ error: '' }); const view = await api('/api/chat', { text: t }); set({ pending: null, focusChat: true }); apply(view); } catch (e) { set({ pending: null, chat: t, error: e.message }); }
  };
  const bub = (m, key, faded) => <div key={key} className={`bub ${mine(m) ? 'you' : 'her'}`} style={faded ? { opacity: 0.6 } : undefined}><span className="eyebrow">{who(m)}</span><div>{m.text}</div></div>;
  const msgs = (v.chat || []).map((m, i) => bub(m, `m${i}`));
  if (st.pending) msgs.push(bub({ from: 'human', who: v.header.human, text: st.pending }, 'p', true), <p key="t" className="say" data-thinking="">spec model is thinking…</p>);
  if (!msgs.length) msgs.push(<p key="e" className="say">Talk to the spec model: ask why a piece is there, correct it, or add something.</p>);
  return (
    <Card cls="c6" testid="card-chat" label="Session chat" state={st.pending ? 'loading' : 'ready'} data-role="chat">
      <div className="hd"><span className="eyebrow">Chat with the spec model</span>{v.chat && v.chat.length ? <Chip>{`${v.chat.length} message${v.chat.length === 1 ? '' : 's'}`}</Chip> : null}</div>
      <div ref={log} className="chatlog" data-role="chat-log" aria-live="polite">{msgs}</div>
      <div className="field"><textarea ref={input} className="input" id="chat" data-testid="chat-input" rows={2} placeholder="message the spec model… (Enter sends, Shift+Enter new line)" autoComplete="off" disabled={!!st.pending}
        value={st.chat} onChange={(e) => set({ chat: e.target.value })} onKeyDown={(e) => { if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); sendChat(); } }} /></div>
      <div className="ft"><span className="say" /><button className="btn primary" type="button" data-action="chat" data-testid="chat-send" disabled={!!st.pending} onClick={sendChat}>Send</button></div>
    </Card>
  );
}

function ReviewsCard({ v }) {
  const r = v.reviews || { suggested: [], run: [], menu: [] };
  const run = (kind) => act('/api/review', { kind });
  const q = r.run.reduce((n, x) => n + x.questions, 0);
  return (
    <Card cls="c6" testid="card-reviews" label="Reviews" state="ready" data-role="reviews">
      <div className="hd"><span className="eyebrow">Reviews and cuts</span>{r.suggested.length ? <Chip live>{`${r.suggested.length} suggested`}</Chip> : null}</div>
      {r.suggested.length ? r.suggested.map((x) => (
        <div key={x.kind} className="row" data-suggested={x.kind} data-testid="suggested">
          <div className="grow"><div className="t">{`suggested · ${x.label}`}</div><div className="m">{x.reason}</div></div>
          <button className="btn sm" type="button" data-testid={`run-suggested-${x.kind}`} onClick={() => run(x.kind)}>Run it</button>
        </div>
      )) : <p className="say">no reviews suggested right now</p>}
      <div className="toolbar" data-role="review-menu">{r.menu.map((m) => <button key={m.kind} className="btn sm" type="button" data-review={m.kind} data-testid={`run-${m.kind}`} onClick={() => run(m.kind)}>{m.label}</button>)}</div>
      {r.run.length ? <div className="rows"><p className="say">{`Reviews run: ${r.run.length} · ${q} question${q === 1 ? '' : 's'}`}</p>{r.run.map((x) => <div key={x.kind} className="row" data-testid={`review-${x.kind}`}><div className="grow t">{x.label}</div><Chip kind="ok">{`${x.questions} asked`}</Chip></div>)}</div> : null}
      {(v.cuts || []).length ? <div className="rows"><p className="eyebrow">What we could cut</p><Cuts v={v} /></div> : null}
    </Card>
  );
}

function LogCard({ v }) {
  return (
    <Card cls="c6" testid="card-log" label="Log" state="ready" data-role="log">
      <div className="hd"><span className="eyebrow">Answer log</span><Chip>{`${v.answerLog.length} answered`}</Chip></div>
      <div className="rows">
        {v.answerLog.map((l, i) => ({ l, n: i + 1 })).slice(-12).reverse().map(({ l, n }) => (
          <details key={n} className="rd" data-round={n} data-testid={`round-${n}`}>
            <summary>{`Round ${n} answered · `}<b>{l.by}</b></summary>
            <p className="say">{`${l.qid} → ${l.choice}`}{l.because ? ` · because ${l.because}` : ''}</p>
          </details>
        ))}
        {!v.answerLog.length ? <p className="say">No rounds answered yet.</p> : null}
      </div>
      <div className="ft" data-role="report"><span className="say">report</span>
        {[['architecture.svg', 'graph'], ['stack.md', 'stack'], ['build-prompt.md', 'build prompt']].map(([f, t]) => <a key={f} className="btn sm" href={withSpec(`/api/report/${f}`)} download={f}>{t}</a>)}</div>
      {v.open.length ? <p className="say">{`open ${v.open.slice(0, 8).join(', ')}${v.open.length > 8 ? ` +${v.open.length - 8}` : ''}`}</p> : null}
    </Card>
  );
}

function StackCard({ v }) {
  return (
    <Card cls="c6" testid="card-stack" label="Tech stack" state="ready">
      <div className="hd"><span className="eyebrow">Tech stack</span><Chip>{`${v.stack.rows.length} choices`}</Chip></div>
      <div className="rows" data-role="stack-table">
        {v.stack.rows.map((r) => (
          <div key={r.component} className="row" data-row={r.component}>
            <div className="grow"><div className="t">{`${r.component}: ${r.chosen}`}</div><div className="m">{r.why}</div></div>
            <Chip kind={r.challenge === 'passed' ? 'ok' : ''}>{r.challenge}</Chip>
          </div>
        ))}
      </div>
    </Card>
  );
}

function TicketsCard({ v }) {
  const tk = v.tickets;
  return (
    <Card cls="c12" testid="card-tickets" label="Tickets and report" state="ready" data-done="">
      <div className="hd"><span className="eyebrow">Approved, plan drafted</span><Chip kind="ok">Done</Chip></div>
      <div className="toolbar">{[['architecture.svg', 'Graph picture'], ['stack.md', 'Tech stack'], ['build-prompt.md', 'Build prompt']].map(([f, t], i) => <a key={f} className="btn" href={withSpec(`/api/report/${f}`)} download={f} data-testid={`download-${i}`}>{t}</a>)}</div>
      {tk ? (
        <div className="rows" data-testid="tickets">
          <div className="row"><Chip kind="ok">epic</Chip><div className="grow t">{tk.epic}</div></div>
          {tk.items.map((t, i) => <div key={i} className="row" data-testid={`ticket-${i + 1}`}><span className="mono say">{t.id}</span><div className="grow t">{t.title}</div></div>)}
        </div>
      ) : <p className="say">No tickets were drafted for this spec.</p>}
    </Card>
  );
}

export function Page() {
  const st = useStore();
  const v = st.view;
  if (st.loadError) return <main className="wrap"><p className="note bad">{`cannot load: ${st.loadError}`}</p></main>;
  if (!v || st.closed || v.closed) return null; // a closed spec shows the close-out screen (closed.js)
  return (
    <>
      <TopBar v={v} st={st} />
      <main className="wrap" data-testid="page-spec">
        <PageHead v={v} st={st} />
        <Seg st={st} />
        <div className="grid">
          <AnswerCard st={st} v={v} />
          <SpecCard st={st} v={v} />
          <GraphCard st={st} v={v} />
          <ChatCard st={st} v={v} />
          <ReviewsCard v={v} />
          <LogCard v={v} />
          <StackCard v={v} />
          {v.approved ? <TicketsCard v={v} /> : null}
        </div>
      </main>
      <nav className="tabbar" aria-label="Pages" data-testid="tabbar" style={{ gridTemplateColumns: 'repeat(3, 1fr)' }}>
        <a href="/library" data-testid="tab-library">Library</a>
        <a href={specId ? `/s/${specId}` : '/'} data-testid="tab-spec" aria-current="page">Spec</a>
        <a href="/connections" data-testid="tab-connections">Connections</a>
      </nav>
    </>
  );
}
