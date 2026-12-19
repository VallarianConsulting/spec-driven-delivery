// The small live diagrams of the tiles, drawn as the approved reference draws them (docs/dashboard/reference/home.html, from ink-orbit-features.tsx):
// same viewBoxes, same classes (their CSS is in styles/shell.css), same motion values. Only the numbers and words come from the dashboard's data.
import { useEffect, useId, useRef, useState } from 'react';
import { motion, useReducedMotion } from 'motion/react';

const EASE = [0.2, 0.7, 0.2, 1];
const clip = (s, n) => { const t = String(s ?? ''); return t.length > n ? `${t.slice(0, n - 1)}…` : t; };
const Logo = ({ size = 16 }) => (<svg width={size} height={size} viewBox="0 0 24 24"><path d="M3 21V3h4.2l9.6 12.2V3H21v18h-4.2L7.2 8.8V21z" fill="currentColor" /></svg>);

/** Spec progress: the ring, its centre is "answered/total". */
export function Ring({ done, total, label }) {
  const reduced = useReducedMotion();
  const len = 326.7;
  const frac = total > 0 ? Math.min(1, done / total) : 0;
  const off = +(len * (1 - frac)).toFixed(1);
  return (
    <svg className="ring" viewBox="0 0 120 120" width="112" height="112" style={{ '--len': len, '--off': off, flex: 'none' }} role="img" aria-label={`${done}/${total} ${label}`} data-testid="progress-ring">
      <circle className="bg" cx="60" cy="60" r="52" />
      <motion.circle className="fg" cx="60" cy="60" r="52" transform="rotate(-90 60 60)" style={{ animation: 'none' }}
        initial={{ strokeDashoffset: reduced ? off : len }} animate={{ strokeDashoffset: off }} transition={{ duration: reduced ? 0 : 1.2, ease: EASE }} />
      <text x="60" y="60" textAnchor="middle" dominantBaseline="central" style={{ fill: 'var(--fg)', font: '600 26px var(--sans)' }}>{done}/{total}</text>
    </svg>
  );
}

// ---- Mini graph ----------------------------------------------------------------------------------------------------------
const CHAR = 6.7; // one 11px mono character, in px; the diagram is drawn at the tile's own width so 1 unit is 1 px and text never needs scaling
const NODE_H = 34; const GAP = 14;

/** A box name as at most two lines of at most `cpl` characters, broken after - _ . / or a space where it can; { lines, whole }. */
export function wrapLabel(name, cpl) {
  const t = String(name ?? '');
  if (t.length <= cpl) return { lines: [t], whole: true };
  const parts = t.match(/[^-_./ ]+[-_./ ]?|[-_./ ]/g) || [t];
  const lines = ['']; let whole = true;
  for (let p of parts) {
    while (p.length) {
      const cur = lines[lines.length - 1];
      if (cur.length + p.length <= cpl) { lines[lines.length - 1] = cur + p; p = ''; } else if (!cur && p.length > cpl) { lines[lines.length - 1] = p.slice(0, cpl); p = p.slice(cpl); if (lines.length === 2 && p) { whole = false; p = ''; } else if (p) lines.push(''); } else if (lines.length === 1) { lines.push(''); } else { whole = false; p = ''; }
    }
  }
  if (!whole) { const l = lines[1] || lines[0]; lines[lines.length - 1] = `${l.slice(0, Math.max(1, cpl - 1))}\u2026`; }
  return { lines: lines.filter((x) => x !== '' ), whole };
}

function useWidth(ref) {
  const [w, setW] = useState(300);
  useEffect(() => {
    const el = ref.current; if (!el || typeof ResizeObserver === 'undefined') return undefined;
    const set = () => { const x = Math.floor(el.getBoundingClientRect().width); if (x > 0) setW((o) => (o === x ? o : x)); };
    set();
    const ro = new ResizeObserver(set); ro.observe(el);
    return () => ro.disconnect();
  }, [ref]);
  return w;
}

/** Mini graph: the boxes of the architecture in their stages. Drawn at the tile's own width: left to right when every stage fits with its names
 *  whole (two lines at most), otherwise top to bottom, so names are never cut to a few letters; a name that is still too long carries a title. */
