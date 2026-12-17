// FR-742 (Eric 2026-12-16): at Done the build is broken into tickets under one epic. Derived from the plan the
// spec model wrote at Done (its ordered tasks, each with requirement ids, component and proving test), plus the
// spec's own record (requirements, cards, bindings). Always written as files; created in a tracker only when the
// project configures one, and never twice (created ids are recorded).
import { readFileSync, existsSync } from 'node:fs';
import { join } from 'node:path';
import { safeWrite } from './safe-write.mjs';
import { reportDir } from './report.mjs';
import { deriveRequirements } from './engine.mjs';
import { squash, isSentence } from './plain.mjs';
import { shapeTickets } from './shapes.mjs';

const readJson = (f) => { try { return JSON.parse(readFileSync(f, 'utf8')); } catch { return null; } };

export function buildTickets(state, dir) {
  const plan0 = readJson(join(dir, 'plan.json'));
  // Spec 007 B2: every checklist answer that implies work is its own ticket, linked to its box.
  const fromShapes = shapeTickets(state);
  const hasPlan = !!plan0 && Array.isArray(plan0.tasks) && plan0.tasks.length > 0;
  if (!hasPlan && !fromShapes.length) return null;
  const plan = hasPlan ? plan0 : { tasks: [], components: [], connections: [] };
  const frs = Object.fromEntries(deriveRequirements(state).map((f) => [f.id, f.ears]));
  const comps = Object.fromEntries((plan.components || []).map((c) => [c.id, c]));
  const calls = {};
  for (const c of plan.connections || []) (calls[c.from] = calls[c.from] || []).push(c.to);
  const cards = state.cards?.byId || {};
  const binds = state.bindings || {};
  const title = squash(String(state.idea || 'Build').split('\n')[0].slice(0, 120), state.idea);
  const epic = {
    id: 'EPIC', title,
    body: [`Final form: ${state.answers?.fullScope || '(not recorded)'}`, `v1 slice: ${state.answers?.v1slice || '(not recorded)'}`,
      `Definition of working: ${state.answers?.definitionOfWorking || state.answers?.['f-done'] || '(not recorded)'}`,
      'The full brief is report/build-prompt.md. Build the child tickets in order; a ticket is done when its test is shown running, not when it compiles.'].map((x) => squash(x, state.idea)).join('\n\n'),
  };
  const tickets = plan.tasks.map((t, i) => {
    const comp = comps[t.component];
    const card = cards[t.component];
    const builds = plan.tasks.slice(0, i).filter((p) => (calls[t.component] || []).includes(p.component)).map((p) => p.id);
    const L = [];
    // Spec 007 B4: every ticket opens with one plain sentence saying what it does and why.
    const firstFr = (t.fr || []).map((f) => frs[f]).find((x) => isSentence(x));
    const why = (firstFr && /so that (.+?)\.?$/i.exec(firstFr)?.[1]) || (card && card.does && String(card.does).replace(/\.$/, '').toLowerCase()) || 'the spec is met';
    const title0 = String(t.title || t.id).replace(/\.$/, '');
    const open = isSentence(t.summary) ? t.summary.trim() : `What and why: ${title0}${comp ? ` (in the ${comp.name || t.component} piece)` : ''}, so that ${why}.`;
    L.push(open, '');
    if (comp) L.push(`Box: ${comp.name || t.component}${comp.tool ? ` (${comp.tool})` : ''}`);
    if (card) L.push(`Does: ${card.does}`, card.inputs.length ? `In: ${card.inputs.join('; ')}` : '', card.outputs.length ? `Out: ${card.outputs.join('; ')}` : '');
    if (binds[t.component]) L.push(`Runs on (this setup): ${binds[t.component]}`);
    const reqs = (t.fr || []).map((f) => `- ${f}: ${frs[f] || '(see spec)'}`);
    if (reqs.length) L.push('', 'Requirements:', ...reqs);
    L.push('', `Done when (prove it, red first): ${t.test || '(no test recorded: ask before starting)'}`);
    if (builds.length) L.push('', `Builds on: ${builds.join(', ')}`);
    return { id: t.id, title: squash(String(t.title || t.id), state.idea).slice(0, 200), component: t.component || null, dependsOn: builds, body: squash(L.filter((x) => x !== null).join('\n').replace(/\n{3,}/g, '\n\n'), state.idea) };
  });
  return { epic, tickets: [...tickets, ...fromShapes] };
}

