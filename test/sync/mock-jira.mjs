// A local mock of the Jira Cloud REST v3 endpoints the adapter uses, mimicking v3
// response shapes: search/jql with nextPageToken/isLast, ADF descriptions, 204 on
// update and transition. The removed GET/POST /rest/api/3/search answers 410 so any
// call to it is both visible in the request log and fails the sync.
import { createServer } from 'node:http';

export async function startMockJira({ email = 'bot@example.test', apiToken = 'jira-test-token', project = 'SDD' } = {}) {
  const state = {
    issues: [], // { id, key, fields: { summary, description, labels, status } }
    comments: [], // { key, body }
    requests: [],
    seq: 100,
    // Workflow: transition names are deliberately not "Done" so the adapter must
    // select by target status category, never by name or hard-coded id.
    transitions: [
      { id: '11', name: 'Start work', to: { name: 'In Progress', statusCategory: { key: 'indeterminate' } } },
      { id: '31', name: 'Ship it', to: { name: 'Shipped', statusCategory: { key: 'done' } } },
    ],
  };
  const json = (res, status, body) => {
    res.writeHead(status, { 'content-type': 'application/json' });
    res.end(body === undefined ? '' : JSON.stringify(body));
  };
  const basic = `Basic ${Buffer.from(`${email}:${apiToken}`).toString('base64')}`;

  const server = createServer((req, res) => {
    const chunks = [];
    req.on('data', (c) => chunks.push(c));
    req.on('end', () => {
      const url = new URL(req.url, 'http://x');
      const path = url.pathname;
      const body = chunks.length ? JSON.parse(Buffer.concat(chunks).toString()) : null;
      state.requests.push({ method: req.method, path, body });
      if (req.headers.authorization !== basic) return json(res, 401, { message: 'Client must be authenticated to access this resource.' });
      let m;

      if (path === '/rest/api/3/search') return json(res, 410, { errorMessages: ['The requested API has been removed. Please migrate to /rest/api/3/search/jql'] });

      if (req.method === 'POST' && path === '/rest/api/3/search/jql') {
        const label = (body.jql.match(/labels\s*=\s*"([^"]+)"/) || [])[1];
        const proj = (body.jql.match(/project\s*=\s*"?([A-Z][A-Z0-9]*)"?/) || [])[1];
        if (!body.jql || proj !== project) return json(res, 400, { errorMessages: ['Error in the JQL Query'], errors: {} });
        const matching = state.issues.filter((i) => !label || i.fields.labels.includes(label)).sort((a, b) => a.id - b.id);
        const start = body.nextPageToken ? Number(Buffer.from(body.nextPageToken, 'base64').toString()) : 0;
        const size = body.maxResults || 50;
        const page = matching.slice(start, start + size);
        const out = { issues: page.map((i) => ({ id: String(i.id), key: i.key, fields: pick(i.fields, body.fields) })) };
        if (start + size < matching.length) out.nextPageToken = Buffer.from(String(start + size)).toString('base64');
        else out.isLast = true;
        return json(res, 200, out);
      }
      if (req.method === 'POST' && path === '/rest/api/3/issue') {
        const f = body.fields;
        if (f.project?.key !== project || !f.summary || f.description?.type !== 'doc' || f.description?.version !== 1) {
          return json(res, 400, { errors: { description: 'Operation value must be an Atlassian Document (see the Atlassian Document Format)' } });
        }
        const id = ++state.seq;
        const issue = { id, key: `${project}-${id - 100}`, fields: { summary: f.summary, description: f.description, labels: f.labels || [], status: { name: 'To Do', statusCategory: { key: 'new' } } } };
        state.issues.push(issue);
        return json(res, 201, { id: String(id), key: issue.key, self: `http://jira.example/rest/api/3/issue/${id}` });
      }
      if ((m = path.match(/^\/rest\/api\/3\/issue\/([A-Z0-9-]+)$/)) && req.method === 'PUT') {
        const issue = state.issues.find((i) => i.key === m[1]);
        if (!issue) return json(res, 404, { errorMessages: ['Issue does not exist or you do not have permission to see it.'] });
        Object.assign(issue.fields, body.fields);
        return json(res, 204);
      }
      if ((m = path.match(/^\/rest\/api\/3\/issue\/([A-Z0-9-]+)\/transitions$/))) {
        const issue = state.issues.find((i) => i.key === m[1]);
        if (!issue) return json(res, 404, { errorMessages: ['Issue does not exist or you do not have permission to see it.'] });
        if (req.method === 'GET') return json(res, 200, { transitions: state.transitions });
        if (req.method === 'POST') {
          const t = state.transitions.find((x) => x.id === body?.transition?.id);
          if (!t) return json(res, 400, { errorMessages: ['No valid transition'] });
          issue.fields.status = { name: t.to.name, statusCategory: t.to.statusCategory };
          return json(res, 204);
        }
      }
      if ((m = path.match(/^\/rest\/api\/3\/issue\/([A-Z0-9-]+)\/comment$/)) && req.method === 'POST') {
        state.comments.push({ key: m[1], body: body.body });
        return json(res, 201, { id: '1' });
      }
      return json(res, 404, { errorMessages: [`no route ${req.method} ${path}`] });
    });
  });
  const pick = (fields, want = []) => Object.fromEntries(Object.entries(fields).filter(([k]) => !want.length || want.includes(k)));

  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  return {
    baseUrl: `http://127.0.0.1:${server.address().port}`,
    email,
    apiToken,
    project,
    state,
    writes: () => state.requests.filter((r) => r.method !== 'GET' && r.path !== '/rest/api/3/search/jql'),
    mark: () => state.requests.length,
    since: (n) => state.requests.slice(n),
    close: () => new Promise((r) => server.close(r)),
  };
}
