// A local mock of the GitHub REST endpoints the issue sync uses. Real HTTP on an
// ephemeral port, so the code under test exercises its real fetch path.
import { createServer } from 'node:http';

export async function startMockGithub({ token = 'test-token', repo = 'acme/widgets', listLagMs = 0 } = {}) {
  const state = {
    issues: [],
    labels: new Set(),
    prs: new Map(), // number -> { merged, commits: [{sha, message}] }
    requests: [],
    failures: [],
    nextNumber: 1,
  };

  const json = (res, status, body) => {
    res.writeHead(status, { 'content-type': 'application/json' });
    res.end(JSON.stringify(body));
  };

  const server = createServer((req, res) => {
    const chunks = [];
    req.on('data', (c) => chunks.push(c));
    req.on('end', () => {
      const url = new URL(req.url, 'http://x');
      const path = url.pathname;
      const body = chunks.length ? JSON.parse(Buffer.concat(chunks).toString()) : null;
      state.requests.push({ method: req.method, path, query: Object.fromEntries(url.searchParams), body });

      if (req.headers.authorization !== `Bearer ${token}`) return json(res, 401, { message: 'Bad credentials' });
      const f = state.failures.findIndex((x) => x.method === req.method && x.re.test(path));
      if (f >= 0) {
        const [{ status }] = state.failures.splice(f, 1);
        return json(res, status, { message: 'injected failure' });
      }

      const base = `/repos/${repo}`;
      if (!path.startsWith(base)) return json(res, 404, { message: 'Not Found' });
      const rest = path.slice(base.length);
      let m;

      if (req.method === 'GET' && rest === '/issues') {
        const label = url.searchParams.get('labels');
        const stateQ = url.searchParams.get('state') || 'open';
        const perPage = Number(url.searchParams.get('per_page') || 30);
        const page = Number(url.searchParams.get('page') || 1);
        const all = state.issues
          .filter((i) => !i.visibleAt || i.visibleAt <= Date.now()) // list read-after-write lag, as observed on live GitHub
          .filter((i) => (stateQ === 'all' ? true : i.state === stateQ))
          .filter((i) => !label || i.labels.some((l) => l.name === label))
          .sort((a, b) => a.number - b.number);
        return json(res, 200, all.slice((page - 1) * perPage, page * perPage));
      }
      if (req.method === 'POST' && rest === '/issues') {
        const issue = {
          number: state.nextNumber++,
          title: body.title,
          body: body.body,
          state: 'open',
          labels: (body.labels || []).map((name) => ({ name })),
          html_url: `https://github.example/${repo}/issues/${state.nextNumber - 1}`,
          ...(listLagMs ? { visibleAt: Date.now() + listLagMs } : {}),
        };
        state.issues.push(issue);
        return json(res, 201, issue);
      }
      if ((m = rest.match(/^\/issues\/(\d+)$/)) && req.method === 'PATCH') {
        const issue = state.issues.find((i) => i.number === Number(m[1]));
        if (!issue) return json(res, 404, { message: 'Not Found' });
        for (const k of ['title', 'body', 'state', 'state_reason']) if (k in body) issue[k] = body[k];
        return json(res, 200, issue);
      }
      if ((m = rest.match(/^\/issues\/(\d+)\/comments$/)) && req.method === 'POST') {
        const issue = state.issues.find((i) => i.number === Number(m[1]));
        if (!issue) return json(res, 404, { message: 'Not Found' });
        (issue.comments ||= []).push(body.body);
        return json(res, 201, { id: 1, body: body.body });
      }
      if ((m = rest.match(/^\/labels\/([^/]+)$/)) && req.method === 'GET') {
        return state.labels.has(decodeURIComponent(m[1]))
          ? json(res, 200, { name: decodeURIComponent(m[1]) })
          : json(res, 404, { message: 'Not Found' });
      }
      if (rest === '/labels' && req.method === 'POST') {
        state.labels.add(body.name);
        return json(res, 201, { name: body.name });
      }
      if ((m = rest.match(/^\/pulls\/(\d+)$/)) && req.method === 'GET') {
        const pr = state.prs.get(Number(m[1]));
        return pr ? json(res, 200, { number: Number(m[1]), merged: pr.merged, state: pr.merged ? 'closed' : 'open' }) : json(res, 404, { message: 'Not Found' });
      }
      if ((m = rest.match(/^\/pulls\/(\d+)\/commits$/)) && req.method === 'GET') {
        const pr = state.prs.get(Number(m[1]));
        if (!pr) return json(res, 404, { message: 'Not Found' });
        const perPage = Number(url.searchParams.get('per_page') || 30);
        const page = Number(url.searchParams.get('page') || 1);
        return json(res, 200, pr.commits.slice((page - 1) * perPage, page * perPage).map((c) => ({ sha: c.sha, commit: { message: c.message } })));
      }
      return json(res, 404, { message: `no route ${req.method} ${path}` });
    });
  });

  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  const { port } = server.address();
  return {
    baseUrl: `http://127.0.0.1:${port}`,
    token,
    repo,
    state,
    writes: () => state.requests.filter((r) => r.method !== 'GET'),
    mark: () => state.requests.length,
    since: (n) => state.requests.slice(n),
    failNext: (method, re, status) => state.failures.push({ method, re, status }),
    close: () => new Promise((r) => server.close(r)),
  };
}
