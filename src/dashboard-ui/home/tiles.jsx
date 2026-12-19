// Spec 019 FR-1800, FR-1804, FR-1805: the eight tiles. Each one is a React component that reads its own data and shows one of four states
// (loading, empty, error, ready) in `data-state`; every tile and control has a `data-testid`. A tile that throws or cannot read its data shows its
// own error state and never takes the page with it. The look is the approved reference's (docs/dashboard/reference/home.html).
import { Component, useEffect, useRef } from 'react';
import { motion, AnimatePresence, useReducedMotion } from 'motion/react';
import { Brackets } from '../shared/Brackets.jsx';
import { Ring, MiniGraph, Spine, TestBars, CostChart, ActivityFlow, ConnHub } from './art.jsx';
import { useEndpoint, chosenSpec, ago, specNum, specLabel } from './data.js';
import { tileOf } from './layout.js';

const clip = (s, n) => { const t = String(s ?? ''); return t.length > n ? `${t.slice(0, n - 1)}…` : t; };
const GRIP = <svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><circle cx="9" cy="6" r="1.4" /><circle cx="15" cy="6" r="1.4" /><circle cx="9" cy="12" r="1.4" /><circle cx="15" cy="12" r="1.4" /><circle cx="9" cy="18" r="1.4" /><circle cx="15" cy="18" r="1.4" /></svg>;
const CROSS = <svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M6 6l12 12M18 6 6 18" /></svg>;
const UP = <svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M6 15l6-6 6 6" /></svg>;
const DOWN = <svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M6 9l6 6 6-6" /></svg>;
const CELL = { '1x1': 'c4', '2x1': 'c8', '2x2': 'c8' };
const SIZE_NAME = { '1x1': 'Small', '2x1': 'Wide', '2x2': 'Large' };

/** The frame every tile shares: corner brackets, header (eyebrow, state chip or edit controls), body, optional footer. */
export function Frame({ id, state, chip, frame, children, footer, source, explain }) {
  const def = tileOf(id);
  const reduced = useReducedMotion();
  const { size, editing, index, count, dragging } = frame;
  return (
    <motion.div className={`cell ${CELL[size] || 'c4'}`} data-tile={id}
      initial={reduced ? false : { opacity: 0, y: 8 }} animate={{ opacity: 1, y: 0 }} transition={{ duration: reduced ? 0 : 0.24, ease: [0.2, 0.7, 0.2, 1] }}
      onDragOver={(e) => { if (dragging) e.preventDefault(); }} onDrop={(e) => { e.preventDefault(); frame.onDropOn(id); }}>
      <section className={`card tile${dragging === id ? ' lift' : ''}`} data-testid={`tile-${def.ref}`} data-tile={id} data-state={state} data-size={size} aria-label={def.title}>
        <Brackets />
        <div className="hd">
          <span className="eyebrow">{def.title}</span>
          <span className="toolbar">
            {chip}
            {editing ? (
              <>
                <button type="button" className="mv" data-testid={`up-${def.ref}`} aria-label={`Move ${def.title} up`} disabled={index === 0} onClick={() => frame.onMove(id, -1)}>{UP}</button>
                <button type="button" className="mv" data-testid={`down-${def.ref}`} aria-label={`Move ${def.title} down`} disabled={index === count - 1} onClick={() => frame.onMove(id, 1)}>{DOWN}</button>
              </>
            ) : null}
            <button type="button" className="handle" data-testid={`drag-${def.ref}`} aria-label={`Drag ${def.title}`} draggable
              onDragStart={(e) => { e.dataTransfer.setData('text/plain', id); e.dataTransfer.effectAllowed = 'move'; frame.onDragStart(id); }} onDragEnd={frame.onDragEnd}
              onKeyDown={(e) => { if (e.key === 'ArrowUp' || e.key === 'ArrowLeft') { e.preventDefault(); frame.onMove(id, -1); } else if (e.key === 'ArrowDown' || e.key === 'ArrowRight') { e.preventDefault(); frame.onMove(id, 1); } }}>{GRIP}</button>
            <button type="button" className="rm" data-testid={`remove-${def.ref}`} aria-label={`Remove ${def.title}`} onClick={() => frame.onRemove(id)}>{CROSS}</button>
          </span>
        </div>
        {editing ? (
          <div className="seg sizes" role="group" aria-label={`Size of ${def.title}`} data-testid={`size-${def.ref}`}>
            {['1x1', '2x1', '2x2'].map((s) => <button key={s} type="button" aria-pressed={size === s} data-testid={`size-${def.ref}-${s}`} onClick={() => frame.onSize(id, s)}>{SIZE_NAME[s]} {s}</button>)}
          </div>
        ) : null}
        {source ? <p className="sub src" data-testid={`source-${def.ref}`}>{source}</p> : null}
        {explain ? <p className="sub src" data-testid={`explain-${def.ref}`}>{explain}</p> : null}
        <div className="tb">
          <h2 style={{ display: 'none' }}>{def.title}</h2>
          {children}
        </div>
        {footer ? <div className="ft">{footer}</div> : null}
      </section>
    </motion.div>
  );
}