export function MiniGraph({ arch, label }) {
  const holder = useRef(null);
  const W = useWidth(holder);
  const reduced = useReducedMotion();
  const comps = (arch && arch.components) || [];
  const byId = new Map(comps.map((c) => [c.id, c]));
  const stages = (arch && arch.stages && arch.stages.length ? arch.stages : [{ ids: comps.map((c) => c.id) }])
    .map((s) => s.ids.filter((id) => byId.has(id))).filter((s) => s.length);
  const longest = Math.max(4, ...comps.map((c) => String(c.label || c.id).length));
  const cpl = Math.max(6, Math.min(12, Math.ceil(longest / 2)));
  const nodeW = Math.round(cpl * CHAR + 14);
  const pos = new Map();
  let H; let lr = stages.length * nodeW + (stages.length - 1) * GAP <= W - 4;
  const tallest = Math.max(1, ...stages.map((s) => Math.min(s.length, 4)));
  if (lr) {
    const w = Math.min(120, Math.floor((W - 4 - (stages.length - 1) * GAP) / stages.length));
    const x0 = Math.round((W - (stages.length * w + (stages.length - 1) * GAP)) / 2);
    H = Math.max(110, tallest * (NODE_H + 10) + 10);
    stages.forEach((ids, c) => ids.slice(0, 4).forEach((id, r) => { const n = Math.min(ids.length, 4); pos.set(id, { x: x0 + c * (w + GAP), y: Math.round(H / 2 + (r - (n - 1) / 2) * (NODE_H + 10)), w }); }));
  } else {
    const per = Math.max(1, Math.floor((W - 4 + GAP) / (nodeW + GAP)));
    const w = Math.min(160, Math.floor((W - 4 - (per - 1) * GAP) / per));
    let row = 0;
    stages.forEach((ids) => { for (let i = 0; i < ids.length; i += per) { const chunk = ids.slice(i, i + per); const x0 = Math.round((W - (chunk.length * w + (chunk.length - 1) * GAP)) / 2); chunk.forEach((id, k) => pos.set(id, { x: x0 + k * (w + GAP), y: 4 + row * (NODE_H + 22) + NODE_H / 2, w })); row += 1; } });
    H = 4 + row * (NODE_H + 22) - 22 + 4;
  }
  const edges = ((arch && arch.edges) || []).filter(([a, b]) => pos.has(a) && pos.has(b) && a !== b);
  const path = (a, b) => {
    const p = pos.get(a); const q = pos.get(b);
    if (lr && q.x > p.x) { const x1 = p.x + p.w; const mx = (q.x - x1) / 2; return `M${x1} ${p.y} C${x1 + mx} ${p.y} ${x1 + mx} ${q.y} ${q.x} ${q.y}`; }
    if (!lr && q.y > p.y) { const y1 = p.y + NODE_H / 2; const y2 = q.y - NODE_H / 2; const my = (y2 - y1) / 2; return `M${p.x + p.w / 2} ${y1} C${p.x + p.w / 2} ${y1 + my} ${q.x + q.w / 2} ${y1 + my} ${q.x + q.w / 2} ${y2}`; }
    return null;
  };
  const w2 = (id) => pos.get(id).w;
  return (
    <div ref={holder} style={{ width: '100%' }}>
      <svg className="dg diagram" viewBox={`0 0 ${W} ${H}`} role="img" aria-label={label} data-testid="mini-graph" data-state="ready" data-layout={lr ? 'across' : 'down'}>
        {edges.map(([a, b], i) => {
          const d = path(a, b); if (!d) return null;
          const live = byId.get(a).new || byId.get(b).new;
          return (
            <g key={`${a}-${b}`}>
              <path className={`e${live ? ' flow' : ''}`} d={d} />
              {live && !reduced ? <circle r="2.2" className="pkt"><animateMotion dur={`${2.5 + (i % 2) * 0.3}s`} repeatCount="indefinite" path={d} /></circle> : null}
            </g>
          );
        })}
        {[...pos.entries()].map(([id, p]) => {
          const full = String(byId.get(id).label || id);
          const { lines, whole } = wrapLabel(full, Math.max(4, Math.floor((p.w - 14) / CHAR)));
          return (
            <motion.g key={id} className="n2" data-testid={`graph-node-${id}`} initial={reduced ? false : { opacity: 0, scale: 0.9 }} animate={{ opacity: 1, scale: 1 }} transition={{ duration: reduced ? 0 : 0.6, ease: EASE }} style={{ transformBox: 'fill-box', transformOrigin: 'center' }}>
              {whole ? null : <title>{full}</title>}
              <rect x={p.x} y={p.y - NODE_H / 2} width={p.w} height={NODE_H} rx="6" className={`node ${byId.get(id).new ? 'ok' : ''}`} />
              <text x={p.x + p.w / 2} y={p.y} textAnchor="middle" dominantBaseline="central" fontSize="11" fontFamily="var(--mono)" fill="var(--fg2)">
                {lines.map((l, i) => <tspan key={i} x={p.x + p.w / 2} y={p.y + (i - (lines.length - 1) / 2) * 13}>{l}</tspan>)}
              </text>
            </motion.g>
          );
        })}
      </svg>
    </div>
  );
}

