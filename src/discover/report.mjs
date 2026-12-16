// FR-741 (Eric 2026-12-16): the report written at Done. The final architecture graph as a picture, the tech
// stack, and one self-contained build prompt a builder agent can be handed cold. Everything is ASSEMBLED from
// what the spec recorded (answers, graph, cards, bindings, plan); no model writes any of it, so nothing new is
// invented at the end.
import { readFileSync, existsSync, mkdirSync, lstatSync, realpathSync } from 'node:fs';
import { join } from 'node:path';
import { safeWrite } from './safe-write.mjs';
import { readArch } from '../dashboard/arch.mjs';
import { layoutDiagram } from '../dashboard/layout.mjs';
import { renderV2 } from './v2.mjs';
import { withCards, cardsStale } from './cards.mjs';

const esc = (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
const cell = (s) => String(s ?? '').replace(/\|/g, '\\|').replace(/\n/g, ' ');

// The graph as a standalone SVG, drawn from the same elkjs layout the dashboard uses.
export async function graphSvg(arch) {
  const comps = arch?.components || [];
  if (!comps.length) return '<svg xmlns="http://www.w3.org/2000/svg" width="320" height="60"><rect width="100%" height="100%" fill="#0E1116"/><text x="16" y="36" fill="#8B95A3" font-family="sans-serif" font-size="14">no graph recorded</text></svg>\n';
  const L = await layoutDiagram({ components: comps, edges: arch.edges || [] });
  const by = Object.fromEntries(L.nodes.map((n) => [n.id, n]));
  const out = [`<svg xmlns="http://www.w3.org/2000/svg" width="${L.width}" height="${L.height}" viewBox="0 0 ${L.width} ${L.height}" font-family="Inter, Helvetica, Arial, sans-serif">`,
    `<defs><marker id="a" markerWidth="6" markerHeight="6" refX="3" refY="3" orient="auto"><path d="M0 0 L6 3 L0 6 Z" fill="#5A6472"/></marker></defs>`,
    `<rect width="100%" height="100%" fill="#0E1116"/>`];
  for (const e of L.edges) if (e.points.length) out.push(`<path d="${e.points.map((p, k) => `${k ? 'L' : 'M'} ${p.x} ${p.y}`).join(' ')}" fill="none" stroke="#5A6472" stroke-width="1.5" marker-end="url(#a)"/>`);
  for (const c of comps) {
    const n = by[c.id]; if (!n) continue;
    out.push(`<rect x="${n.x}" y="${n.y}" width="${n.w}" height="${n.h}" rx="6" fill="#151A21" stroke="#2F3743" ${c.external ? 'stroke-dasharray="4 3"' : ''}/>`);
    out.push(`<text x="${n.x + n.w / 2}" y="${n.y + n.h / 2 + 4}" text-anchor="middle" font-size="11" fill="${c.external ? '#B6BFCB' : '#E6EAF0'}">${esc(c.label.length > 34 ? c.label.slice(0, 33) + '…' : c.label)}</text>`);
  }
  out.push('</svg>');
  return out.join('\n') + '\n';
}

export function stackMd(state, arch) {
  const comps = arch?.components || [];
  if (!comps.length) return '# Tech stack\n\n_no graph recorded: there is nothing to list_\n';
  const cards = state.cards?.byId || {};
  const b = state.bindings || {};
  const L = ['# Tech stack', '', '| Box | What it does | Key choices | Where it runs |', '|---|---|---|---|'];
  for (const c of comps) {
    const k = cards[c.id];
    L.push(`| ${cell(c.label)} | ${cell(k ? k.does : '_(no card)_')} | ${cell(k && k.choices.length ? k.choices.join('; ') : '_(none recorded)_')} | ${cell(b[c.id] || '_(not bound)_')} |`);
  }
  return L.join('\n') + '\n';
}

const BUILDER_RULES = [
  'You are the builder. This brief is complete: build exactly what it says, to its full final-form scope for the v1 slice it names, and do not re-derive or re-decide anything it records.',
  'Where it is silent or contradicts itself, stop and ask; never guess and never invent a fact, a price, a vendor or a machine.',
  'Each box in Build components is one deployable piece; its card is its contract (what it does, what goes in and out, who calls it, what it keeps, its key choices). Keep the boxes and their interfaces; file layout inside a box is yours to choose.',
  'Machines are roles. Use "Where it runs (this setup)" for this deployment only; nothing in the code may hard-code a machine name.',
  'Write each test before the code it proves and watch it fail first. Prove the off state: every guard, check and gate must be shown refusing a bad input, not only passing a good one.',
  'Done means the Definition of working is shown running, with the command and its output, not that it builds.',
];

export function buildPromptMd(state, dir, arch) {
  const spec = withCards(renderV2(state), state, dir);
  const comps = arch?.components || [];
  const label = Object.fromEntries(comps.map((c) => [c.id, c.label]));
  const conn = (arch?.edges || []).map(([a, b]) => `- ${label[a] || a} -> ${label[b] || b}`);
  const plan = existsSync(join(dir, 'plan.md')) ? readFileSync(join(dir, 'plan.md'), 'utf8') : null;
  const L = ['# Build prompt', '', ...BUILDER_RULES.map((r) => `- ${r}`), '',
    cardsStale(state, dir) ? '> Warning: the cards below were drafted before the graph last changed.\n' : '',
    spec.replace(/^# /m, '## Spec: '), '', '## Connections', conn.length ? conn.join('\n') : '- _(none recorded)_'];
  if (plan) L.push('', '## Build plan', plan.replace(/^# /gm, '### '));
  return L.join('\n').replace(/\n{3,}/g, '\n\n') + '\n';
}

// The report folder: a real directory inside the spec folder, never a symlink (a symlinked report/ could send
// writes, and dashboard downloads, outside the spec). `sub` is a fixed child name (e.g. 'tickets').
export function reportDir(dir, sub = null) {
  const parts = sub ? ['report', sub] : ['report'];
  let p = dir;
  for (const part of parts) {
    p = join(p, part);
    let st = null;
    try { st = lstatSync(p); } catch { /* missing: created below */ }
    if (st && (st.isSymbolicLink() || !st.isDirectory())) throw new Error(`${parts.join('/')} must be a real folder inside the spec, not a link or a file`);
    if (!st) mkdirSync(p);
  }
  const real = realpathSync(p);
  if (!real.startsWith(realpathSync(dir) + '/')) throw new Error('the report folder resolves outside the spec folder');
  return real;
}

// Writes report/{architecture.svg, stack.md, build-prompt.md, README.md} into the spec folder.
export async function writeReport(state, dir) {
  const arch = readArch(dir);
  const rd = reportDir(dir);
  safeWrite(rd, 'architecture.svg', await graphSvg(arch));
  safeWrite(rd, 'stack.md', stackMd(state, arch));
  safeWrite(rd, 'build-prompt.md', buildPromptMd(state, dir, arch));
  safeWrite(rd, 'README.md', `# Report: ${String(state.idea || '').split('\n')[0].slice(0, 120)}\n\n${state.approved ? `Approved by ${state.approvedBy || '?'}.` : 'Not approved yet: this is a draft report.'}\n\n- architecture.svg: the final architecture graph\n- stack.md: each box, what it does, its key choices, where it runs\n- build-prompt.md: the full, self-contained brief for a builder\n`);
  return ['architecture.svg', 'stack.md', 'build-prompt.md', 'README.md'];
}
