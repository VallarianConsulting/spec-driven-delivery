// A stand-in GitHub for the connector tests: the device flow, token refresh, and the slice of the REST API the connector reads
// (the user, their installations and repos, a repo, a commit, file contents, pull requests and their commits). It records the
// METHOD of every API call, so a test can prove the client sent nothing but GET.
import http from 'node:http';
import { randomBytes, createHash } from 'node:crypto';

const rnd = (p) => `${p}_${randomBytes(12).toString('hex')}`;

export async function startGitHub(opts = {}) {
  const S = {
    users: { octo: { id: 2, login: 'octo' } },
    installations: [{ id: 101, account: { login: 'acme', type: 'Organization', id: 7 }, permissions: { metadata: 'read', contents: 'read', pull_requests: 'read', issues: 'read' }, repos: ['acme/app', 'acme/private'] }],
    // repo -> { private, default_branch, refs: {name: sha}, commits: {sha: {path: {type, content}}}, pulls: [] }
    repos: {
      'acme/app': { private: false, default_branch: 'main', refs: { main: 'a'.repeat(40), v1: 'b'.repeat(40) }, commits: { ['a'.repeat(40)]: {}, ['b'.repeat(40)]: {} }, pulls: [] },
      'acme/private': { private: true, default_branch: 'main', refs: { main: 'c'.repeat(40) }, commits: { ['c'.repeat(40)]: {} }, pulls: [] },
      'acme/secret': { private: true, default_branch: 'main', refs: { main: 'd'.repeat(40) }, commits: { ['d'.repeat(40)]: {} }, pulls: [] },
      'acme/other': { private: false, default_branch: 'main', refs: { main: 'e'.repeat(40) }, commits: { ['e'.repeat(40)]: {} }, pulls: [] },
    },
    interval: opts.interval ?? 5, // the polling interval the stand-in tells the sign-in, in seconds
    // the WEB flow (spec 013 FR-1279): who the person at github.com is, whether they refuse, the secret the App has, and what was asked
    web: { user: 'octo', deny: false, secret: null, authorizeCalls: [], codes: new Map(), exchanges: [] },
    devices: new Map(), tokens: new Map(), refreshes: new Map(),
    accessHours: opts.accessHours ?? 8,
    requests: [], deviceCalls: [], tokenCalls: [],
    deviceFlowEnabled: opts.deviceFlowEnabled ?? true,
    slowDownOnce: false,
    failures: [], // [{ match(path), status, times, headers }]
    loseNextRefreshAnswer: false,
    refreshCount: 0,
  };
  const json = (res, status, body, headers = {}) => { res.writeHead(status, { 'content-type': 'application/json', ...headers }); res.end(JSON.stringify(body)); };
  const readForm = (req) => new Promise((ok) => { let d = ''; req.on('data', (c) => { d += c; }); req.on('end', () => ok(Object.fromEntries(new URLSearchParams(d)))); });
  const issue = (user) => {
    const access = rnd('ghu'); const refresh = rnd('ghr');
    S.tokens.set(access, { user, expiresAt: Date.now() + S.accessHours * 3600 * 1000, revoked: false, refresh });
    S.refreshes.set(refresh, { access, user, revoked: false, expired: false, replacement: null, usedAt: null });
    return { access, refresh };
  };
  const tokenJson = (t) => ({ access_token: t.access, expires_in: S.accessHours * 3600, refresh_token: t.refresh, refresh_token_expires_in: 15897600, scope: '', token_type: 'bearer' });
  const installedFor = (repo) => S.installations.some((i) => i.repos.includes(repo));

  const server = http.createServer(async (req, res) => {
    const url = new URL(req.url, 'http://x');
    try {
      // -- the sign-in service (github.com) ----------------------------------------------------------------------
      if (url.pathname === '/login/device/code' && req.method === 'POST') {
        const f = await readForm(req); S.deviceCalls.push(f);
        if (f.client_secret) S.sawSecret = true;
        if (!S.deviceFlowEnabled) return json(res, 200, { error: 'device_flow_disabled', error_description: 'Device flow must be explicitly enabled for this App.' });
        const device_code = rnd('dev'); const user_code = 'WDJB-MJHT';
        S.devices.set(device_code, { user_code, approved: false, denied: false, user: 'octo', polls: 0, lastPoll: 0, interval: S.interval });
        return json(res, 200, { device_code, user_code, verification_uri: `${S.url}/login/device`, expires_in: 900, interval: S.interval });
      }
      if (url.pathname === '/login/oauth/authorize' && req.method === 'GET') {
        const q = Object.fromEntries(url.searchParams); S.web.authorizeCalls.push(q);
        const back = new URL(q.redirect_uri);
        if (S.web.deny) back.searchParams.set('error', 'access_denied'); else {
          const code = rnd('code'); S.web.codes.set(code, { user: S.web.user, challenge: q.code_challenge, method: q.code_challenge_method, redirect_uri: q.redirect_uri, used: false });
          back.searchParams.set('code', code);
        }
        back.searchParams.set('state', q.state);
        res.writeHead(302, { location: back.toString() }); return res.end();
      }
      if (url.pathname === '/login/oauth/access_token' && req.method === 'POST') {
        const f = await readForm(req); S.tokenCalls.push({ ...f });
        if (f.client_secret) S.sawSecret = true;
        if (f.code) {
          const c = S.web.codes.get(f.code); S.web.exchanges.push({ ...f });
          if (!c || c.used || f.client_id === undefined || (S.web.secret && f.client_secret !== S.web.secret) || f.redirect_uri !== c.redirect_uri) return json(res, 200, { error: 'bad_verification_code' });
          if (c.method !== 'S256' || createHash('sha256').update(String(f.code_verifier)).digest('base64url') !== c.challenge) return json(res, 200, { error: 'bad_verification_code' });
          c.used = true; return json(res, 200, tokenJson(issue(c.user)));
        }
        if (f.grant_type === 'urn:ietf:params:oauth:grant-type:device_code') {
          const d = S.devices.get(f.device_code);
          if (!d) return json(res, 200, { error: 'incorrect_device_code' });
          d.polls += 1;
          if (S.slowDownOnce) { S.slowDownOnce = false; d.interval += 5; return json(res, 200, { error: 'slow_down', interval: d.interval }); }
          if (d.expired) return json(res, 200, { error: 'expired_token' });
          if (d.denied) return json(res, 200, { error: 'access_denied' });
          if (!d.approved) return json(res, 200, { error: 'authorization_pending' });
          return json(res, 200, tokenJson(issue(d.user)));
        }
        if (f.grant_type === 'refresh_token') {
          const r = S.refreshes.get(f.refresh_token);
          if (!r || r.revoked || r.expired) return json(res, 200, { error: 'bad_refresh_token' });
          if (r.replacement) return json(res, 200, { error: 'bad_refresh_token' }); // a used refresh token no longer works
          const t = issue(r.user); S.tokens.get(r.access).revoked = true;
          r.replacement = t; S.refreshCount += 1;
          if (S.loseNextRefreshAnswer) { S.loseNextRefreshAnswer = false; req.socket.destroy(); return undefined; }
          return json(res, 200, tokenJson(t));
        }
        return json(res, 200, { error: 'unsupported_grant_type' });
      }

      // -- the REST API (api.github.com) ------------------------------------------------------------------------
      S.requests.push({ method: req.method, path: url.pathname + url.search, auth: req.headers.authorization || null });
      if (req.method !== 'GET') return json(res, 405, { message: 'this stand-in only answers GET' });
      const fail = S.failures.find((x) => x.times > 0 && x.match(url.pathname));
      if (fail) { fail.times -= 1; return json(res, fail.status, { message: 'injected' }, fail.headers || {}); }
      const m = /^Bearer (.+)$/.exec(req.headers.authorization || '');
      const tok = m && S.tokens.get(m[1]);
      const needAuth = !(url.pathname.startsWith('/repos/') && S.allowAnonymous);
      if (needAuth && (!tok || tok.revoked || tok.expiresAt <= Date.now())) return json(res, 401, { message: 'Bad credentials' });
      const login = tok && tok.user;

      if (url.pathname === '/user') return json(res, 200, S.users[login]);
      if (url.pathname === '/user/installations') return json(res, 200, { total_count: S.installations.length, installations: S.installations.map(({ id, account, permissions }) => ({ id, account, permissions, app_slug: 'spec-driven-delivery' })) });
      let mm = /^\/user\/installations\/(\d+)\/repositories$/.exec(url.pathname);
      if (mm) { const i = S.installations.find((x) => x.id === Number(mm[1])); return i ? json(res, 200, { total_count: i.repos.length, repositories: i.repos.map((full_name) => ({ full_name, private: S.repos[full_name].private })) }) : json(res, 404, { message: 'Not Found' }); }
      mm = /^\/repos\/([^/]+\/[^/]+)(\/.*)?$/.exec(url.pathname);
      if (mm) {
        const full = mm[1]; const rest = mm[2] || '';
        const repo = S.repos[full];
        S.touched = S.touched || new Set(); S.touched.add(full);
        // a private repo is visible only when the App is installed on it (and the person can see it): else GitHub says 404
        if (!repo || (repo.private && !installedFor(full))) return json(res, 404, { message: 'Not Found' });
        if (rest === '') return json(res, 200, { full_name: full, private: repo.private, default_branch: repo.default_branch });
        let c = /^\/commits\/(.+)$/.exec(rest);
        if (c) { const ref = decodeURIComponent(c[1]); const sha = repo.refs[ref] || (repo.commits[ref] ? ref : null); return sha ? json(res, 200, { sha }) : json(res, 422, { message: 'No commit found for the ref' }); }
        c = /^\/contents\/(.+)$/.exec(rest);
        if (c) {
          const p = decodeURIComponent(c[1]); const ref = url.searchParams.get('ref') || repo.refs[repo.default_branch];
          const sha = repo.refs[ref] || (repo.commits[ref] ? ref : null);
          const f = sha && repo.commits[sha] && repo.commits[sha][p];
          if (!f) return json(res, 404, { message: 'Not Found' });
          if (f.type !== 'file') return json(res, 200, f.type === 'dir' ? [{ name: p, type: 'dir' }] : { type: f.type, name: p, size: 0 });
          const size = Buffer.byteLength(f.content);
          return json(res, 200, { type: 'file', name: p, path: p, size, encoding: size > 1048576 ? 'none' : 'base64', content: size > 1048576 ? '' : Buffer.from(f.content).toString('base64'), sha });
        }
        c = /^\/issues\/(\d+)$/.exec(rest);
        if (c) { const is = (repo.issues || {})[c[1]]; return is ? json(res, 200, is) : json(res, 404, { message: 'Not Found' }); }
        if (rest === '/pulls') { const pg = Number(url.searchParams.get('page') || 1); const per = 2; const all = repo.pulls; return json(res, 200, all.slice((pg - 1) * per, pg * per).map(({ number, html_url, title, head, body }) => ({ number, html_url, title, head, body: body || '' }))); }
        c = /^\/pulls\/(\d+)\/commits$/.exec(rest);
        if (c) { const pr = repo.pulls.find((x) => x.number === Number(c[1])); if (!pr) return json(res, 404, { message: 'Not Found' }); const pg = Number(url.searchParams.get('page') || 1); return json(res, 200, pr.commits.slice((pg - 1) * 2, pg * 2).map(({ sha, message }) => ({ sha, commit: { message } }))); }
      }
      return json(res, 404, { message: 'Not Found' });
    } catch (e) { res.writeHead(500); res.end(JSON.stringify({ error: String(e.message) })); }
  });

  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  S.url = `http://127.0.0.1:${server.address().port}`;
  S.endpoints = { device: `${S.url}/login/device/code`, token: `${S.url}/login/oauth/access_token`, authorize: `${S.url}/login/oauth/authorize`, api: S.url };
  S.approve = (deviceCode) => { const d = S.devices.get(deviceCode); if (d) d.approved = true; };
  S.approveAll = () => { for (const d of S.devices.values()) d.approved = true; };
  S.revokeAll = () => { for (const t of S.tokens.values()) t.revoked = true; for (const r of S.refreshes.values()) r.revoked = true; };
  S.expireAccess = () => { for (const t of S.tokens.values()) t.expiresAt = Date.now() - 1000; };
  S.expireRefresh = () => { for (const r of S.refreshes.values()) r.expired = true; };
  S.addFile = (repo, ref, path, content, type = 'file') => { const r = S.repos[repo]; const sha = r.refs[ref] || ref; r.commits[sha][path] = { type, content }; };
  S.nonGet = () => S.requests.filter((r) => r.method !== 'GET');
  S.close = () => new Promise((r) => { server.closeAllConnections?.(); server.close(r); });
  return S;
}