/** Tickets: the dashed spine with a packet, one dot per ticket (rows are 48px, as the reference's). */
export function Spine({ n, done }) {
  const reduced = useReducedMotion();
  const h = Math.max(48, n * 48);
  const last = 24 + (n - 1) * 48;
  return (
    <svg width="16" height={h} viewBox={`0 0 16 ${h}`} aria-hidden="true">
      {n > 1 ? <path d={`M8,24 V${last}`} className="flow dash" fill="none" /> : null}
      {Array.from({ length: n }, (_, i) => <circle key={i} cx="8" cy={24 + i * 48} r="4" fill="var(--panel)" stroke={i < done ? 'var(--grn)' : 'var(--rule4)'} strokeWidth="1.2" />)}
      {n > 1 && !reduced ? <circle r="2.2" className="pkt"><animateMotion dur="2.2s" repeatCount="indefinite" path={`M8,24 V${last}`} /></circle> : null}
    </svg>
  );
}

/** Tests: one bar per check run, newest first. State is the bar's look AND its word (never colour alone). */
export function TestBars({ runs, label }) {
  const shown = runs.slice(0, 8);
  const word = { pass: 'ok', fail: 'fail', pending: 'wait', skipped: 'skip' };
  return (
    <svg className="dg diagram" viewBox="0 0 240 92" role="img" aria-label={label} data-testid="tests-bars" data-state="ready">
      <path d="M0 70.5H240" stroke="var(--rule)" />
      {shown.map((r, i) => {
        const x = 6 + i * 30; const c = r.conclusion;
        const fill = c === 'fail' ? 'var(--red2)' : c === 'pass' ? 'var(--fg4)' : 'none';
        const stroke = c === 'pending' ? 'var(--fg4)' : c === 'skipped' ? 'var(--rule4)' : 'none';
        return (
          <g key={`${r.pr}-${r.name}-${i}`} data-testid={`testbar-${i}`} data-state={c} data-run={r.name}>
            <rect x={x} y="30" width="18" height="40" rx="2" fill={fill} opacity={c === 'pass' ? 0.55 : 1} stroke={stroke} strokeDasharray={c === 'pending' ? '3 3' : undefined} />
            <text x={x + 9} y="26" textAnchor="middle" fontSize="9" fontFamily="var(--mono)" fill={c === 'fail' ? 'var(--red-soft)' : 'var(--fg3)'}>{word[c] || c}</text>
            <text x={x + 9} y="86" textAnchor="middle" fontSize="10" fontFamily="var(--mono)" fill="var(--fg3)">{String(i + 1).padStart(2, '0')}</text>
          </g>
        );
      })}
    </svg>
  );
}

