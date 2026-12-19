// The Converge animation (spec 006, ported from the approved mock): dots fly in to the outline of each box, the boxes fade in, new text decodes
// from glyphs into the words. It runs for 1.5 s after an answer changed the graph or the spec, and never when the person asked for reduced motion.
// The animation is a small store of its own, so only the pieces that move (a box, a paragraph, the canvas) draw again on each frame.
const clamp = (x) => Math.max(0, Math.min(1, x));
const DUR = 1500;
const IDLE = { running: false, finished: false, t: 1, decode: 1, parts: null };
let snap = IDLE;
let raf = 0;
const subs = new Set();
const emit = (next) => { snap = next; for (const f of subs) f(); };
export const subscribeAnim = (f) => { subs.add(f); return () => subs.delete(f); };
export const getAnim = () => snap;

// the points the dots fly to: 46 around the outline of each box
function targets(nodes) {
  const pts = [];
  for (const n of nodes) {
    for (let i = 0; i < 46; i++) {
      const sx = i / 46; const per = 2 * (n.w + n.h); const d = sx * per;
      let x; let y;
      if (d < n.w) { x = n.x + d; y = n.y; } else if (d < n.w + n.h) { x = n.x + n.w; y = n.y + (d - n.w); }
      else if (d < 2 * n.w + n.h) { x = n.x + n.w - (d - n.w - n.h); y = n.y + n.h; } else { x = n.x; y = n.y + n.h - (d - 2 * n.w - n.h); }
      pts.push([x, y]);
    }
  }
  return pts;
}

export function startConverge(layout) {
  cancelAnimationFrame(raf);
  const W = Math.max(layout.width, 200); const H = layout.height;
  const parts = targets(layout.nodes || []).map(([tx, ty]) => ({ tx, ty, sx: Math.random() * W, sy: Math.random() * H, ph: Math.random() * 6.28 }));
  emit({ running: true, finished: false, t: 0, decode: 0, parts }); // the first paint is already the start state: no flash of the finished diagram
  const start = performance.now();
  const step = (now) => {
    const t = Math.min(1, (now - start) / DUR);
    if (t < 1) { emit({ ...snap, t, decode: clamp((t - 0.45) / 0.5) }); raf = requestAnimationFrame(step); return; }
    emit({ running: false, finished: true, t: 1, decode: 1, parts: null });
  };
  raf = requestAnimationFrame(step);
}

export const cardsIn = (a) => clamp((a.t - 0.7) / 0.2);
export const pop = (a) => clamp((a.t - 0.88) / 0.12);
export const GLYPHS = '01<>/{}[]#*+=~';

// one frame of the dots on the canvas
export function drawDots(cv, a) {
  const g = cv.getContext('2d'); const W = cv.width; const H = cv.height; const t = a.t;
  g.clearRect(0, 0, W, H);
  if (!a.parts) return;
  const e = 1 - Math.pow(1 - Math.min(1, t / 0.8), 3);
  const noise = (1 - e) * 40;
  g.fillStyle = `rgba(111,211,174,${0.85 - 0.6 * Math.max(0, (t - 0.8) / 0.2)})`;
  for (const p of a.parts) g.fillRect(p.sx + (p.tx - p.sx) * e + Math.sin(p.ph + t * 9) * noise, p.sy + (p.ty - p.sy) * e + Math.cos(p.ph + t * 7) * noise, 1.6, 1.6);
}