export function writeTicketFiles(set, dir) {
  const td = reportDir(dir, 'tickets');
  safeWrite(td, 'EPIC.md', `# ${set.epic.title}\n\n${set.epic.body}\n\n## Tickets\n${set.tickets.map((t) => `- ${t.id}: ${t.title}`).join('\n')}\n`);
  for (const t of set.tickets) safeWrite(td, `${t.id}.md`, `# ${t.id}: ${t.title}\n\nEpic: ${set.epic.title}${t.box ? `\nLinked box: ${t.box}` : ''}\n\n${t.body}\n`);
  return set.tickets.length + 1;
}

// Creates the epic and its tickets in the configured tracker (config.tracker = { kind: 'github', repo } or
// { kind: 'linear', team }). `client` does the calls (injected in tests): createEpic(epic) -> id, createChild(ticket, epicId) -> id.
// Ids already recorded in tickets.json are skipped, so a rerun never duplicates.
export async function pushTickets(set, dir, client) {
  const rd = reportDir(dir);
  const f = join(rd, 'tickets.json');
  const rec = (existsSync(f) && readJson(f)) || { created: {} };
  rec.created = rec.created || {};
  if (!rec.created.EPIC) rec.created.EPIC = await client.createEpic(set.epic);
  for (const t of set.tickets) if (!rec.created[t.id]) { rec.created[t.id] = await client.createChild(t, rec.created.EPIC); safeWrite(rd, 'tickets.json', JSON.stringify(rec, null, 2) + '\n'); }
  safeWrite(rd, 'tickets.json', JSON.stringify(rec, null, 2) + '\n');
  return rec.created;
}

// The real trackers. GitHub: the gh CLI (epic issue + child issues, each child listed in the epic as a task line).
// Linear: GraphQL with LINEAR_API_KEY, children created with parentId.
export function trackerClient(tracker, { env = process.env, run, fetch: fetchImpl = globalThis.fetch } = {}) {
  if (!tracker || !tracker.kind) return null;
  if (tracker.kind === 'github') {
    if (!/^[\w.-]+\/[\w.-]+$/.test(String(tracker.repo || ''))) throw new Error('tracker.repo must be owner/name');
    const gh = (args) => run('gh', args);
    return {
      async createEpic(e) { return (await gh(['issue', 'create', '--repo', tracker.repo, '--title', `Epic: ${e.title}`, '--body', e.body])).trim(); },
      async createChild(t, epic) { return (await gh(['issue', 'create', '--repo', tracker.repo, '--title', `${t.id}: ${t.title}`, '--body', `Part of ${epic}\n\n${t.body}`])).trim(); },
    };
  }
  if (tracker.kind === 'linear') {
    const key = env.LINEAR_API_KEY;
    if (!key) throw new Error('tracker linear needs LINEAR_API_KEY in the environment');
    if (!tracker.team) throw new Error('tracker.team (Linear team id) is required');
    const q = async (query, variables) => {
      const r = await fetchImpl('https://api.linear.app/graphql', { method: 'POST', headers: { 'content-type': 'application/json', authorization: key }, body: JSON.stringify({ query, variables }) });
      const j = await r.json(); if (j.errors) throw new Error(`linear: ${j.errors[0].message}`); return j.data;
    };
    const create = async (title, description, parentId) => (await q('mutation($i: IssueCreateInput!){ issueCreate(input:$i){ issue { id identifier } } }', { i: { teamId: tracker.team, title, description, ...(parentId ? { parentId } : {}) } })).issueCreate.issue.id;
    // Spec 008 FR-786: read the state of tickets already created (ids from report/tickets.json): Map(id -> { name, type }).
    const states = async (ids) => {
      const d = await q('query($ids: [ID!]) { issues(first: 250, filter: { id: { in: $ids } }) { nodes { id state { name type } } } }', { ids });
      return new Map(((d.issues && d.issues.nodes) || []).filter((n) => n && n.state).map((n) => [n.id, { name: n.state.name, type: n.state.type }]));
    };
    return { createEpic: (e) => create(`Epic: ${e.title}`, e.body), createChild: (t, epic) => create(`${t.id}: ${t.title}`, t.body, epic), states };
  }
  throw new Error(`unknown tracker kind "${tracker.kind}": github or linear`);
}