/** Cost: the Insights chart (viewBox 300x136): spend as a share of the budget, one point per reading while the page is open, the budget as the dashed marker. */
export function CostChart({ samples, budget }) {
  const id = useId().replace(/:/g, '');
  const reduced = useReducedMotion();
  const [hover, setHover] = useState(null);
  const n = samples.length;
  const pts = (n === 1 ? [samples[0], samples[0]] : samples).map((v, i, a) => [14 + (272 * i) / (a.length - 1), 116 - Math.min(1, budget > 0 ? v / budget : 0) * 102]);
  const line = pts.map((p, i) => (i === 0 ? `M${p[0].toFixed(1)},${p[1].toFixed(1)}` : `C${((pts[i - 1][0] + p[0]) / 2).toFixed(1)},${pts[i - 1][1].toFixed(1)} ${((pts[i - 1][0] + p[0]) / 2).toFixed(1)},${p[1].toFixed(1)} ${p[0].toFixed(1)},${p[1].toFixed(1)}`)).join(' ');
  const last = pts[pts.length - 1];
  const at = hover === null ? last : pts[hover];
  const pct = budget > 0 ? Math.round(((hover === null ? samples[n - 1] : samples[Math.min(hover, n - 1)]) / budget) * 100) : 0;
  const onMove = (e) => {
    const r = e.currentTarget.getBoundingClientRect();
    const x = ((e.clientX - r.left) / r.width) * 300;
    let b = 0; pts.forEach((q, i) => { if (Math.abs(q[0] - x) < Math.abs(pts[b][0] - x)) b = i; });
    setHover(b);
  };
  return (
    <svg className="dg diagram scrub" viewBox="0 0 300 136" role="img" aria-label="Spend against the budget" data-testid="cost-chart" data-state="ready" onPointerMove={onMove} onPointerLeave={() => setHover(null)}>
      <defs><linearGradient id={`${id}a`} x1="0" y1="0" x2="0" y2="1"><stop offset="0" stopColor="var(--fg2)" stopOpacity=".12" /><stop offset="1" stopColor="var(--fg2)" stopOpacity="0" /></linearGradient></defs>
      {[32.5, 65, 97.5].map((y) => <line key={y} x1="14" x2="286" y1={y} y2={y} stroke="var(--rule)" />)}
      <path d={`${line} L${last[0].toFixed(1)},116 L14,116 Z`} fill={`url(#${id}a)`} />
      <motion.path d={line} fill="none" stroke="var(--fg2)" strokeWidth="1.4" opacity=".85" style={{ animation: 'none' }}
        initial={{ pathLength: reduced ? 1 : 0 }} animate={{ pathLength: 1 }} transition={{ duration: reduced ? 0 : 1.8, ease: [0.4, 0.1, 0.2, 1] }} />
      <line x1="14" x2="286" y1="14" y2="14" stroke="var(--track)" strokeDasharray="2 3" />
      <text x="286" y="10" textAnchor="end" fontSize="8.5" fill="var(--fg3)" fontFamily="var(--mono)">BUDGET</text>
      {hover !== null ? <line x1={at[0]} x2={at[0]} y1="8" y2="116" stroke="var(--fg2)" strokeOpacity=".35" /> : <circle cx={at[0]} cy={at[1]} r="7" fill="var(--fg2)" opacity=".15" className="glow" />}
      <circle cx={at[0]} cy={at[1]} r="3.2" fill="var(--panel)" stroke="var(--fg2)" strokeWidth="1.5" />
      <g transform={`translate(${Math.min(Math.max(at[0], 40), 260)},${at[1] < 34 ? at[1] + 22 : at[1] - 12})`}>
        <rect x="-40" y="-14" width="80" height="20" rx="2" fill="var(--fg2)" />
        <text x="0" y="-1" textAnchor="middle" fontSize="7.5" fill="var(--bg)" fontFamily="var(--mono)" data-testid="cost-tip">{pct}% of budget</text>
      </g>
    </svg>
  );
}

const AV = [[58, 38], [104, 22], [150, 40], [46, 92], [146, 114]];
const initials = (who) => { const w = String(who || '?').replace(/[^A-Za-z0-9 _-]/g, '').split(/[ _-]+/).filter(Boolean); return (w.length > 1 ? w[0][0] + w[1][0] : (w[0] || '?').slice(0, 2)).toUpperCase(); };

