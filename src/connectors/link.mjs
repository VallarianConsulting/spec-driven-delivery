// Spec 009 FR-955: `spec tickets --link`. Pull requests to Linear attachments, by the `Task: T-###` trailers on their commits.
// It READS GitHub (GET only) and WRITES only to Linear. Each address is added once. src/sync (the CI issue sync) is not touched.
import { parseTrailers } from '../sync/prs.mjs';

const PER = 100;
const MAX_PAGES = 50;

async function pages(gh, path) {
  const all = [];
  for (let page = 1; page <= MAX_PAGES; page++) {
    const rows = await gh.get(`${path}${path.includes('?') ? '&' : '?'}per_page=${PER}&page=${page}`);
    if (!Array.isArray(rows) || rows.length === 0) break;
    all.push(...rows);
  }
  return all;
}

/** Task id -> the pull requests whose commits carry that trailer: Map(T-id -> [{ number, url, title }]). */
export async function pullRequestsByTask(gh, repo) {
  const byTask = new Map();
  for (const pr of await pages(gh, `/repos/${repo}/pulls?state=all`)) {
    const ids = new Set();
    for (const c of await pages(gh, `/repos/${repo}/pulls/${pr.number}/commits`)) for (const id of parseTrailers(c.commit && c.commit.message)) ids.add(id);
    for (const id of ids) byTask.set(id, [...(byTask.get(id) || []), { number: pr.number, url: pr.html_url, title: pr.title || '' }]);
  }
  return byTask;
}

/** The GitHub issues a ticket body names: `owner/name#12`, a github.com issue address, or a bare `#12` (in `repo`). */
export function issueRefsIn(body, repo) {
  const refs = new Map();
  const text = String(body || '');
  for (const m of text.matchAll(/https:\/\/github\.com\/([\w.-]+\/[\w.-]+)\/issues\/(\d+)/g)) refs.set(`${m[1]}#${m[2]}`.toLowerCase(), { repo: m[1], number: Number(m[2]) });
  for (const m of text.matchAll(/(?<![\w/])([\w.-]+\/[\w.-]+)#(\d+)\b/g)) refs.set(`${m[1]}#${m[2]}`.toLowerCase(), { repo: m[1], number: Number(m[2]) });
  for (const m of text.matchAll(/(?<![\w/&])#(\d+)\b/g)) refs.set(`${repo}#${m[1]}`.toLowerCase(), { repo, number: Number(m[1]) });
  return [...refs.values()];
}

/**
 * @param {{ gh: object, linear: object, repo: string, created: Record<string,string>, bodies: Map<string,string>, say?: Function }} o
 *   created: the tracker id of each ticket Done pushed (report/tickets.json); bodies: each ticket's local body.
 * @returns {{ added: Array<{ticket,url,kind}>, already: number, skipped: string[] }}
 */
export async function linkTickets({ gh, linear, repo, created, bodies, say = () => {} }) {
  const prs = await pullRequestsByTask(gh, repo);
  const added = []; const skipped = []; let already = 0;
  for (const [tid, issueId] of Object.entries(created)) {
    if (!/^T-\d+$/.test(tid)) continue;
    const want = new Map(); // url -> title
    for (const pr of prs.get(tid) || []) want.set(pr.url, `PR #${pr.number}${pr.title ? `: ${pr.title}` : ''}`);
    for (const ref of issueRefsIn(bodies.get(tid), repo)) {
      let issue = null;
      try { issue = await gh.get(`/repos/${ref.repo}/issues/${ref.number}`); } catch (e) { skipped.push(`${ref.repo}#${ref.number}: ${e.message}`); continue; }
      if (issue && issue.html_url && !issue.pull_request) want.set(issue.html_url, `Issue #${ref.number}${issue.title ? `: ${issue.title}` : ''}`);
    }
    if (!want.size) continue;
    const have = new Set((await linear.attachments(issueId)).map((a) => a.url));
    for (const [url, title] of want) {
      if (have.has(url)) { already += 1; continue; }
      await linear.createAttachment({ issueId, title, url });
      have.add(url);
      added.push({ ticket: tid, url, kind: /\/pull\//.test(url) ? 'pull request' : 'issue' });
      say(`${tid}: added ${url}`);
    }
  }
  return { added, already, skipped };
}
