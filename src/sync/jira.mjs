// Jira Cloud REST v3 tracker for the issue sync (spec 003: FR-209..FR-212).
//
// Same contract as the GitHub tracker (see sync.mjs). Match marker: the label
// `sdd-T-001` (plus the shared label `sdd-task`, used to list). Lookup is
// POST /rest/api/3/search/jql paged by nextPageToken; the old /rest/api/3/search
// was removed by Atlassian. Descriptions are Atlassian Document Format (ADF).
// Note: search/jql is eventually consistent, so an issue created a moment ago may
// not appear in an immediate rerun; run the sync on push, not in a tight loop.

import { createClient } from './http.mjs';

export const SHARED_LABEL = 'sdd-task';
export const taskLabel = (id) => `sdd-${id}`;
const TASK_LABEL_RE = /^sdd-(T-\d+)$/;

const text = (t, marks) => (marks ? { type: 'text', text: t, marks } : { type: 'text', text: t });
const paragraph = (...content) => ({ type: 'paragraph', content });

/** The task as an ADF document: text, requirement statements, spec link. */
export function toAdf(task, specUrl) {
  const content = [paragraph(text(task.text))];
  if (task.frs.length) {
    content.push(paragraph(text('Requirements', [{ type: 'strong' }])));
    content.push({
      type: 'bulletList',
      content: task.frs.map((fr) => ({
        type: 'listItem',
        content: [paragraph(text(`${fr}${task.statements?.[fr] ? `: ${task.statements[fr]}` : ''}`))],
      })),
    });
  }
  if (specUrl) content.push(paragraph(text('Spec: '), text(specUrl, [{ type: 'link', attrs: { href: specUrl } }])));
  content.push(paragraph(text('Managed by the spec-driven-delivery issue sync. Edit tasks.md, not this issue.', [{ type: 'em' }])));
  return { type: 'doc', version: 1, content };
}

/** Plain-text projection of an ADF doc, used to compare without depending on how Jira normalises the JSON. */
export function adfToText(node) {
  if (!node) return '';
  if (node.type === 'text') return node.text;
  const inner = (node.content || []).map(adfToText);
  return ['paragraph', 'listItem', 'bulletList', 'doc'].includes(node.type) ? `${inner.join('')}\n` : inner.join('');
}

export function createJiraTracker({ baseUrl, email, apiToken, project, issueType = 'Task', maxResults = 50, specUrlBase = '', fetchImpl }) {
  const request = createClient({
    baseUrl,
    fetchImpl,
    headers: { authorization: `Basic ${Buffer.from(`${email}:${apiToken}`).toString('base64')}` },
  });
  const specUrl = (task) => (specUrlBase && task.specDir ? `${specUrlBase}/${task.specDir}/spec.md` : '');

  const numericKey = (k) => Number(String(k).split('-').pop());

  async function list() {
    const byId = new Map();
    let nextPageToken;
    do {
      const { data } = await request('POST', '/rest/api/3/search/jql', {
        body: {
          jql: `project = "${project}" AND labels = "${SHARED_LABEL}" ORDER BY key ASC`,
          fields: ['summary', 'description', 'labels', 'status'],
          maxResults,
          ...(nextPageToken ? { nextPageToken } : {}),
        },
      });
      for (const issue of data.issues || []) {
        const id = (issue.fields.labels || []).map((l) => l.match(TASK_LABEL_RE)?.[1]).find(Boolean);
        if (!id) continue;
        const item = {
          key: issue.key,
          summary: issue.fields.summary,
          description: issue.fields.description,
          closed: issue.fields.status?.statusCategory?.key === 'done',
        };
        const prior = byId.get(id);
        if (!prior) byId.set(id, { ...item, duplicates: [] });
        else if (numericKey(item.key) < numericKey(prior.key)) byId.set(id, { ...item, duplicates: [prior.key, ...prior.duplicates] });
        else prior.duplicates.push(item.key);
      }
      nextPageToken = data.isLast ? undefined : data.nextPageToken;
    } while (nextPageToken);
    return byId;
  }

  return {
    name: 'jira',
    render(task) {
      return {
        summary: `${task.id} ${task.title}`,
        description: toAdf(task, specUrl(task)),
        labels: [SHARED_LABEL, taskLabel(task.id)],
      };
    },
    list,
    isCurrent: (item, rendered) => item.summary === rendered.summary && adfToText(item.description) === adfToText(rendered.description),
    async create(task, rendered) {
      const { data } = await request('POST', '/rest/api/3/issue', {
        body: { fields: { project: { key: project }, issuetype: { name: issueType }, summary: rendered.summary, description: rendered.description, labels: rendered.labels } },
      });
      return { key: data.key };
    },
    async update(item, task, rendered) {
      await request('PUT', `/rest/api/3/issue/${item.key}`, { body: { fields: { summary: rendered.summary, description: rendered.description } } });
    },
    isClosed: (item) => item.closed,
    /** Transition to Done: the transition whose target status category is `done`. */
    async close(item, { pr }) {
      const { data } = await request('GET', `/rest/api/3/issue/${item.key}/transitions`);
      const done = (data.transitions || []).find((t) => t.to?.statusCategory?.key === 'done');
      if (!done) throw new Error(`${item.key}: no available transition leads to a status in the done category`);
      await request('POST', `/rest/api/3/issue/${item.key}/transitions`, { body: { transition: { id: done.id } } });
      await request('POST', `/rest/api/3/issue/${item.key}/comment`, {
        body: { body: { type: 'doc', version: 1, content: [paragraph(text(`Closed by merged pull request #${pr}.`))] } },
      });
    },
  };
}
