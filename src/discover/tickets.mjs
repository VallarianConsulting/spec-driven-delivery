// FR-742 (Eric 2026-12-16): at Done the build is broken into tickets under one epic. Derived from the plan the
// spec model wrote at Done (its ordered tasks, each with requirement ids, component and proving test), plus the
// spec's own record (requirements, cards, bindings). Always written as files; created in a tracker only when the
// project configures one, and never twice (created ids are recorded).
import { readFileSync, existsSync } from 'node:fs';
import { join, basename } from 'node:path';
import { safeWrite } from './safe-write.mjs';
import { reportDir } from './report.mjs';
import { deriveRequirements } from './engine.mjs';
import { squash, isSentence } from './plain.mjs';
import { shapeTickets, frontEnds, frontEndLine } from './shapes.mjs';
import { connectionClient, connectionTracker, QUERIES } from '../connectors/linear.mjs';
import { withMark, findMarked } from '../connectors/marker.mjs';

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
  const screens = frontEnds(state).map((f) => ({ ...f, component: (plan.frontEnd || []).find((x) => x.box === f.box)?.component }));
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
    // Spec 015 FR-1404, FR-1405: a task on a screen's component says the front end its level fixed.
    const fe = screens.find((f) => f.box === t.component || f.component === t.component);
    if (fe) L.push(frontEndLine(fe.keep ? { keep: true } : { label: fe.levelLabel, stack: fe.stack }));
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
//
// VAL-1464 (FR-1100..FR-1103): the epic target. Without one the behaviour above is
// unchanged. With one, NO EPIC IS CREATED — that is the bug this fixes: a build that
// iterates on work already in the tracker used to get a second epic beside the
// first, and neither described what was actually being built.
//
//   { kind: 'parent',  id }  the tickets are created under an existing parent ticket
//   { kind: 'project', id }  the tickets are created, then attached to a Linear project
//
// The recorded EPIC id becomes the TARGET's id (FR-1102). That is what makes a rerun
// idempotent; recording a freshly-created epic instead would recreate the bug on the
// second run.
export function epicTargetFrom(flags = {}) {
  // Spec 009 FR-935, FR-942: `--epic <id or key>` is the short way to say --epic-parent, `--project <id>` the short way to say --epic-project.
  const parent = flags['epic-parent'] !== undefined ? flags['epic-parent'] : flags.epic;
  const project = flags['epic-project'] !== undefined ? flags['epic-project'] : flags.project;
  // "present but empty" is DIFFERENT from "absent". `--epic-parent ""` was an
  // explicit target that happens to be blank; treating it as no target would run
  // the push and create an epic anyway, which is the bug this fixes.
  const given = (v) => v !== undefined && String(v).trim() !== '';
  const hasParent = parent !== undefined;
  const hasProject = project !== undefined;
  if (hasParent && hasProject) {
    throw new Error('an epic target is ONE of two kinds: --epic-parent <id> (a parent ticket) or --epic-project <id> (a Linear project), not both');
  }
  if (!hasParent && !hasProject) return null;
  if (hasParent) {
    if (!given(parent)) throw new Error('--epic-parent needs an id; an empty target is not "no target"');
    return { kind: 'parent', id: String(parent).trim() };
  }
  if (!given(project)) throw new Error('--epic-project needs an id; an empty target is not "no target"');
  return { kind: 'project', id: String(project).trim() };
}