const Loading = ({ id }) => (<div className="shimmer" role="status" aria-busy="true" aria-label="Loading" data-testid={`${tileOf(id).ref}-loading`}><i /><i /><i /></div>);
const Empty = ({ id, children, href, link }) => (
  <>
    <p className="say" data-testid={`${tileOf(id).ref}-empty`}>{children}</p>
    {href ? <a className="say" data-testid={`${tileOf(id).ref}-open`} style={{ color: 'var(--fg3)', display: 'inline-flex', alignItems: 'center', minHeight: 'var(--tap)' }} href={href}>{link}</a> : null}
  </>
);
const Failed = ({ id, children }) => (<p className="say bad" role="alert" data-testid={`${tileOf(id).ref}-error`}>{children}</p>);
const errChip = <span className="st bad" data-testid="tile-error-chip">Error</span>;
const why = (e) => (e && e.message ? e.message : 'unknown cause');
const Foot = ({ id, href, children, external }) => (<a href={href} className="say" style={{ color: 'var(--fg3)' }} data-testid={`open-${tileOf(id).ref}`} {...(external ? { target: '_blank', rel: 'noopener noreferrer' } : {})}>{children}</a>);
// The server's reasons for having no GitHub data are for logs and the terminal; the tile says one calm line and points at Connections.
const GH_LINE = "GitHub isn't connected yet. Connect it on the Connections page.";
const Cp = ({ title, children }) => (<div className="cp" style={{ marginTop: 'auto' }}><h3>{title}</h3><p>{children}</p></div>);

// One shape for every tile: how the data resolved becomes a state; `ready` renders `ok`. `reads` are the endpoint answers the tile needs.
function use(reads) {
  if (reads.some((r) => r.state === 'error')) return { state: 'error', error: reads.find((r) => r.state === 'error').error };
  if (reads.some((r) => r.state === 'loading')) return { state: 'loading' };
  return { state: 'ready' };
}
const specPath = (base, spec, q = 's') => (spec ? `${base}?${q}=${encodeURIComponent(spec.id)}` : null);
const specHref = (spec) => (spec ? `/s/${spec.id}` : '/library');
const NO_SPEC = 'No spec is open yet.';
// Tests and Activity read the pull requests of the open spec in the configured repository: `acme/app \u00b7 PRs of spec 020`.
const prSource = (ctx) => `${(ctx.specs.data && ctx.specs.data.repo) || 'No repository set'} \u00b7 ${ctx.chosen ? `PRs of spec ${specNum(ctx.chosen) || ctx.chosen.title}` : 'no spec is open'}`;

