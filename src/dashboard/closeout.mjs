// Spec 008 FR-785: what the close-out screen shows, built from the closed spec's own record. Pure over what it is
// given: the ticket states are already read (or not) by the caller, so this never waits on the network.
import { summarize } from '../discover/ticket-status.mjs';
import { summaryOf, titleOf, STAKES_SHORT } from '../discover/library.mjs';
import { stakesOf } from '../discover/stakes.mjs';
import { readArch } from './arch.mjs';

export const CLOSED_LINKS = [
  { label: 'Final graph', href: '/api/report/architecture.svg', file: 'architecture.svg' },
  { label: 'Written spec', href: '/api/report/spec.md', file: 'spec.md' },
  { label: 'Tech stack', href: '/api/report/stack.md', file: 'stack.md' },
  { label: 'Build prompt', href: '/api/report/build-prompt.md', file: 'build-prompt.md' },
];

export function closeOutView({ state, dir, local, byId = null, pending = false }) {
  const c = state.closed;
  const sk = stakesOf(state);
  let parts = 0;
  try { const a = readArch(dir); parts = a && Array.isArray(a.components) ? a.components.length : 0; } catch { /* no graph */ }
  const t = summarize(local, byId);
  return {
    by: { kind: c.by === 'agent' ? 'agent' : 'human', name: c.by === 'agent' ? null : c.name || null },
    at: c.at,
    archived: !!state.archived,
    title: titleOf(state, dir.split('/').pop()),
    summary: summaryOf(state),
    stakesLabel: sk ? STAKES_SHORT[sk] : null,
    parts,
    tickets: { total: t.total, done: t.done, known: t.known, pending: !!pending, top: t.top, items: t.items },
    links: CLOSED_LINKS.map(({ label, href, file }) => ({ label, href, file })),
    version: state.version || 1,
  };
}