export async function pushTickets(set, dir, client, { epicTarget = null, epicInfo = null, onCreated = null } = {}) {
  const rd = reportDir(dir);
  const f = join(rd, 'tickets.json');
  const rec = (existsSync(f) && readJson(f)) || { created: {} };
  rec.created = rec.created || {};
  const save = () => safeWrite(rd, 'tickets.json', JSON.stringify(rec, null, 2) + '\n');
  const folder = basename(dir);

  // FR-1100: with a target, createEpic is never called.
  if (!rec.created.EPIC) {
    rec.created.EPIC = epicTarget ? epicTarget.id : await client.createEpic(set.epic);
    // FR-936: recorded straight after it is created, so a failure on the next call loses nothing.
    if (epicInfo || epicTarget) rec.epic = { ...(rec.epic || {}), id: rec.created.EPIC, existing: !!epicTarget, kind: epicTarget ? epicTarget.kind : 'issue', ...(epicInfo || {}) };
    save();
  }

  // FR-936: the tickets of this spec that already sit under the epic (found by their hidden marker) are recorded, not created again.
  const ctx = { kind: epicTarget ? epicTarget.kind : 'issue', folder, targetId: rec.created.EPIC };
  const todo = set.tickets.filter((t) => !rec.created[t.id]);
  if (todo.length && client.listExisting) {
    const found = await client.listExisting(rec.created.EPIC, ctx, todo.map((t) => t.id));
    for (const [tid, id] of found) { rec.created[tid] = id; }
    if (found.size) save();
  }

  for (const t of set.tickets) {
    if (rec.created[t.id]) continue;
    // A Linear Project is not a parent (FR-1103): a ticket made for a project gets NO parent. (Before this, the project's id was
    // passed as the parent, which Linear rejects or leaves unattached.) The project itself travels in ctx.targetId.
    const id = await client.createChild(t, ctx.kind === 'project' ? null : rec.created.EPIC, ctx);
    // FR-1103: a project is NOT a parent. The children are created first, then
    // attached to the project. Passing one where the other belongs is accepted
    // silently by the tracker, which is why the two are separate kinds.
    // (A client that creates in the project at once, createsInProject, needs no second call.)
    if (epicTarget && epicTarget.kind === 'project' && !client.createsInProject) {
      if (typeof client.attachToProject !== 'function') {
        throw new Error('an --epic-project target needs a tracker client with attachToProject(); a github tracker has no projects, so use --epic-parent');
      }
      await client.attachToProject(id, epicTarget.id);
    }
    rec.created[t.id] = id;
    save();
    if (onCreated) onCreated(t.id, id);
  }
  save();
  return rec.created;
}

// The real trackers. GitHub: the gh CLI (epic issue + child issues, each child listed in the epic as a task line).
// Linear: GraphQL with LINEAR_API_KEY, children created with parentId.
export function trackerClient(tracker, { env = process.env, run, fetch: fetchImpl = globalThis.fetch, store = null, useApiKey = false, endpoints, folder = null, makeBase = null, sessionOpts = {} } = {}) {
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
    if (!tracker.team) throw new Error('tracker.team (Linear team id) is required');
    // Spec 009 FR-941: with a connection the call is `Authorization: Bearer <token>`; LINEAR_API_KEY stays as the way in when
    // there is no connection, or when --use-api-key is given. A connection that cannot be read says so (and how to reset it).
    if (store && !useApiKey) {
      const rec = store.read('linear');
      if (rec) return connectionTracker(makeBase ? makeBase() : connectionClient(store, { fetch: fetchImpl, endpoints, ...sessionOpts }), tracker, { folder: folder || 'spec' });
    }
    const key = env.LINEAR_API_KEY;
    if (!key) throw new Error(store && !useApiKey ? 'tracker linear needs a connection (run `spec connect linear`) or LINEAR_API_KEY in the environment' : 'tracker linear needs LINEAR_API_KEY in the environment');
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
    // FR-1103: attaching to a project is a DIFFERENT call from parenting, so it is
    // a different method rather than a flag on createChild.
    const mark = folder || 'spec';
    return {
      marks: true,
      createEpic: (e) => create(`Epic: ${e.title}`, withMark(e.body, mark, 'EPIC')),
      createChild: (t, epic) => create(`${t.id}: ${t.title}`, withMark(t.body, mark, t.id), epic),
      attachToProject: (id, projectId) => q('mutation($i: IssueUpdateInput!){ issueUpdate(input:$i){ issue { id } } }', { i: { id, projectId } }),
      states,
      // FR-936: the tickets of this spec already under the epic (or in the project), found by their marker.
      async listExisting(epic, ctx, ids) {
        const nodes = []; let after = null;
        for (let i = 0; i < 200; i++) {
          const d = ctx.kind === 'project' ? (await q(QUERIES.ProjectIssues, { id: ctx.targetId, after })).project.issues : (await q(QUERIES.Children, { id: epic, after })).issue.children;
          nodes.push(...d.nodes);
          if (!d.pageInfo.hasNextPage) break;
          after = d.pageInfo.endCursor;
        }
        return findMarked(nodes, mark, ids);
      },
    };
  }
  throw new Error(`unknown tracker kind "${tracker.kind}": github or linear`);
}