/** Activity: the people (and tools) that changed the spec flow through Speckter into the newest report sheet. */
export function ActivityFlow({ entries, vertical }) {
  const id = useId().replace(/:/g, '');
  const reduced = useReducedMotion();
  const people = [];
  for (const e of entries) { const w = e.who || 'unknown'; if (!people.some((p) => p.who === w)) people.push({ who: w, e }); if (people.length === AV.length) break; }
  const head = entries[0];
  const recent = (e) => Date.now() - Date.parse(e.when || '') < 864e5;
  const body = (
    <>
      <defs><radialGradient id={`${id}g`} cx="320" cy="110" r="190" gradientUnits="userSpaceOnUse"><stop offset="0" stopColor="var(--cy-a07)" /><stop offset="1" stopColor="var(--cy-a07)" stopOpacity="0" /></radialGradient></defs>
      <rect x="0" y="0" width="640" height="178" fill={`url(#${id}g)`} />
      <g>
        {people.map((p, i) => <line key={`l${i}`} x1={AV[i][0]} y1={AV[i][1]} x2="104" y2="70" stroke="var(--track)" strokeDasharray="2 3" />)}
        <g transform="translate(91,57)"><rect width="26" height="26" rx="5" className="node" /><g transform="translate(5,5)" style={{ color: 'var(--fg2)' }}><Logo /></g></g>
        {people.map((p, i) => {
          const [cx, cy] = AV[i]; const tip = `${p.who} · ${clip(p.e.what, 28)}`; const tw = Math.min(190, 24 + tip.length * 4.6);
          return (
            <g key={p.who} className="av" tabIndex={0} role="img" aria-label={`${p.who} · ${p.e.what}`} data-testid={`activity-person-${i}`}>
              <circle cx={cx} cy={cy} r="11" fill="var(--fg2)" stroke="var(--rule3)" strokeWidth="1" />
              <circle cx={cx} cy={cy} r="10.5" fill="none" stroke="var(--panel)" strokeWidth="1.5" />
              <text x={cx} y={cy + 0.5} textAnchor="middle" dominantBaseline="central" fontSize="8" fontWeight="700" fill="var(--bg)" fontFamily="var(--mono)">{initials(p.who)}</text>
              <circle cx={cx + 8} cy={cy + 8} r="2.6" fill={recent(p.e) ? 'var(--grn)' : 'var(--dim2)'} stroke="var(--panel)" className={recent(p.e) ? 'presence' : ''} />
              <g className="av-tip" transform={`translate(${cx},${cy - 18})`}><rect x={-tw / 2} y="-14" width={tw} height="22" rx="2" fill="var(--fg2)" /><text x="0" y="1" textAnchor="middle" fontSize="7.5" fill="var(--bg)" fontFamily="var(--sans)">{tip}</text></g>
            </g>
          );
        })}
      </g>
      <path d="M117,67 C196,67 210,100 262,100" className="flow" />
      <path d="M117,73 C186,73 206,120 262,120" className="flow dash" />
      <path d="M378,100 C412,100 418,86 450,86" className="flow" />
      <path d="M378,120 C412,120 418,134 450,134" className="flow dash" />
      {reduced ? null : [['M117,67 C196,67 210,100 262,100', 2.2, 0], ['M117,73 C186,73 206,120 262,120', 2.8, 0.35], ['M378,100 C412,100 418,86 450,86', 2.2, 0.7], ['M378,120 C412,120 418,134 450,134', 2.8, 1.05]].map(([d, dur, begin]) => (
        <circle key={d} r="2.2" className="pkt"><animateMotion dur={`${dur}s`} begin={`${begin}s`} repeatCount="indefinite" path={d} /></circle>))}
      <g transform="translate(262,88)">
        <rect x="-4" y="-4" width="124" height="52" rx="8" fill="none" stroke="var(--rule)" className="glow" />
        <rect width="116" height="44" rx="6" className="node" />
        <g transform="translate(13,14)" style={{ color: 'var(--fg2)' }}><Logo /></g>
        <text x="36" y="26" fontSize="8.5" letterSpacing="1.4" fontWeight="600" fill="var(--fg4)" fontFamily="var(--sans)">SPEC</text>
        <path d="M100 18l4 4-4 4" fill="none" stroke="var(--dim2)" strokeWidth="1.3" />
      </g>
      <g transform="translate(474,20)" opacity="0.5"><g className="sheet"><rect width="138" height="102" rx="3" fill="var(--panel)" stroke="var(--track)" /></g></g>
      <g transform="translate(462,30)" opacity="0.75"><g className="sheet"><rect width="138" height="102" rx="3" fill="var(--panel)" stroke="var(--track)" /></g></g>
      <g transform="translate(450,40)"><g className="sheet sheet-new">
        <rect width="138" height="102" rx="3" fill="var(--panel)" stroke="var(--track)" />
        <text x="10" y="16" fontSize="7.5" fill="var(--fg3)" fontFamily="var(--mono)">{`${head.type} · ${head.event}`}</text>
        <text x="10" y="32" fontSize="7.5" fill="var(--fg2)" fontFamily="var(--sans)">{clip(head.what, 26)}</text>
        {[18, 26, 14, 30, 22, 34].map((h, i) => <rect key={i} x={12 + i * 13} y={92 - h} width="8" height={h} fill="var(--fg2)" opacity={0.25 + i * 0.12} />)}
        <path d="M92 64h34M92 72h28M92 80h32" stroke="var(--track)" strokeWidth="2.5" />
      </g></g>
    </>
  );
  const label = `${people.map((p) => p.who).join(', ')} changed the spec; the newest change is ${head.what}`;
  return vertical
    ? <svg className="dg diagram gv-v" viewBox="236 20 394 150" role="img" aria-label={label} data-testid="activity-flow-p" data-state="live">{body}</svg>
    : <svg className="dg diagram gv-h" viewBox="0 0 640 178" role="img" aria-label={label} data-testid="activity-flow-d" data-state="live">{body}</svg>;
}

