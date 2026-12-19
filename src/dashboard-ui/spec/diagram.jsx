// The architecture picture, shared by the desktop column and the phone Graph tab: boxes placed from the layout (laid out by elkjs on the server,
// in the view), edges as svg. Spec 007 FR-764 (Eric 2026-12-17): SHAPE says what a box is, COLOUR says its state. Five true geometric families.
import { useEffect, useRef, useSyncExternalStore } from 'react';
import { s, MONO } from './css.js';
import { subscribeAnim, getAnim, cardsIn, pop, drawDots } from './converge.js';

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
  circle: { word: 'Actor', tag: 'circle', geo: (z) => ({ cx: z / 2, cy: z / 2, r: z / 2 - 3 }) },
  square: { word: 'Code', tag: 'rect', geo: (z) => ({ x: 3, y: 3, width: z - 6, height: z - 6, rx: Math.round(z / 8) }) },
  hexagon: { word: 'Data', tag: 'polygon', geo: (z) => ({ points: pts([[3, z / 2], [z * 0.27, 3], [z * 0.73, 3], [z - 3, z / 2], [z * 0.73, z - 3], [z * 0.27, z - 3]]) }) },
  diamond: { word: 'Outside', tag: 'polygon', geo: (z) => ({ points: pts([[z / 2, 2], [z - 2, z / 2], [z / 2, z - 2], [2, z / 2]]) }) },
  triangle: { word: 'Timing', tag: 'polygon', geo: (z) => ({ points: pts([[z / 2, 3], [z - 2, z - 4], [2, z - 4]]) }) },
};
// Colour is state only: green = new (we build it), grey = already exists, amber = still has open checklist questions (wins when open > 0).
const STATES = {
  new: { word: 'New', stroke: '#6FD3AE', fill: '#12251F', ink: '#9BE5C8' },
  existing: { word: 'Existing', stroke: '#5A6472', fill: '#1F2630', ink: '#E6EAF0' },
  open: { word: 'Open', stroke: '#E3A73B', fill: '#2A2110', ink: '#F3D08A' },
};
const SHAPE_SIZE = 48; // at least a 44px tap target
const stateOf = (c) => ((c.open || 0) > 0 ? 'open' : (c.new ? 'new' : 'existing'));

function Shape({ family, state, size, dashed, extra = '' }) {
  const f = FAMILIES[family]; const st = STATES[state];
  const Tag = f.tag;
  return (
    <svg data-role="shape" data-family={family} data-state={state} width={size} height={size} viewBox={`0 0 ${size} ${size}`} aria-hidden="true"
      style={s(`fill: ${st.fill}; stroke: ${st.stroke}; stroke-width: 2; stroke-linejoin: round${state === 'new' ? '; filter: drop-shadow(0 0 6px rgba(111,211,174,0.55))' : ''}${extra}`)}>
      <Tag {...f.geo(size)} data-part="geometry" strokeDasharray={dashed ? '5 4' : undefined} />
    </svg>
  );
}

// The key under the graph (desktop and phone): the 5 shapes with one word each, the 3 colours with one word each.
export function Legend() {
  const item = 'display: inline-flex; align-items: center; gap: 6px';
  return (
    <div style={s(`display: flex; flex-wrap: wrap; gap: 8px 16px; justify-content: center; padding: 10px 12px; font-family: ${MONO}; font-size: 11px; color: #8B95A3`)} data-role="legend">
      {Object.entries(FAMILIES).map(([fam, f]) => <span key={fam} style={s(item)} data-role="legend-shape" data-family={fam}><Shape family={fam} state="existing" size={18} />{f.word}</span>)}
      {Object.entries(STATES).map(([state, st]) => <span key={state} style={s(item)} data-role="legend-colour" data-state={state}><span style={s(`width: 10px; height: 10px; border-radius: 50%; background: ${st.stroke}; display: inline-block`)} />{st.word}</span>)}
    </div>
  );
}

const useAnim = () => useSyncExternalStore(subscribeAnim, getAnim);

// The dots of the Converge animation, drawn on a canvas over the boxes.
function Dots({ W, H }) {
  const a = useAnim(); const ref = useRef(null);
  useEffect(() => { if (ref.current && a.running) drawDots(ref.current, a); });
  return <canvas ref={ref} style={s(`position: absolute; left: 0; top: 0; width: ${W}px; height: ${H}px; display: ${a.running ? 'block' : 'none'}; pointer-events: none`)} data-converge="" width={W} height={H} aria-hidden="true" />;
}

function Edge({ a, e, i, W, H, prefix, animated }) {
  const anim = useAnim();
  const from = a.components.find((c) => c.id === e.from); const to = a.components.find((c) => c.id === e.to);
  const id = `${prefix}${i}`;
  const d = e.points.map((p, k) => `${k ? 'L' : 'M'} ${p.x} ${p.y}`).join(' ');
  const op = animated && anim.running ? { opacity: String(cardsIn(anim)) } : null;
  return (
    <svg role="img" aria-label={`From ${from?.label} to ${to?.label}`} width={W} height={H} viewBox={`0 0 ${W} ${H}`} data-edge={`${e.from}>${e.to}`}
      style={{ ...s('position: absolute; left: 0; top: 0; overflow: visible; fill: none; stroke: #5A6472; stroke-width: 2; stroke-linecap: round; stroke-linejoin: round; pointer-events: none'), ...op }}>
      <defs><marker id={id} orient="auto" markerWidth={5} markerHeight={5} refX={2} refY={2} overflow="visible"><path d="M0 0 L4 2 L0 4 Z" fill="#5A6472" stroke="none" /></marker></defs>
      <path d={d} markerEnd={`url(#${id})`} />
    </svg>
  );
}

