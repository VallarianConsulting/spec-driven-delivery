// GitHub Issues tracker for the issue sync (spec 003: FR-202, FR-204, FR-207, FR-208).
//
// Match marker: a hidden HTML comment on the first line of the issue body,
// `<!-- sdd-task: T-001 -->`, plus the shared label `sdd-task` used to list the
// sync's issues without the (eventually consistent) search API.

import { createClient } from './http.mjs';

export const SHARED_LABEL = 'sdd-task';
const MARKER_RE = /^<!-- sdd-task: (T-\d+) -->/;
const norm = (s) => String(s ?? '').replace(/\r\n/g, '\n').trimEnd();

export function createGithubTracker({
  baseUrl = 'https://api.github.com',
  token,
  repo,
  perPage = 100,
  serverUrl = 'https://github.com',
  ref = 'main',
  fetchImpl,
}) {
  const request = createClient({
    baseUrl,
    fetchImpl,
    headers: {
      authorization: `Bearer ${token}`,
      'x-github-api-version': '2022-11-28',
      'user-agent': 'spec-driven-delivery-issue-sync',
    },
  });
  const api = `/repos/${repo}`;

  function render(task) {
    const lines = [`<!-- sdd-task: ${task.id} -->`, task.text, ''];
    if (task.frs.length) {
      lines.push('**Requirements**');
      for (const fr of task.frs) lines.push(`- ${fr}${task.statements?.[fr] ? `: ${task.statements[fr]}` : ''}`);
      lines.push('');
    }
    if (task.specDir) lines.push(`**Spec**: ${serverUrl}/${repo}/blob/${ref}/${task.specDir}/spec.md`, '');
    lines.push('_Managed by the spec-driven-delivery issue sync. Edit tasks.md, not this issue._');
    return { title: `${task.id} ${task.title}`, body: lines.join('\n') };
  }

  async function list() {
    const byId = new Map();
    for (let page = 1; ; page++) {
      const { data } = await request('GET', `${api}/issues?labels=${SHARED_LABEL}&state=all&per_page=${perPage}&page=${page}`);
      for (const issue of data) {
        if (issue.pull_request) continue;
        const m = String(issue.body ?? '').match(MARKER_RE);
        if (!m) continue;
        const item = { key: issue.number, title: issue.title, body: issue.body, closed: issue.state === 'closed' };
        const prior = byId.get(m[1]);
        if (!prior) byId.set(m[1], { ...item, duplicates: [] });
        else if (item.key < prior.key) byId.set(m[1], { ...item, duplicates: [prior.key, ...prior.duplicates] });
        else prior.duplicates.push(item.key);
      }
      if (data.length < perPage) break;
    }
    return byId;
  }

  async function ensureLabel() {
    const { status } = await request('GET', `${api}/labels/${SHARED_LABEL}`, { allow: [404] });
    if (status === 404) await request('POST', `${api}/labels`, { body: { name: SHARED_LABEL, color: '0e8a16', description: 'Managed by the spec-driven-delivery issue sync' } });
  }

  return {
    name: 'github',
    render,
    list,
    isCurrent: (item, rendered) => item.title === rendered.title && norm(item.body) === norm(rendered.body),
    async create(task, rendered) {
      await ensureLabel();
      const { data } = await request('POST', `${api}/issues`, { body: { ...rendered, labels: [SHARED_LABEL] } });
      return { key: data.number };
    },
    async update(item, task, rendered) {
      await request('PATCH', `${api}/issues/${item.key}`, { body: rendered });
    },
    isClosed: (item) => item.closed,
    async close(item, { pr }) {
      await request('POST', `${api}/issues/${item.key}/comments`, { body: { body: `Closed by merged pull request #${pr}.` } });
      await request('PATCH', `${api}/issues/${item.key}`, { body: { state: 'closed', state_reason: 'completed' } });
    },
  };
}