function Progress({ frame, ctx }) {
  const r = use([ctx.specs]);
  let state = r.state; let body; let footer;
  const open = ctx.open;
  if (state === 'ready' && !ctx.chosen) state = 'empty';
  if (state === 'loading') body = <Loading id="spec-progress" />;
  else if (state === 'error') body = <Failed id="spec-progress">The specs could not be read: {why(r.error)}.</Failed>;
  else if (state === 'empty') body = <Empty id="spec-progress" href="/library" link="Open the library">{NO_SPEC} Start one in the library.</Empty>;
  else {
    const c = ctx.chosen;
    body = (
      <>
        <div style={{ display: 'flex', alignItems: 'center', gap: 20 }}>
          <Ring done={c.answered || 0} total={c.total || 0} label={c.title} />
          <div style={{ minWidth: 0 }}><div className="num" data-testid="progress-title" title={c.title} style={{ whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>{c.title}</div><p className="sub">questions answered</p></div>
        </div>
        <div className="rows" data-testid="progress-rows">
          {open.slice(0, 3).map((s) => (
            <a key={s.id} className="row" href={`/s/${s.id}`} data-testid={`progress-row-${s.id}`}><span className="grow t">{clip(s.title, 40)}</span><span className={`st${s.status === 'needs-you' ? ' live' : s.status === 'approved' ? ' ok' : ''}`}>{s.statusLabel}</span></a>
          ))}
        </div>
      </>
    );
    footer = <Foot id="spec-progress" href={specHref(c)}>Open spec</Foot>;
  }
  return <Frame id="spec-progress" state={state} frame={frame} chip={state === 'error' ? errChip : null} footer={footer} source={specLabel(ctx.chosen)}><Content>{body}</Content></Frame>;
}

// The body of a tile is a column; the caption (Cp) sticks to the bottom as in the reference.
const Content = ({ children }) => (<div style={{ flex: 1, display: 'flex', flexDirection: 'column', gap: 12 }}>{children}</div>);

function Questions({ frame, ctx }) {
  const view = useEndpoint(specPath('/api/view', ctx.chosen), ctx.tick);
  const reads = ctx.chosen ? [ctx.specs, view] : [ctx.specs];
  const r = use(reads);
  let state = r.state; let body; let footer;
  const rows = [];
  if (state === 'ready') {
    const v = view.data; const here = specLabel(ctx.chosen);
    if (v && v.question) rows.push({ key: 'now', spec: here, text: v.question.prompt, stage: v.question.total ? `question ${v.question.index} of ${v.question.total}` : null, now: true, href: specHref(ctx.chosen) });
    if (v && v.open && v.open.length > (v.question ? 1 : 0)) { const n = v.open.length - (v.question ? 1 : 0); rows.push({ key: 'more', spec: here, text: `${n} more ${n === 1 ? 'question is' : 'questions are'} waiting`, href: specHref(ctx.chosen) }); }
    for (const s of ctx.open) if (s.status === 'needs-you' && (!ctx.chosen || s.id !== ctx.chosen.id)) rows.push({ key: s.id, spec: specLabel(s), text: s.statusLabel || 'Waiting for you', href: `/s/${s.id}` });
    if (!rows.length) state = 'empty';
  }
  if (state === 'loading') body = <Loading id="open-questions" />;
  else if (state === 'error') body = <Failed id="open-questions">The questions could not be read: {why(r.error)}.</Failed>;
  else if (state === 'empty') body = <Empty id="open-questions" href="/library" link="Open the library">{ctx.chosen ? 'Nothing is waiting for an answer.' : NO_SPEC}</Empty>;
  else {
    body = (
      <div className="rows" data-testid="questions-list">
        <AnimatePresence initial={false}>
          {rows.slice(0, 5).map((q, i) => (
            <motion.a key={q.key} className="row" href={q.href} data-testid={`question-row-${i}`} layout={false}
              initial={ctx.reduced ? false : { opacity: 0, y: 8 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0 }} transition={{ duration: ctx.reduced ? 0 : 0.24 }}>
              {q.now ? <span className="st live">Now</span> : null}
              <div className="grow t"><span className="m" style={{ display: 'block' }} data-testid={`question-spec-${i}`}>{q.spec}{q.stage ? ` \u00b7 ${q.stage}` : ''}</span><span data-testid={`question-text-${i}`}>{clip(q.text, 120)}</span></div>
            </motion.a>
          ))}
        </AnimatePresence>
      </div>
    );
    footer = <Foot id="open-questions" href={specHref(ctx.chosen)}>Open questions</Foot>;
  }
  return <Frame id="open-questions" state={state} frame={frame} chip={state === 'error' ? errChip : null} footer={footer} source={specLabel(ctx.chosen)}><Content>{body}</Content></Frame>;
}

function Graph({ frame, ctx }) {
  const view = useEndpoint(specPath('/api/view', ctx.chosen), ctx.tick);
  const r = use(ctx.chosen ? [ctx.specs, view] : [ctx.specs]);
  let state = r.state; let body; let footer;
  const arch = view.data && view.data.arch;
  const comps = (arch && arch.components) || [];
  if (state === 'ready' && !comps.length) state = 'empty';
  if (state === 'loading') body = <Loading id="mini-graph" />;
  else if (state === 'error') body = <Failed id="mini-graph">The graph could not be read: {why(r.error)}.</Failed>;
  else if (state === 'empty') body = <Empty id="mini-graph" href={specHref(ctx.chosen)} link="Open the spec">{ctx.chosen ? 'There is no plan yet for this spec, so there is nothing to draw. The graph appears once the plan has boxes.' : NO_SPEC}</Empty>;
  else {
    const added = comps.filter((c) => c.new).length; const lines = (arch.edges || []).length;
    body = (
      <>
        <MiniGraph arch={arch} label={`Architecture of ${ctx.chosen.title}: ${comps.length} boxes, ${lines} lines`} />
        <Cp title="Mini graph">{`${comps.length} ${comps.length === 1 ? 'box' : 'boxes'}, ${lines} ${lines === 1 ? 'link' : 'links'} from spec ${specNum(ctx.chosen) || ctx.chosen.title}\u2019s plan.${added ? ` ${added} added.` : ''}`}</Cp>
      </>
    );
    footer = <Foot id="mini-graph" href={specHref(ctx.chosen)}>Open graph</Foot>;
  }
  return <Frame id="mini-graph" state={state} frame={frame} chip={state === 'error' ? errChip : null} footer={footer} source={specLabel(ctx.chosen)}><Content>{body}</Content></Frame>;
}

function Tickets({ frame, ctx }) {
  const view = useEndpoint(specPath('/api/view', ctx.chosen), 0);
  const r = use(ctx.chosen ? [ctx.specs, view] : [ctx.specs]);
  let state = r.state; let body; let footer;
  const t = view.data && view.data.tickets;
  if (state === 'ready' && !(t && t.items && t.items.length)) state = 'empty';
  if (state === 'loading') body = <Loading id="tickets" />;
  else if (state === 'error') body = <Failed id="tickets">The tickets could not be read: {why(r.error)}.</Failed>;
  else if (state === 'empty') body = <Empty id="tickets" href={specHref(ctx.chosen)} link="Open the spec">{ctx.chosen ? 'Tickets appear once the spec is approved.' : NO_SPEC}</Empty>;
  else {
    const items = t.items.slice(0, 4);
    const sum = ctx.chosen.tickets;
    body = (
      <>
        <div className="spine rows" data-testid="tickets-list" data-state="ready">
          <Spine n={items.length} done={0} />
          {items.map((x) => (<a key={x.id} className="row" href={specHref(ctx.chosen)} data-testid={`ticket-${String(x.id).toLowerCase()}`}><span className="mono m" style={{ width: 76 }}>{x.id}</span><span className="grow t">{clip(x.title, 60)}</span></a>))}
        </div>
        <Cp title="Tickets">{`${t.epic ? `${clip(t.epic, 50)}: ` : ''}${t.items.length} ${t.items.length === 1 ? 'ticket' : 'tickets'}${sum && sum.done != null ? `, ${sum.done} done` : ''}.`}</Cp>
      </>
    );
    footer = <Foot id="tickets" href={specHref(ctx.chosen)}>Open tickets</Foot>;
  }
  return <Frame id="tickets" state={state} frame={frame} chip={state === 'error' ? errChip : null} footer={footer} source={specLabel(ctx.chosen)}><Content>{body}</Content></Frame>;
}

const money = (n) => `$${Number(n || 0).toFixed(2)}`;
const count = (n) => Number(n).toLocaleString('en-US');
// What the cost tile says it is pointing at: the model this instance is connected to and where it runs (`deepseek-v4-flash-0731 · runs on mithra`).
const modelSource = (cost) => (cost && cost.models.length ? cost.models.map((m) => `${m.name || 'an unnamed model'} · ${m.where ? `runs on ${m.where}` : 'host not set'}`).join(' + ') : 'No model is set in the settings');
function Cost({ frame, ctx }) {
  const view = useEndpoint(specPath('/api/view', ctx.chosen), ctx.tick);
  const r = use(ctx.chosen ? [ctx.specs, view] : [ctx.specs]);
  const samples = useRef([]);
  const h = view.data && view.data.header;
  const cost = h && h.cost;
  const spend = cost && cost.kind === 'api' ? cost.usd : null;
  useEffect(() => { if (spend !== null) { const s = samples.current; if (s[s.length - 1] !== spend) { s.push(spend); if (s.length > 12) s.shift(); } } }, [spend]);
  let state = r.state; let body; let footer;
  if (state === 'ready' && !h) state = 'empty';
  if (state === 'loading') body = <Loading id="cost" />;
  else if (state === 'error') body = <Failed id="cost">The cost could not be read: {why(r.error)}.</Failed>;
  else if (state === 'empty') body = <Empty id="cost" href="/library" link="Open the library">{NO_SPEC}</Empty>;
  else {
    const c = cost || { kind: 'unknown', models: [], usd: null, tokensIn: null, tokensOut: null, calls: h.calls || 0 };
    const own = c.models.some((m) => m.kind === 'self-hosted');
    const hosts = [...new Set(c.models.filter((m) => m.kind === 'self-hosted').map((m) => m.where))].join(', ');
    const pts = spend === null ? [] : samples.current.length && samples.current[samples.current.length - 1] === spend ? samples.current : [...samples.current, spend];
    const pct = c.kind === 'api' && h.maxUsd > 0 ? Math.round((c.usd / h.maxUsd) * 100) : 0;
    const tokens = c.tokensIn !== null && c.tokensOut !== null ? `${count(c.tokensIn)} in · ${count(c.tokensOut)} out · ${count(c.calls)} ${c.calls === 1 ? 'call' : 'calls'}` : `${count(c.calls)} ${c.calls === 1 ? 'call' : 'calls'}, token counts not recorded`;
    body = (
      <>
        {c.kind === 'self-hosted' ? <div className="num" data-testid="cost-number">$0{' '}<small>self-hosted ({hosts})</small></div>
          : c.kind === 'api' ? <div className="num" data-testid="cost-number">{money(c.usd)}{' '}<small>{own ? `plus $0 on ${hosts}, ` : ''}of {money(h.maxUsd)} budget</small></div>
            : <div className="num" data-testid="cost-number" style={{ font: 'var(--t-h1)' }}>cost: not measured</div>}
        {c.kind === 'api' ? <CostChart samples={pts} budget={h.maxUsd} /> : null}
        <p className="sub" data-testid="cost-tokens">{tokens}</p>
        {own ? <p className="sub" data-testid="cost-electricity">electricity: {c.electricity}</p> : null}
        <Cp title="Cost">{c.kind === 'unknown' ? `No price is set for this model, so no dollar figure is shown. ${h.calls || 0} of ${h.maxCalls} model calls used.` : c.kind === 'api' ? `${pct}% of the budget spent, ${h.calls || 0} of ${h.maxCalls} model calls.` : `Tokens on our own hosts cost nothing. ${h.calls || 0} of ${h.maxCalls} model calls used.`}</Cp>
      </>
    );
    footer = <Foot id="cost" href={specHref(ctx.chosen)}>Open spec</Foot>;
  }
  return <Frame id="cost" state={state} frame={frame} chip={state === 'error' ? errChip : null} footer={footer} source={cost ? modelSource(cost) : null}><Content>{body}</Content></Frame>;
}

function Connections({ frame }) {
  const conns = useEndpoint('/api/connections', 0);
  const r = use([conns]);
  let state = r.state; let body; let footer;
  const list = (conns.data && conns.data.connections) || [];
  if (state === 'ready' && !list.length) state = 'empty';
  if (state === 'loading') body = <Loading id="connections" />;
  else if (state === 'error') body = <Failed id="connections">The connections could not be read: {why(r.error)}.</Failed>;
  else if (state === 'empty') body = <Empty id="connections">No connector is set up.</Empty>;
  else {
    const items = list.map((c) => ({ service: c.service, label: c.label || c.service, state: c.state, ok: c.state === 'connected' }));
    const okN = items.filter((i) => i.ok).length;
    body = (
      <>
        <ConnHub items={items} />
        <div className="toolbar" style={{ gap: 6 }} data-testid="connections-chips">{items.map((i) => <span key={i.service} className={`st ${i.ok ? 'ok' : 'bad'}`} data-testid={`conn-${i.service}`}>{i.label} {i.ok ? 'connected' : i.state === 'needs reconnect' ? 'needs reconnect' : 'needs setup'}</span>)}</div>
        <Cp title="Connections">{`${okN} of ${items.length} connected.`}</Cp>
      </>
    );
    footer = <Foot id="connections" href="/connections">Open connections</Foot>;
  }
  return <Frame id="connections" state={state} frame={frame} chip={state === 'error' ? errChip : null} footer={footer} source={list.length ? list.map((c) => c.label || c.service).join(' \u00b7 ') : conns.state === 'ready' ? 'No connections set up' : null}><Content>{body}</Content></Frame>;
}

function Tests({ frame, ctx }) {
  const tests = useEndpoint(specPath('/api/tests', ctx.chosen, 'spec'), 0);
  const r = use(ctx.chosen ? [ctx.specs, tests] : [ctx.specs]);
  let state = r.state; let body; let footer;
  const runs = (tests.data && tests.data.runs) || [];
  if (state === 'ready' && !runs.length) state = 'empty';
  if (state === 'loading') body = <Loading id="tests" />;
  else if (state === 'error') {
    const github = tests.state === 'error' && tests.error && tests.error.status === 502;
    body = <Failed id="tests">{github ? 'GitHub could not be read, so the checks cannot be shown. For example, the connection may not have the Checks permission.' : `The checks could not be read: ${why(r.error)}.`}</Failed>;
  } else if (state === 'empty') {
    const reason = tests.data && tests.data.reason;
    body = ctx.chosen && reason
      ? <Empty id="tests" href="/connections" link="Open connections">{GH_LINE}</Empty>
      : <Empty id="tests">{ctx.chosen ? 'No checks have run on this spec\u2019s pull requests yet.' : NO_SPEC}</Empty>;
  } else {
    const n = (c) => runs.filter((x) => x.conclusion === c).length;
    const firstFail = runs.find((x) => x.conclusion === 'fail');
    const link = (runs.find((x) => x.link) || {}).link;
    body = (
      <>
        <div className="num" data-testid="tests-number">{n('pass')}<small>of {runs.length} pass</small></div>
        <TestBars runs={runs} label={`Checks on the spec's pull requests: ${n('pass')} pass, ${n('fail')} fail, ${n('pending')} pending, ${n('skipped')} skipped`} />
        <p className="sub" data-testid="tests-caption">{`${n('fail')} failing, ${n('pending')} pending, ${n('skipped')} skipped.${firstFail ? ` Failing: ${clip(firstFail.name, 30)}.` : ''}`}</p>
      </>
    );
    footer = link && /^https:\/\//.test(link) ? <Foot id="tests" href={link} external>Open checks</Foot> : <Foot id="tests" href={specHref(ctx.chosen)}>Open spec</Foot>;
  }
  return <Frame id="tests" state={state} frame={frame} chip={state === 'error' ? errChip : null} footer={footer} source={prSource(ctx)} explain={'Checks on this spec\u2019s PRs: one bar per check run, red is failing.'}><Content>{body}</Content></Frame>;
}

function Activity({ frame, ctx }) {
  const act = useEndpoint(specPath('/api/activity', ctx.chosen, 'spec'), 0);
  const r = use(ctx.chosen ? [ctx.specs, act] : [ctx.specs]);
  let state = r.state; let body; let footer;
  const entries = (act.data && act.data.entries) || [];
  if (state === 'ready' && !entries.length) state = 'empty';
  if (state === 'loading') body = <Loading id="activity" />;
  else if (state === 'error') body = <Failed id="activity">The activity could not be read: {why(r.error)}.</Failed>;
  else if (state === 'empty') {
    body = ctx.chosen && act.data && act.data.reason
      ? <Empty id="activity" href="/connections" link="Open connections">{GH_LINE}</Empty>
      : <Empty id="activity">{ctx.chosen ? 'Nothing has changed on this spec yet.' : NO_SPEC}</Empty>;
  }
  else {
    const head = entries[0];
    body = (
      <>
        <ActivityFlow entries={entries} />
        <ActivityFlow entries={entries} vertical />
        {act.data.reason ? <p className="sub" data-testid="activity-reason">{GH_LINE} <a href="/connections" style={{ color: 'var(--fg3)' }}>Open connections</a></p> : null}
        <Cp title="Activity">{`${ago(head.when)}: ${head.who || 'someone'} ${head.what}.`}</Cp>
      </>
    );
    footer = head.link && /^https:\/\//.test(head.link) ? <Foot id="activity" href={head.link} external>Open activity</Foot> : <Foot id="activity" href={specHref(ctx.chosen)}>Open spec</Foot>;
  }
  return <Frame id="activity" state={state} frame={frame} chip={state === 'error' ? errChip : null} footer={footer} source={prSource(ctx)}><Content>{body}</Content></Frame>;
}

const VIEWS = { 'spec-progress': Progress, 'open-questions': Questions, 'mini-graph': Graph, tickets: Tickets, cost: Cost, connections: Connections, tests: Tests, activity: Activity };

// An error inside one tile (a bad answer, a bug) is that tile's error state; the home goes on.
class Guard extends Component {
  constructor(p) { super(p); this.state = { failed: null }; }
  static getDerivedStateFromError(failed) { return { failed }; }
  render() {
    if (!this.state.failed) return this.props.children;
    const { id, frame } = this.props;
    return <Frame id={id} state="error" frame={frame} chip={errChip}><Failed id={id}>This tile could not be drawn: {why(this.state.failed)}.</Failed></Frame>;
  }
}

export function Tile({ id, frame, ctx }) {
  const View = VIEWS[id];
  if (!View) return null;
  return <Guard id={id} frame={frame}><View frame={frame} ctx={ctx} /></Guard>;
}