function Box({ c, n, animated, onPick, hit }) {
  const anim = useAnim();
  const isNew = !!c.new;
  const name = c.short || c.label;
  const pos = `position: absolute; left: ${n.x}px; top: ${n.y}px; width: ${n.w}px; height: ${n.h}px; box-sizing: border-box;`;
  const kindAttrs = c.kind ? { 'data-kind': c.kind, 'data-shape': c.shape || '', 'data-open': String(c.open || 0) } : {};
  const count = c.kind ? <span style={s(`position: absolute; top: -4px; left: calc(50% + 14px); min-width: 16px; height: 16px; box-sizing: border-box; padding: 0 4px; border-radius: 8px; font-size: 11px; line-height: 14px; text-align: center; background: ${c.open ? '#E3A73B' : '#1B2129'}; color: ${c.open ? '#0B0E12' : '#8B95A3'}; border: 1px solid ${c.open ? '#E3A73B' : '#2F3743'}`)} data-role="open-count" title={`${c.open || 0} open question${c.open === 1 ? '' : 's'}`}>{String(c.open || 0)}</span> : null;
  // while the animation runs the box fades in (a new one pops); after it, a new box keeps its green glow
  const move = animated && anim.running ? { opacity: String(isNew ? pop(anim) : cardsIn(anim)), transform: `scale(${isNew ? 0.85 + 0.15 * pop(anim) : 1})`, ...(isNew ? { boxShadow: `0 0 ${Math.round(24 * pop(anim))}px rgba(111,211,174,0.55)` } : null) }
    : (animated && anim.finished && isNew ? { boxShadow: '0 0 24px rgba(111,211,174,0.55)' } : null);
  const common = { 'data-card': c.id, 'data-new': isNew ? 'true' : 'false', 'data-external': c.external ? 'true' : 'false', title: c.label, ...kindAttrs, onClick: () => onPick(c) };
  const hitEl = hit ? <span data-role="hit" aria-hidden="true" /> : null;
  if (c.kind && KIND_SHAPE[c.kind]) {
    // Spec 007 / FR-764 (Eric 2026-12-17): the shape (its family, coloured by state) on top, the 1-2 word label under it.
    const state = stateOf(c); const [family, dashed] = KIND_SHAPE[c.kind];
    const sx = Math.round((n.w - SHAPE_SIZE) / 2);
    return (
      <div {...common} data-state={state} style={{ ...s(`${pos} display: block; color: ${STATES[state].ink}; cursor: pointer`), ...move }}>
        <Shape family={family} state={state} size={SHAPE_SIZE} dashed={dashed} extra={`; position: absolute; left: ${sx}px; top: 0; overflow: visible; pointer-events: none`} />
        <span style={s(`position: absolute; top: ${SHAPE_SIZE + 4}px; left: 0; right: 0; height: ${n.h - SHAPE_SIZE - 4}px; display: flex; align-items: flex-start; justify-content: center; text-align: center; font-size: 12px; line-height: 1.2; overflow-wrap: anywhere`)} data-role="short-label">{name}</span>
        {count}{hitEl}
      </div>
    );
  }
  return (
    <div {...common} style={{ ...s(`${pos} padding: 6px; display: flex; align-items: center; justify-content: center; text-align: center; background: ${isNew ? '#12251F' : '#151A21'}; border: 1px ${c.external && !isNew ? 'dashed' : 'solid'} ${isNew ? '#6FD3AE' : '#2F3743'}; border-radius: 6px; ${isNew ? 'color: #9BE5C8; box-shadow: 0 0 24px rgba(111,211,174,0.55);' : (c.external ? 'color: #B6BFCB;' : '')} cursor: pointer`), ...move }}>
      <span data-role="short-label">{isNew ? `${name}  +new` : name}</span>
      {count}{hitEl}
    </div>
  );
}

// `animated`: the desktop picture plays the Converge animation; the phone one does not. `hit`: the phone adds a 44px tap area to each box.
export function Diagram({ a, prefix, onPick, animated = false, hit = false, innerRef, innerStyle }) {
  const L = a.layout;
  const W = Math.max(L.width, 200);
  const nodeBy = Object.fromEntries(L.nodes.map((n) => [n.id, n]));
  return (
    <div ref={innerRef} style={{ ...s(`position: relative; width: ${W}px; height: ${L.height}px; margin: 0 auto; font-family: ${MONO}; font-size: 13px`), ...innerStyle }} data-role="diagram">
      {L.edges.map((e, i) => <Edge key={`${e.from}>${e.to}:${i}`} a={a} e={e} i={i} W={W} H={L.height} prefix={prefix} animated={animated} />)}
      {a.components.map((c) => <Box key={c.id} c={c} n={nodeBy[c.id]} animated={animated} onPick={onPick} hit={hit} />)}
      {animated ? <Dots W={W} H={L.height} /> : null}
    </div>
  );
}
