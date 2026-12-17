// A stand-in Linear for the connector tests: the OAuth endpoints (authorize check, token with PKCE, refresh with the lost-answer
// window, revoke) and the slice of GraphQL the connector uses. Local HTTP, no network, no real Linear. It checks what the tool sends:
// the authorize parameters, the PKCE verifier, the scopes a token needs, and the workspace a token belongs to.
import http from 'node:http';
import { randomBytes, createHash } from 'node:crypto';

const rnd = (p) => `${p}_${randomBytes(12).toString('hex')}`;
const b64 = (buf) => Buffer.from(buf).toString('base64url');

export async function startLinear(opts = {}) {
  const S = {
    workspaces: { 'ws-1': { id: 'ws-1', name: 'Acme Inc', urlKey: 'acme' }, 'ws-2': { id: 'ws-2', name: 'Other Co', urlKey: 'other' } },
    users: { 'u-1': { id: 'u-1', name: 'Ada Lovelace', displayName: 'Ada' } },
    teams: [{ id: 'team-1', key: 'ENG', name: 'Engineering', ws: 'ws-1' }, { id: 'team-2', key: 'OPS', name: 'Operations', ws: 'ws-1' }, { id: 'team-9', key: 'OTH', name: 'Other team', ws: 'ws-2' }],
    projects: [{ id: 'proj-1', name: 'Launch', state: 'started', team: 'team-1' }, { id: 'proj-done', name: 'Old', state: 'completed', team: 'team-1' }, { id: 'proj-x', name: 'Elsewhere', state: 'started', team: 'team-9' }],
    issues: new Map(), // id -> issue
    attachments: [],
    codes: new Map(), tokens: new Map(), refreshes: new Map(), // refresh token -> { access, ws, user, usedAt, replacement }
    grantScopes: opts.grantScopes || ['read', 'issues:create'],
    scopeStyle: opts.scopeStyle || 'string', // 'string' ("read issues:create") or 'array' (apps from before Dec 2023)
    workspaceForNextAuth: 'ws-1',
    userForNextAuth: 'u-1',
    expiresIn: opts.expiresIn ?? 86399,
    requests: [], authorizes: [], tokenCalls: [], revokes: [],
    createdCount: 0,
    revokeAfterCreates: opts.revokeAfterCreates ?? null, // revoke every token after this many issueCreate calls
    failures: [], // [{ match: fn(op), status, times }]
    loseNextRefreshAnswer: false,
    seq: 0,
  };
  // Seed an epic and some children for the existing-epic tests.
  S.issues.set('epic-1', { id: 'epic-1', identifier: 'ENG-12', title: 'Existing epic', description: 'the parent', team: 'team-1', parent: null, project: null, archivedAt: null });
  S.issues.set('epic-arch', { id: 'epic-arch', identifier: 'ENG-13', title: 'Archived epic', description: '', team: 'team-1', parent: null, project: null, archivedAt: '2026-01-01T00:00:00Z' });
  S.issues.set('epic-ops', { id: 'epic-ops', identifier: 'OPS-3', title: 'Ops epic', description: '', team: 'team-2', parent: null, project: null, archivedAt: null });

  const accessFor = (ws, user, scopes) => {
    const access = rnd('lin_access'); const refresh = rnd('lin_refresh');
    S.tokens.set(access, { ws, user, scopes, expiresAt: Date.now() + S.expiresIn * 1000, revoked: false, refresh });
    S.refreshes.set(refresh, { access, ws, user, scopes, replacement: null, usedAt: null, revoked: false });
    return { access, refresh };
  };
  const tokenBody = ({ access, refresh }, scopes) => ({ access_token: access, token_type: 'Bearer', expires_in: S.expiresIn, scope: S.scopeStyle === 'array' ? scopes : scopes.join(' '), refresh_token: refresh });
  const authErr = () => ({ status: 401, body: { errors: [{ message: 'Authentication required, not authenticated', extensions: { code: 'AUTHENTICATION_ERROR' } }] } });
  const readForm = (req) => new Promise((ok) => { let d = ''; req.on('data', (c) => { d += c; }); req.on('end', () => ok(Object.fromEntries(new URLSearchParams(d)))); });
  const readJson = (req) => new Promise((ok) => { let d = ''; req.on('data', (c) => { d += c; }); req.on('end', () => { try { ok(JSON.parse(d || '{}')); } catch { ok({}); } }); });
  const json = (res, status, body) => { res.writeHead(status, { 'content-type': 'application/json' }); res.end(JSON.stringify(body)); };

  const server = http.createServer(async (req, res) => {
    const url = new URL(req.url, 'http://x');
    try {
      if (req.method === 'POST' && url.pathname === '/oauth/token') {
        const f = await readForm(req);
        S.tokenCalls.push({ ...f });
        if (f.client_secret) S.sawSecret = true;
        if (S.failTokenWith) return json(res, S.failTokenWith.status, S.failTokenWith.body || {});
        if (f.grant_type === 'authorization_code') {
          const c = S.codes.get(f.code);
          if (!c || c.used) return json(res, 400, { error: 'invalid_grant' });
          if (f.redirect_uri !== c.redirect_uri || f.client_id !== c.client_id) return json(res, 400, { error: 'invalid_grant' });
          if (!f.code_verifier || b64(createHash('sha256').update(f.code_verifier).digest()) !== c.challenge) return json(res, 400, { error: 'invalid_grant' });
          c.used = true;
          const t = accessFor(c.ws, c.user, c.scopes);
          return json(res, 200, tokenBody(t, c.scopes));
        }
        if (f.grant_type === 'refresh_token') {
          const r = S.refreshes.get(f.refresh_token);
          if (!r || r.revoked) return json(res, 400, { error: 'invalid_grant' });
          if (r.replacement) {
            // the lost-answer window: the same refresh token again within 30 minutes gets the same replacement pair
            if (Date.now() - r.usedAt < 30 * 60 * 1000) return json(res, 200, tokenBody(r.replacement, r.scopes));
            return json(res, 400, { error: 'invalid_grant' });
          }
          if (r.expired) return json(res, 400, { error: 'invalid_grant' });
          const t = accessFor(r.ws, r.user, r.scopes);
          S.tokens.get(r.access).revoked = true;
          r.replacement = t; r.usedAt = Date.now();
          S.refreshCount = (S.refreshCount || 0) + 1;
          if (S.loseNextRefreshAnswer) { S.loseNextRefreshAnswer = false; req.socket.destroy(); return undefined; }
          return json(res, 200, tokenBody(t, r.scopes));
        }
        return json(res, 400, { error: 'unsupported_grant_type' });
      }
      if (req.method === 'POST' && url.pathname === '/oauth/revoke') {
        const f = await readForm(req);
        S.revokes.push({ ...f });
        if (S.failRevokeWith) return json(res, S.failRevokeWith, {});
        const tok = S.tokens.get(f.token); const ref = S.refreshes.get(f.token);
        if (tok && !tok.revoked) { tok.revoked = true; const r = S.refreshes.get(tok.refresh); if (r) r.revoked = true; return json(res, 200, {}); }
        if (ref && !ref.revoked) { ref.revoked = true; const t = S.tokens.get(ref.access); if (t) t.revoked = true; return json(res, 200, {}); }
        return json(res, 400, {});
      }
      if (req.method === 'POST' && url.pathname === '/graphql') {
        const body = await readJson(req);
        S.requests.push({ op: body.operationName, variables: body.variables, auth: req.headers.authorization || null });
        const m = /^Bearer (.+)$/.exec(req.headers.authorization || '');
        const tok = m && S.tokens.get(m[1]);
        const fail = S.failures.find((x) => x.times > 0 && x.match(body.operationName));
        if (fail && fail.afterProcess) { // the server did the work, then the answer was a failure (a 5xx after a create)
          fail.times -= 1;
          if (tok && !tok.revoked) graph(tok, body);
          res.writeHead(fail.status, { 'content-type': 'application/json' }); return res.end('{}');
        }
        if (fail) { fail.times -= 1; res.writeHead(fail.status, { 'content-type': 'application/json', ...(fail.retryAfter ? { 'retry-after': String(fail.retryAfter) } : {}) }); return res.end('{}'); }
        if (!tok || tok.revoked || tok.expiresAt <= Date.now()) { const e = authErr(); return json(res, e.status, e.body); }
        const out = graph(tok, body);
        return json(res, out.status || 200, out.body);
      }
      res.writeHead(404); res.end('{}');
    } catch (e) { res.writeHead(500); res.end(JSON.stringify({ error: String(e.message) })); }
  });

  const gqlErr = (message, status = 200) => ({ status, body: { errors: [{ message }], data: null } });
  const ok = (data) => ({ body: { data } });
  const needs = (tok, scope) => (tok.scopes.includes(scope) ? null : { status: 200, body: { errors: [{ message: `Forbidden: the token lacks the "${scope}" scope`, extensions: { code: 'FORBIDDEN' } }] } });
  const teamsOf = (tok) => S.teams.filter((t) => t.ws === tok.ws);
  const inWs = (tok, teamId) => teamsOf(tok).some((t) => t.id === teamId);
  const nodeOf = (i) => ({ id: i.id, identifier: i.identifier, title: i.title, description: i.description });
  const page = (list, after) => { const start = after ? Number(after) : 0; const nodes = list.slice(start, start + 2); const next = start + 2; return { nodes, pageInfo: { hasNextPage: next < list.length, endCursor: String(next) } }; };

  function graph(tok, { operationName: op, variables: v = {} }) {
    const r = needs(tok, 'read');
    if (r) return r;
    switch (op) {
      case 'Identity': return ok({ viewer: S.users[tok.user], organization: S.workspaces[tok.ws] });
      case 'Teams': return ok({ teams: { nodes: teamsOf(tok).map(({ id, key, name }) => ({ id, key, name })) } });
      case 'TeamProjects': {
        if (!inWs(tok, v.teamId)) return gqlErr('Entity not found: Team');
        return ok({ team: { id: v.teamId, projects: { nodes: S.projects.filter((p) => p.team === v.teamId).map(({ id, name, state }) => ({ id, name, state })) } } });
      }
      case 'Project': {
        const p = S.projects.find((x) => x.id === v.id);
        if (!p || !inWs(tok, p.team)) return gqlErr('Entity not found: Project');
        return ok({ project: { id: p.id, name: p.name, state: p.state, teams: { nodes: [{ id: p.team }] } } });
      }
      case 'Epic': {
        const i = [...S.issues.values()].find((x) => x.id === v.id || x.identifier === v.id);
        if (!i || !inWs(tok, i.team)) return gqlErr('Entity not found: Issue');
        return ok({ issue: { id: i.id, identifier: i.identifier, title: i.title, archivedAt: i.archivedAt, team: { id: i.team } } });
      }
      case 'Children': {
        const i = [...S.issues.values()].find((x) => x.id === v.id || x.identifier === v.id);
        if (!i || !inWs(tok, i.team)) return gqlErr('Entity not found: Issue');
        const kids = [...S.issues.values()].filter((x) => x.parent === i.id);
        const p = page(kids, v.after);
        return ok({ issue: { id: i.id, children: { nodes: p.nodes.map(nodeOf), pageInfo: p.pageInfo } } });
      }
      case 'ProjectIssues': {
        const p = S.projects.find((x) => x.id === v.id);
        if (!p || !inWs(tok, p.team)) return gqlErr('Entity not found: Project');
        const list = [...S.issues.values()].filter((x) => x.project === p.id);
        const pg = page(list, v.after);
        return ok({ project: { id: p.id, issues: { nodes: pg.nodes.map(nodeOf), pageInfo: pg.pageInfo } } });
      }
      case 'IssueCreate': {
        const w = needs(tok, 'issues:create');
        if (w) return w;
        const inp = v.input || {};
        if (!inWs(tok, inp.teamId)) return gqlErr('Entity not found: Team');
        S.createdCount += 1;
        const n = (S.seq += 1);
        const issue = { id: `iss-${n}`, identifier: `${(S.teams.find((t) => t.id === inp.teamId) || {}).key}-${100 + n}`, title: inp.title, description: inp.description || '', team: inp.teamId, parent: inp.parentId || null, project: inp.projectId || null, archivedAt: null, creator: tok.user, viaScopes: tok.scopes };
        S.issues.set(issue.id, issue);
        if (S.revokeAfterCreates !== null && S.createdCount >= S.revokeAfterCreates) { for (const t of S.tokens.values()) t.revoked = true; for (const x of S.refreshes.values()) x.revoked = true; }
        return ok({ issueCreate: { success: true, issue: { id: issue.id, identifier: issue.identifier, url: `https://linear.example/${issue.identifier}` } } });
      }
      case 'IssueAttachments': {
        const i = S.issues.get(v.id);
        if (!i) return gqlErr('Entity not found: Issue');
        return ok({ issue: { id: i.id, attachments: { nodes: S.attachments.filter((a) => a.issueId === i.id).map(({ id, url }) => ({ id, url })) } } });
      }
      case 'AttachmentCreate': {
        const w = needs(tok, 'issues:create');
        if (w) return w;
        const inp = v.input || {};
        if (!S.issues.has(inp.issueId)) return gqlErr('Entity not found: Issue');
        const a = { id: `att-${(S.seq += 1)}`, issueId: inp.issueId, url: inp.url, title: inp.title };
        S.attachments.push(a);
        return ok({ attachmentCreate: { success: true, attachment: { id: a.id } } });
      }
      case 'States': {
        const nodes = (v.ids || []).map((id) => S.issues.get(id)).filter(Boolean).map((i) => ({ id: i.id, state: { name: i.stateName || 'Todo', type: i.stateType || 'unstarted' } }));
        return ok({ issues: { nodes } });
      }
      default: return gqlErr(`unknown operation ${op}`);
    }
  }

  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  const base = `http://127.0.0.1:${server.address().port}`;
  S.url = base;
  S.endpoints = { authorize: `${base}/oauth/authorize`, token: `${base}/oauth/token`, revoke: `${base}/oauth/revoke`, graphql: `${base}/graphql` };

  /** What the browser plus Linear do: check the authorize address, then say where to send the person back. */
  S.authorize = (address, { approve = true, state } = {}) => {
    const u = new URL(address);
    const p = Object.fromEntries(u.searchParams);
    S.authorizes.push(p);
    const back = new URL(p.redirect_uri);
    if (!approve) { back.searchParams.set('error', 'access_denied'); back.searchParams.set('state', p.state); return back.toString(); }
    const code = rnd('code');
    S.codes.set(code, { challenge: p.code_challenge, redirect_uri: p.redirect_uri, client_id: p.client_id, scopes: S.grantScopes, ws: S.workspaceForNextAuth, user: S.userForNextAuth, used: false });
    back.searchParams.set('code', code);
    back.searchParams.set('state', state ?? p.state);
    return back.toString();
  };
  S.revokeAll = () => { for (const t of S.tokens.values()) t.revoked = true; for (const x of S.refreshes.values()) x.revoked = true; };
  S.expireAccess = () => { for (const t of S.tokens.values()) t.expiresAt = Date.now() - 1000; };
  S.expireRefresh = () => { for (const x of S.refreshes.values()) x.expired = true; };
  S.childrenOf = (id) => [...S.issues.values()].filter((i) => i.parent === id);
  S.created = () => [...S.issues.values()].filter((i) => i.creator);
  S.close = () => new Promise((r) => { server.closeAllConnections?.(); server.close(r); });
  return S;
}
