// Spec 006 stage 3 — lays the architecture diagram out with the adopted elkjs
// library (layered, top-down). No hand-rolled layout engine.
import ELK from 'elkjs/lib/elk.bundled.js';

const elk = new ELK();
export const CARD_W = 200;
export const CARD_W_EXTERNAL = 128; // outside services are the narrow dashed side cards of the mock
export const CARD_H = 84;
const MARGIN = 24;

export async function layoutDiagram({ components = [], edges = [] }) {
  if (!components.length) return { width: 0, height: 0, nodes: [], edges: [] };
  const ids = new Set(components.map((c) => c.id));
  const good = edges.filter(([a, b]) => ids.has(a) && ids.has(b) && a !== b);
  const graph = {
    id: 'root',
    layoutOptions: {
      'elk.algorithm': 'layered',
      'elk.direction': 'DOWN',
      'elk.spacing.nodeNode': '48',
      'elk.layered.spacing.nodeNodeBetweenLayers': '48',
      'elk.edgeRouting': 'ORTHOGONAL',
      'elk.padding': `[top=${MARGIN},left=${MARGIN},bottom=${MARGIN},right=${MARGIN}]`,
    },
    children: components.map((c) => ({ id: c.id, width: c.external ? CARD_W_EXTERNAL : CARD_W, height: CARD_H })),
    edges: good.map(([a, b], i) => ({ id: `e${i}`, sources: [a], targets: [b] })),
  };
  const out = await elk.layout(graph);
  return {
    width: Math.ceil(out.width),
    height: Math.ceil(out.height),
    nodes: out.children.map((n) => ({ id: n.id, x: Math.round(n.x), y: Math.round(n.y), w: n.width, h: n.height })),
    edges: out.edges.map((e, i) => {
      const s = e.sections?.[0];
      const pts = s ? [s.startPoint, ...(s.bendPoints || []), s.endPoint] : [];
      return { from: good[i][0], to: good[i][1], points: pts.map((p) => ({ x: Math.round(p.x), y: Math.round(p.y) })) };
    }),
  };
}
