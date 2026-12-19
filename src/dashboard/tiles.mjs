// Spec 019 (server side): what the tile home reads that no other route gives it.
//   GET /api/tests      FR-1808  the GitHub check runs on the PRs that belong to the chosen spec
//   GET /api/activity   FR-1809  the spec's commits, PR events and stage changes, derived on request, nothing stored
//   GET/PUT /api/layout FR-1802  each signed-in person's tiles, kept on the server
// Everything from GitHub is read through the existing read-only client (GET only); its token never leaves src/connectors, and nothing here
// puts a network error message into an answer: the reasons are fixed sentences.
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { existsSync, lstatSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { JsonStateFile } from '../auth/statefile.mjs';
import { parseAreas, parseTasks } from '../trace/check.mjs';
import { parseTrailers } from '../sync/prs.mjs';

const run = promisify(execFile);
export const CAP = 200;
const MAX_PRS = 30; // the newest-updated pull requests that are looked at, so one request is a bounded number of GitHub calls
const NAME_OK = /^[A-Za-z0-9._-]+$/;

// ---- which spec, which repo, which pull requests ----------------------------------------------------------------------------

/**
 * The spec a request names, as { name, dir, root } or null. A request never supplies a path: `spec` is an id this server lists
 * (the library), or the plain name of a folder under <root>/specs that exists there as a real folder (not a link).
 */
export function specFrom({ param, root, dir0, listed }) {
  if (param === null || param === undefined || param === '') return { name: dir0.split('/').pop(), dir: dir0, root };
  const hit = listed(param);
  if (hit) return { name: hit.name, dir: hit.dir, root: hit.root };
  if (typeof param !== 'string' || !NAME_OK.test(param) || param === '.' || param === '..') return null;
  const dir = join(root, 'specs', param);
  try { if (!lstatSync(dir).isDirectory()) return null; } catch { return null; }
  return { name: param, dir, root };
}

const readText = (file) => { try { return existsSync(file) ? readFileSync(file, 'utf8') : ''; } catch { return ''; } };
/** The repo the tool is allowed to read for this project: tracker.repo, else the first evidence repo. */
export const repoOf = (config = {}) => {
  if (config.tracker && config.tracker.repo) return String(config.tracker.repo);
  const e = Array.isArray(config.evidence_repos) ? config.evidence_repos[0] : null;
  return e ? String(e).replace(/@.*$/, '') : null;
};

/**
 * Does this pull request belong to the spec? The system links a spec to its PRs three ways, and any one counts: the branch is
 * spec/<spec name> or spec/<spec number>-..., the PR changes a file in the spec's folder, or a commit carries a `Task: T-###`
 * trailer for a task in the spec's tasks.md (the trace collector's own link, scripts/trace/collect.mjs).
 */
async function belongs(gh, repo, pr, spec) {
  const num = /^(\d+)-/.exec(spec.name);
  const ref = (pr.head && pr.head.ref) || '';
  if (ref === `spec/${spec.name}` || (num && ref.startsWith(`spec/${num[1]}-`))) return true;
  const prefix = `specs/${spec.name}/`;
  const files = await gh.get(`/repos/${repo}/pulls/${pr.number}/files?per_page=100`);
  if (Array.isArray(files) && files.some((f) => String(f.filename || '').startsWith(prefix))) return true;
  const tasks = new Set(parseTasks(readText(join(spec.dir, 'tasks.md'))).map((t) => t.id));
  if (!tasks.size) return false;
  const commits = await gh.get(`/repos/${repo}/pulls/${pr.number}/commits?per_page=100`);
  return Array.isArray(commits) && commits.some((c) => parseTrailers(c.commit && c.commit.message).some((id) => tasks.has(id)));
}

export async function pullsOfSpec(gh, repo, spec) {
  const prs = await gh.get(`/repos/${repo}/pulls?state=all&sort=updated&direction=desc&per_page=${MAX_PRS}`);
  const out = [];
  for (const pr of Array.isArray(prs) ? prs.slice(0, MAX_PRS) : []) if (await belongs(gh, repo, pr, spec)) out.push(pr);
  return out;
}

// ---- GET /api/tests ---------------------------------------------------------------------------------------------------------
const PASS = new Set(['success', 'neutral']);
const FAIL = new Set(['failure', 'timed_out', 'cancelled', 'action_required', 'startup_failure', 'stale']);
// 'skipped' is its own answer, so the Tests tile never counts a run that did not happen as a pass
export const conclusionOf = (c) => (c.status !== 'completed' ? 'pending' : c.conclusion === 'skipped' ? 'skipped' : PASS.has(c.conclusion) ? 'pass' : FAIL.has(c.conclusion) ? 'fail' : 'pending');
const iso = (s) => { const t = Date.parse(s); return Number.isNaN(t) ? null : new Date(t).toISOString(); };
const ms = (s) => Date.parse(s || '') || 0;

export async function testsOf({ gh, repo, spec }) {
  const runs = [];
  for (const pr of await pullsOfSpec(gh, repo, spec)) {
    const sha = pr.head && pr.head.sha;
    if (!sha) continue;
    const r = await gh.get(`/repos/${repo}/commits/${sha}/check-runs?per_page=100`);
    for (const c of (r && Array.isArray(r.check_runs) ? r.check_runs : [])) {
      runs.push({ name: String(c.name || ''), conclusion: conclusionOf(c), when: iso(c.completed_at || c.started_at), link: c.html_url || null, pr: pr.number });
    }
  }
  runs.sort((a, b) => ms(b.when) - ms(a.when));
  return runs.slice(0, CAP);
}

// ---- GET /api/activity ------------------------------------------------------------------------------------------------------
const safeArea = (a) => typeof a === 'string' && !a.startsWith('/') && !a.startsWith('-') && !a.split('/').includes('..') && !/[\0\n]/.test(a);
const git = async (root, args) => { try { return (await run('git', ['-C', root, ...args], { maxBuffer: 32 * 1024 * 1024 })).stdout; } catch { return ''; } };

async function commitsOf(spec, repo) {
  const areas = parseAreas(readText(join(spec.dir, 'spec.md'))).filter(safeArea);
  const out = await git(spec.root, ['log', `-n${CAP}`, '--format=%H%x1f%an%x1f%aI%x1f%s', '--', `specs/${spec.name}`, ...areas]);
  return out.split('\n').filter(Boolean).map((l) => {
    const [sha, who, when, subject] = l.split('\x1f');
    return { type: 'commit', event: 'commit', what: subject, who, when: iso(when), sha, link: repo ? `https://github.com/${repo}/commit/${sha}` : null };
  });
}

const jsonAt = async (root, sha, file) => { const t = await git(root, ['show', `${sha}:${file}`]); try { return t ? JSON.parse(t) : null; } catch { return null; } };

// Stage changes, read from the spec's own history: when spec.md appears (written), carries the APPROVED marker (approved) or a Status of
// done or closed (done); and, for a spec the dashboard keeps in state.json, new answers (questions answered), approval and closing.
async function stagesOf(spec) {
  const out = [];
  const log = await git(spec.root, ['log', `-n${CAP}`, '--format=%H%x1f%an%x1f%aI%x1f%P', '--', `specs/${spec.name}`]);
  const approvedIn = (t) => /^\s*(?:Status:\s*)?APPROVED\b/m.test(t);
  const doneIn = (t) => /^\s*Status:\s*(?:DONE|CLOSED|SHIPPED)\b/im.test(t);
  for (const l of log.split('\n').filter(Boolean)) {
    const [sha, who, when, parents] = l.split('\x1f');
    const parent = (parents || '').split(' ')[0] || null;
    const base = { type: 'stage', who, when: iso(when), sha, link: null };
    const specFile = `specs/${spec.name}/spec.md`;
    const now = await git(spec.root, ['show', `${sha}:${specFile}`]);
    const before = parent ? await git(spec.root, ['show', `${parent}:${specFile}`]) : '';
    if (now && !before) out.push({ ...base, event: 'written', what: 'spec written' });
    if (now && approvedIn(now) && !approvedIn(before)) out.push({ ...base, event: 'approved', what: 'spec approved' });
    if (now && doneIn(now) && !doneIn(before)) out.push({ ...base, event: 'done', what: 'spec done' });
    const stateFile = `specs/${spec.name}/state.json`;
    const st = await jsonAt(spec.root, sha, stateFile);
    if (st) {
      const prev = parent ? await jsonAt(spec.root, parent, stateFile) : null;
      const had = new Set(Object.keys((prev && prev.answers) || {}));
      const added = Object.keys(st.answers || {}).filter((k) => !had.has(k));
      if (added.length) out.push({ ...base, event: 'answered', what: `${added.length} question${added.length === 1 ? '' : 's'} answered` });
      if (!prev) out.push({ ...base, event: 'written', what: 'spec started' });
      if (st.approved && !(prev && prev.approved)) out.push({ ...base, event: 'approved', what: 'spec approved' });
      if (st.closed && !(prev && prev.closed)) out.push({ ...base, event: 'done', what: 'spec closed' });
    }
  }
  return out;
}

async function prEventsOf({ gh, repo, spec }) {
  const out = [];
  for (const pr of await pullsOfSpec(gh, repo, spec)) {
    const link = pr.html_url || null;
    const what = `PR #${pr.number}: ${pr.title || ''}`.trim();
    const mk = (event, who, when) => out.push({ type: 'pr', event, what, who: who || null, when: iso(when), pr: pr.number, link });
    mk('opened', pr.user && pr.user.login, pr.created_at);
    for (const rv of await gh.get(`/repos/${repo}/pulls/${pr.number}/reviews?per_page=100`)) if (rv && rv.submitted_at) mk('reviewed', rv.user && rv.user.login, rv.submitted_at);
    let merged = false;
    for (const ev of await gh.get(`/repos/${repo}/issues/${pr.number}/events?per_page=100`)) {
      if (ev.event === 'merged') { merged = true; mk('merged', ev.actor && ev.actor.login, ev.created_at); } else if (ev.event === 'closed' && !pr.merged_at) mk('closed', ev.actor && ev.actor.login, ev.created_at);
    }
    if (!merged && pr.merged_at) mk('merged', pr.merged_by && pr.merged_by.login, pr.merged_at);
  }
  return out;
}

/** gh is null when there is no GitHub connection: git is still read, the PR events are left out and `reason` says so. */
export async function activityOf({ gh, repo, spec, reason = null }) {
  const entries = [...await commitsOf(spec, repo), ...await stagesOf(spec)];
  let why = reason;
  if (gh && repo) entries.push(...await prEventsOf({ gh, repo, spec })); else if (!why) why = 'no repository is configured to read pull requests from';
  entries.sort((a, b) => ms(b.when) - ms(a.when));
  return { entries: entries.slice(0, CAP), reason: why };
}

// ---- layout -----------------------------------------------------------------------------------------------------------------
export const TILE_IDS = ['spec-progress', 'open-questions', 'mini-graph', 'tickets', 'cost', 'connections', 'tests', 'activity'];
export const SIZES = ['1x1', '2x1', '2x2'];
export const DEFAULT_LAYOUT = [
  { id: 'spec-progress', size: '2x1', order: 0 },
  { id: 'open-questions', size: '1x1', order: 1 },
  { id: 'mini-graph', size: '2x2', order: 2 },
  { id: 'cost', size: '1x1', order: 3 },
];
export const MAX_PEOPLE = 500;

/** Strict: exactly { tiles: [{ id, size, order }] }, known ids once each, sizes from SIZES, order 0..n-1 once each. Returns { ok, tiles } or { ok: false, why }. */
export function validateLayout(body) {
  const bad = (why) => ({ ok: false, why });
  if (!body || typeof body !== 'object' || Array.isArray(body)) return bad('the body must be an object');
  if (Object.keys(body).some((k) => k !== 'tiles')) return bad('only tiles may be sent');
  const t = body.tiles;
  if (!Array.isArray(t)) return bad('tiles must be a list');
  if (t.length > TILE_IDS.length) return bad(`at most ${TILE_IDS.length} tiles`);
  const seen = new Set(); const orders = new Set();
  for (const x of t) {
    if (!x || typeof x !== 'object' || Array.isArray(x)) return bad('each tile must be an object');
    if (Object.keys(x).some((k) => !['id', 'size', 'order'].includes(k))) return bad('a tile has id, size and order only');
    if (typeof x.id !== 'string' || !TILE_IDS.includes(x.id)) return bad('unknown tile id');
    if (seen.has(x.id)) return bad('a tile may be listed once');
    if (typeof x.size !== 'string' || !SIZES.includes(x.size)) return bad(`size must be one of ${SIZES.join(', ')}`);
    if (!Number.isInteger(x.order) || x.order < 0 || x.order >= t.length || orders.has(x.order)) return bad('order must run 0..n-1, once each');
    seen.add(x.id); orders.add(x.order);
  }
  return { ok: true, tiles: t.map((x) => ({ id: x.id, size: x.size, order: x.order })).sort((a, b) => a.order - b.order) };
}

/** Layouts live in layouts.json in the sign-in state folder (same 0600 / 0700 rules), keyed `<kind>:<login>` by the signed-in identity. */
export class Layouts {
  constructor(dir) { this.file = new JsonStateFile(join(dir, 'layouts.json'), { empty: () => ({ people: {} }) }); }
  get(key) {
    const s = this.file.read();
    const mine = s.people && Object.prototype.hasOwnProperty.call(s.people, key) ? s.people[key] : null;
    return Array.isArray(mine) ? { tiles: mine, saved: true } : { tiles: DEFAULT_LAYOUT.map((x) => ({ ...x })), saved: false };
  }
  /** false when the file already holds MAX_PEOPLE other people. */
  async put(key, tiles) {
    let full = false;
    await this.file.update((s) => {
      s.people = s.people && typeof s.people === 'object' && !Array.isArray(s.people) ? s.people : {};
      if (!Object.prototype.hasOwnProperty.call(s.people, key) && Object.keys(s.people).length >= MAX_PEOPLE) { full = true; return s; }
      s.people[key] = tiles;
      return s;
    });
    return !full;
  }
}