const SLOTS = [
  { box: [51, 19], path: 'M133,75 H108 V34 H81', y: 13 },
  { box: [51, 101], path: 'M133,75 H108 V116 H81', y: 144 },
  { box: [219, 19], path: 'M167,75 H192 V34 H219', y: 13 },
  { box: [219, 101], path: 'M167,75 H192 V116 H219', y: 144 },
];
const ToolIcon = ({ service }) => (
  <g fill="none" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" strokeLinejoin="round">
    {service === 'linear' ? (<><rect x="-6" y="-6" width="12" height="12" rx="1.5" /><path d="M-6 -2h12M-6 2h12M-1.5 -6v12" /></>)
      : service === 'github' ? <path d="M-6.5 4 -2 -5h4l4.5 9zm2.4 0h9.2M-2 -5l4.5 9" />
        : <circle cx="0" cy="0" r="5" />}
  </g>
);

/** Connections: the integrations hub (viewBox 300x150), one tool at a time (1.7s each); under reduce motion it says "N of M connected". */
export function ConnHub({ items }) {
  const reduced = useReducedMotion();
  const shown = items.slice(0, 4);
  const okN = shown.filter((i) => i.ok).length;
  return (
    <svg className="dg diagram" viewBox="0 0 300 150" role="group" aria-label="Connections" data-testid="sync-hub" data-state={okN === shown.length ? 'syncing' : 'attention'}>
      {shown.map((it, i) => <path key={`p${i}`} d={SLOTS[i].path} className={`flow hubp hubp${i}`} style={{ animationDelay: `${i * 1.7}s` }} />)}
      {reduced ? null : shown.map((it, i) => <circle key={`k${i}`} r="2.2" className="pkt hubk" style={{ animationDelay: `${i * 1.7}s` }}><animateMotion dur="1.1s" repeatCount="indefinite" path={SLOTS[i].path} /></circle>)}
      <g transform="translate(133,58)"><rect width="34" height="34" rx="7" className="node" /><g transform="translate(8,8)" style={{ color: 'var(--fg2)' }}><Logo size={18} /></g></g>
      {shown.map((it, i) => {
        const [x, y] = SLOTS[i].box;
        return (
          <g key={it.service} className="tool hubt" style={{ animationDelay: `${i * 1.7}s` }} tabIndex={0} role="img" aria-label={`${it.label}: ${it.state}`} data-testid={`hub-${it.service}`} data-state={it.ok ? 'ok' : 'error'}>
            <rect x={x} y={y} width="30" height="30" rx="6" className={`node${it.ok ? '' : ' bad'}`} />
            <g transform={`translate(${x + 15},${y + 15})`} style={{ color: 'var(--fg2)' }}><ToolIcon service={it.service} /></g>
            <text x={x + 15} y={SLOTS[i].y} textAnchor="middle" fontSize="9" fill="var(--fg3)" fontFamily="var(--sans)" className="hubl" style={{ animationDelay: `${i * 1.7}s` }}>{it.label}</text>
          </g>
        );
      })}
      {shown.map((it, i) => <text key={`c${i}`} x="150" y="112" textAnchor="middle" fontSize="9" fill={it.ok ? 'var(--fg3)' : 'var(--red-soft)'} fontFamily="var(--mono)" className="hubl" style={{ animationDelay: `${i * 1.7}s` }}>{it.ok ? `syncing · ${it.service}` : 'needs setup'}</text>)}
      <text x="150" y="112" textAnchor="middle" fontSize="9" fill="var(--fg3)" fontFamily="var(--mono)" className="hubi">{okN} of {shown.length} connected</text>
    </svg>
  );
}
