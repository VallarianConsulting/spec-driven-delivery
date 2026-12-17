// Spec 009 FR-933..FR-943: the Linear client that works through a stored connection. It asks a token source for the token on
// every call, so a refresh (FR-937) is the source's business and the callers never hold a token.
import { linearQuery, ConnectError } from './linear-oauth.mjs';
import { LINEAR_ENDPOINTS } from './constants.mjs';

const Q = {
  Identity: 'query Identity { viewer { id name displayName } organization { id name urlKey } }',
  Teams: 'query Teams { teams(first: 100) { nodes { id key name } } }',
  TeamProjects: 'query TeamProjects($teamId: String!) { team(id: $teamId) { id projects(first: 100) { nodes { id name state } } } }',
  Project: 'query Project($id: String!) { project(id: $id) { id name state teams { nodes { id } } } }',
  Epic: 'query Epic($id: String!) { issue(id: $id) { id identifier title archivedAt team { id } } }',
  Children: 'query Children($id: String!, $after: String) { issue(id: $id) { id children(first: 100, after: $after) { nodes { id identifier title description } pageInfo { hasNextPage endCursor } } } }',
  ProjectIssues: 'query ProjectIssues($id: String!, $after: String) { project(id: $id) { id issues(first: 100, after: $after) { nodes { id identifier title description } pageInfo { hasNextPage endCursor } } } }',
  IssueCreate: 'mutation IssueCreate($input: IssueCreateInput!) { issueCreate(input: $input) { success issue { id identifier url } } }',
  IssueAttachments: 'query IssueAttachments($id: String!) { issue(id: $id) { id attachments { nodes { id url } } } }',
  AttachmentCreate: 'mutation AttachmentCreate($input: AttachmentCreateInput!) { attachmentCreate(input: $input) { success attachment { id } } }',
  States: 'query States($ids: [ID!]) { issues(first: 250, filter: { id: { in: $ids } }) { nodes { id state { name type } } } }',
};

export class TargetError extends Error {
  constructor(message) { super(message); this.name = 'TargetError'; this.exit = 2; }
}

export class LinearClient {
  /** @param {{ token: () => Promise<string>|string, fetch?: Function, endpoints?: object, workspace?: string }} o */
  constructor({ token, fetch: fetchFn = globalThis.fetch, endpoints = LINEAR_ENDPOINTS, workspace = null, request = null }) {
    this.token = token;
    this.fetch = fetchFn;
    this.endpoints = endpoints;
    this.workspace = workspace; // the name of the workspace the connection is to, for messages
    this.custom = request; // T-923 wraps the request with refresh and retry
  }

  async q(op, variables = {}) {
    if (this.custom) return this.custom(op, Q[op], variables);
    return linearQuery(this.fetch, this.endpoints.graphql, await this.token(), op, Q[op], variables);
  }

  async identity() { const d = await this.q('Identity'); return { user: { id: d.viewer.id, name: d.viewer.displayName || d.viewer.name }, workspace: { id: d.organization.id, name: d.organization.name } }; }
  async teams() { return (await this.q('Teams')).teams.nodes; }
  async projects(teamId) { return (await this.q('TeamProjects', { teamId })).team.projects.nodes; }

  // A thing that is not in this workspace answers "not found" (the token cannot see it): that is the answer, not a crash.
  async tryGet(op, variables) {
    try { return await this.q(op, variables); } catch (e) { if (/Entity not found/i.test(e.message)) return null; throw e; }
  }
  async project(id) { const d = await this.tryGet('Project', { id }); return d && d.project; }
  async epic(idOrKey) { const d = await this.tryGet('Epic', { id: idOrKey }); return d && d.issue; }

  async pages(op, variables, pick) {
    const out = []; let after = null;
    for (let i = 0; i < 200; i++) {
      const d = await this.q(op, { ...variables, after });
      const conn = pick(d);
      out.push(...conn.nodes);
      if (!conn.pageInfo.hasNextPage) return out;
      after = conn.pageInfo.endCursor;
    }
    throw new TargetError('Linear listed more than 20000 tickets under the target: refusing to scan them all');
  }
  children(epicId) { return this.pages('Children', { id: epicId }, (d) => d.issue.children); }
  projectIssues(projectId) { return this.pages('ProjectIssues', { id: projectId }, (d) => d.project.issues); }

  async createIssue(input) { const d = await this.q('IssueCreate', { input }); if (!d.issueCreate || !d.issueCreate.success) throw new ConnectError('Linear did not create the ticket', 'create_failed'); return d.issueCreate.issue; }
  async attachments(issueId) { return (await this.q('IssueAttachments', { id: issueId })).issue.attachments.nodes; }
  async createAttachment(input) { const d = await this.q('AttachmentCreate', { input }); return d.attachmentCreate.attachment; }
  async states(ids) {
    const d = await this.q('States', { ids });
    return new Map(((d.issues && d.issues.nodes) || []).filter((n) => n && n.state).map((n) => [n.id, { name: n.state.name, type: n.state.type }]));
  }
}

// -- the workspace check (FR-934) and the epic checks (FR-935, FR-942) ----------------------------------------------------
const where = (ws) => `the connection is to workspace "${ws}"`;

/** The team the config names (by id or key), or a TargetError that says it is not in this workspace. Nothing is created by this. */
export async function resolveTeam(client, tracker) {
  const teams = await client.teams();
  const want = String(tracker.team || '');
  const t = teams.find((x) => x.id === want || String(x.key).toLowerCase() === want.toLowerCase());
  if (!t) throw new TargetError(`tracker.team "${want}" is not in the Linear workspace "${client.workspace}": ${where(client.workspace)}, so nothing was created. Pick a team of that workspace with \`spec connect linear\`.`);
  return t;
}

/**
 * Checks the target before anything is created. Returns { team, project, epic } resolved (ids).
 * Refusals name which one is wrong and the workspace the connection is to.
 */
export async function checkTarget(client, tracker, { epicOverride = null, projectOverride = null } = {}) {
  const team = await resolveTeam(client, tracker);
  const out = { team, project: null, epic: null };
  const projectId = projectOverride || tracker.project || null;
  if (projectId) {
    const p = await client.project(projectId);
    if (!p || !(p.teams.nodes || []).some((t) => t.id === team.id)) throw new TargetError(`the project "${projectId}" is not a project of team ${team.key} in the Linear workspace "${client.workspace}": ${where(client.workspace)}, so nothing was created.`);
    out.project = p;
  }
  const epicRef = epicOverride || tracker.epic || null;
  if (epicRef && (tracker.epic_kind || 'issue') === 'issue') {
    const e = await client.epic(epicRef);
    if (!e) throw new TargetError(`the epic "${epicRef}" is not in the Linear workspace "${client.workspace}": ${where(client.workspace)}, so nothing was created.`);
    out.epic = e;
  }
  return out;
}

/** A client for the stored connection. The token comes from the store on every call (T-923 adds refresh in front of this). */
export function connectionClient(store, { fetch: fetchFn, endpoints, requestWith = null } = {}) {
  const rec = store.read('linear');
  if (!rec) throw new ConnectError('Linear is not connected: run `spec connect linear` first', 'not_connected');
  if (rec.needsReconnect) throw new ConnectError('the Linear connection needs to be made again: run `spec connect linear`', 'needs_reconnect');
  return new LinearClient({ token: () => store.read('linear').accessToken, fetch: fetchFn, endpoints, workspace: rec.workspace && rec.workspace.name, request: requestWith });
}
