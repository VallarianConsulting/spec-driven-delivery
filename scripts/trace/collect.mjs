#!/usr/bin/env node
// Traceability collector — the I/O half of the trace lane (VAL-1419 Principle II).
//
// The checker (src/trace/check.mjs) is pure; this gathers the repo state and
// feeds it in:
//   specs        every specs/*/spec.md (+ its tasks.md, open-decisions.md)
//   commits      the PR's commit range, with their "Task: T-###" trailers parsed
//   testTags     every "R: FR-###" tag found in test files (fixtures excluded)
//   changedFiles the PR's touched paths
//
// Exit: 0 when the chain holds (flags are reported, never fail), 1 on failures.
// --report-out writes the derived report; --json-out writes the full result.
//
// Usage: node scripts/trace/collect.mjs --base <sha> --head <sha>
//        [--repo <dir>] [--report-out <file>] [--json-out <file>]

import { readFileSync, readdirSync, statSync, writeFileSync, existsSync } from 'node:fs';
import { join, relative } from 'node:path';
import { execFileSync } from 'node:child_process';
import { checkTraceability, parseTasks } from '../../src/trace/check.mjs';

const args = process.argv.slice(2);
const opt = (name, dflt = null) => {
  const i = args.indexOf(`--${name}`);
  return i >= 0 && args[i + 1] ? args[i + 1] : (process.env[name.replace(/-/g, '_').toUpperCase()] || dflt);
};
const repo = opt('repo', process.cwd());
const base = opt('base');
const head = opt('head');
if (!base || !head) {
  console.error('usage: collect.mjs --base <sha> --head <sha> [--repo <dir>] [--report-out <file>] [--json-out <file>]');
  process.exit(2);
}

const git = (...a) => execFileSync('git', ['-C', repo, ...a], { encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 });

// -- specs ----------------------------------------------------------------------------
const specsDir = join(repo, 'specs');
const specs = [];
if (existsSync(specsDir)) {
  for (const entry of readdirSync(specsDir).sort()) {
    const dir = join(specsDir, entry);
    const specFile = join(dir, 'spec.md');
    if (!statSync(dir).isDirectory() || !existsSync(specFile)) continue;
    const read = (p) => (existsSync(p) ? readFileSync(p, 'utf8') : '');
    specs.push({
      name: `specs/${entry}/spec.md`,
      specFile: `specs/${entry}/spec.md`,
      specText: read(specFile),
      tasksText: read(join(dir, 'tasks.md')),
      decisionsText: read(join(dir, 'open-decisions.md')),
    });
  }
}

// -- test tags ------------------------------------------------------------------------
// A test file is anything under a test/ or tests/ directory or named
// *.test.* / *.spec.* / test_*. Fixture directories are excluded: they hold
// deliberately broken states for the offline suite and must not pollute the
// repo-wide scan.
const isTestFile = (rel) =>
  /(^|\/)(test|tests)\//.test(rel) ||
  /\.(test|spec)\.[cm]?[jt]sx?$/.test(rel) ||
  /(^|\/)test_[^/]+\.py$/.test(rel);
const SKIP = new Set(['.git', 'node_modules', '.specify', 'fixtures', 'dist', 'build', '__pycache__']);

const testTags = [];
const testsByFr = new Map(); // FR id -> test file paths carrying its tag (spec 005 FR-017)
const walk = (dir) => {
  for (const entry of readdirSync(dir)) {
    if (SKIP.has(entry)) continue;
    const abs = join(dir, entry);
    const rel = relative(repo, abs);
    if (statSync(abs).isDirectory()) { walk(abs); continue; }
    if (!isTestFile(rel)) continue;
    const text = readFileSync(abs, 'utf8');
    for (const m of text.matchAll(/\bR:\s*(FR-\d+)\b/g)) {
      testTags.push(m[1]);
      testsByFr.set(m[1], [...(testsByFr.get(m[1]) || []), rel]);
    }
  }
};
walk(repo);

// -- commits and changed files -----------------------------------------------------------
const TRAILER_RE = /^\s*Task:\s*(T-\d+)\s*$/m;
const range = `${base}..${head}`;

// Source 1: sha, parents, message — a clean split on \x00. The parents feed FR-014
// (a merge commit introduces no change of its own); the message feeds the trailer.
let log = '';
try { log = git('log', '--format=%H%x1f%P%x1f%B%x00', range); } catch { log = ''; }
const commits = [];
for (const rec of log.split('\x00')) {
  if (!rec.trim()) continue;
  const [sha, parents, ...rest] = rec.split('\x1f');
  const msg = rest.join('\x1f');
  const t = msg.match(TRAILER_RE);
  commits.push({ sha: sha.trim(), parents: (parents || '').trim(), subject: msg.split('\n')[0].trim(), taskTrailer: t ? t[1] : null });
}

// Source 2: the paths each commit touched — a 40-hex line is a sha header and the
// non-empty lines under it are that commit's changed paths. Feeds FR-016.
let nameLog = '';
try { nameLog = git('log', '--name-only', '--format=%H', range); } catch { nameLog = ''; }
const filesBySha = new Map();
let curSha = null;
for (const line of nameLog.split('\n')) {
  const trimmed = line.trim();
  if (/^[0-9a-f]{40}$/.test(trimmed)) { curSha = trimmed; filesBySha.set(curSha, []); }
  else if (curSha && trimmed) filesBySha.get(curSha).push(trimmed);
}

// FR-015 (Cyber fix, 2026-12-15): traceability activates with the first spec that
// lands IN THE RANGE. The activation point is the earliest commit in base..head that
// added a spec file; commits in the range that are its ancestors predate activation.
// The spec commit itself is not exempt, and when no commit in the range adds a spec
// file, nothing is exempt under this rule. The range MUST come before `--`: git read
// a revision placed after the pathspecs as yet another pathspec, which searched the
// whole history instead of the range.
let firstSpecSha = null;
try {
  firstSpecSha = git('log', '--diff-filter=A', '--format=%H', '--reverse', range, '--', 'specs/*/spec.md')
    .split('\n').map((s) => s.trim()).filter(Boolean)[0] || null;
} catch { firstSpecSha = null; }
const preActivationShas = new Set();
if (firstSpecSha) {
  try {
    const ancestors = git('rev-list', firstSpecSha).split('\n').map((s) => s.trim()).filter(Boolean);
    for (const s of ancestors.slice(1)) preActivationShas.add(s); // the spec commit itself is not exempt
  } catch { /* leave empty */ }
}

// FR-014 (Cyber fix, 2026-12-15): a merge is exempt ONLY when its tree equals the
// tree `git merge-tree --write-tree` computes from its parents. A resolution-edited
// merge, or a fake two-parent commit whose tree is not the merge result, is dirty:
// it carries its own change and must carry a Task trailer or fail. merge-tree needs
// git >= 2.38; on any error (including a conflicted merge, exit 1) the pair is not
// a clean signal — fail closed, the merge is dirty. Octopus merges (>2 parents) are
// checked pairwise: clean if the commit's tree equals ANY pairwise computed tree.
const treeOf = (sha) => {
  try { return git('rev-parse', `${sha}^{tree}`).trim(); } catch { return null; }
};
const computedMergeTrees = (parents) => {
  const trees = [];
  for (let i = 0; i < parents.length; i++) {
    for (let j = i + 1; j < parents.length; j++) {
      try {
        const out = git('merge-tree', '--write-tree', parents[i], parents[j]);
        const t = out.split('\n')[0].trim(); // exit 0: the tree oid is the first line
        if (/^[0-9a-f]{40,64}$/.test(t)) trees.push(t);
      } catch { /* conflict or unsupported git: not a clean signal */ }
    }
  }
  return trees;
};

for (const c of commits) {
  const parents = c.parents.split(/\s+/).filter(Boolean);
  c.isMerge = parents.length > 1; // FR-014
  if (c.isMerge) {
    const actual = treeOf(c.sha);
    c.mergeClean = actual !== null && computedMergeTrees(parents).includes(actual);
  }
  c.files = filesBySha.get(c.sha) || []; // FR-016
  c.preActivation = preActivationShas.has(c.sha); // FR-015
  delete c.parents;
}

let changedFiles = [];
try {
  changedFiles = git('diff', '--name-only', range).split('\n').filter(Boolean);
} catch { changedFiles = []; }

// -- run ---------------------------------------------------------------------------------
const result = checkTraceability({ specs, commits, testTags, changedFiles });

// -- FR-017 (spec 005): the derived dashboard block ----------------------------------------
// Everything the trace dashboard renders, derived here from the same repo data the check
// consumes — specs with their approval facts, requirements with EARS text and their
// tasks/commits/tests, and the counts. Nothing hand-typed. The issue-sync mapping is read
// read-only from .sync/issues.json when it exists (no link when absent, never a guess).
const APPROVED_LINE_RE = /APPROVED:\s*([^\n]+?)\s*(\d{4}-\d{2}-\d{2})/;
const DEFINITION_LINE_RE = /^\s*[-*]*\s*\*{0,2}(FR-\d+)\*{0,2}\s*:\s*(.+)$/gm;
const OPEN_DECISION_COUNT_RE = /status:?\s*(open|pending|blocked|unresolved)\b/gi;

const issueMap = new Map();
const issueMapFile = join(repo, '.sync', 'issues.json');
if (existsSync(issueMapFile)) {
  try {
    for (const [k, v] of Object.entries(JSON.parse(readFileSync(issueMapFile, 'utf8')))) issueMap.set(k, v);
  } catch { /* malformed mapping: no links, never a crash */ }
}

const dashSpecs = [];
const dashTasks = [];
const dashReqs = [];
const seenFr = new Set();
for (const s of specs) {
  const specText = String(s.specText || '');
  const approved = /^\s*(?:Status:\s*)?APPROVED\b/m.test(specText);
  let approver = null;
  let approverRole = null;
  let approvedAt = null;
  const al = specText.match(APPROVED_LINE_RE);
  if (al) {
    approver = al[1].replace(/\s*\([^)]*\)\s*$/, '').trim() || null;
    const role = al[1].match(/\(([^)]+)\)/);
    approverRole = role ? role[1].trim() : null;
    approvedAt = al[2];
  }
  dashSpecs.push({
    name: s.name,
    approved,
    approver,
    approverRole,
    approvedAt,
    openQuestions: (String(s.decisionsText || '').match(OPEN_DECISION_COUNT_RE) || []).length,
  });
  for (const t of parseTasks(s.tasksText)) dashTasks.push({ id: t.id, requirements: t.requirements, specName: s.name });
  for (const m of specText.matchAll(DEFINITION_LINE_RE)) {
    const [, id, ears] = m;
    if (seenFr.has(id)) continue;
    seenFr.add(id);
    const frTasks = dashTasks.filter((t) => t.specName === s.name && t.requirements.includes(id)).map((t) => t.id);
    dashReqs.push({
      id,
      ears: ears.trim(),
      specName: s.name,
      tasks: frTasks,
      commits: commits
        .filter((c) => c.taskTrailer && frTasks.includes(c.taskTrailer))
        .map((c) => ({ sha: c.sha, subject: c.subject })),
      testTag: testTags.includes(id),
      tests: testsByFr.get(id) || [],
      issues: issueMap.has(id) ? [issueMap.get(id)] : [],
    });
  }
}
result.dashboard = {
  counts: {
    specs: dashSpecs.length,
    requirements: dashReqs.length,
    tasks: dashTasks.length,
    tests: new Set(testTags).size,
  },
  specs: dashSpecs,
  tasks: dashTasks,
  testTags: [...new Set(testTags)],
  requirements: dashReqs,
};

const reportOut = opt('report-out');
const jsonOut = opt('json-out');
if (reportOut) writeFileSync(reportOut, result.report + '\n');
if (jsonOut) writeFileSync(jsonOut, JSON.stringify(result, null, 2) + '\n');

console.log(result.report);
if (result.failures.length) {
  console.error(`\nTRACE CHECK FAILED — ${result.failures.length} failure(s):`);
  for (const f of result.failures) console.error(`  [${f.rule}] ${f.message}`);
}
const areaFlags = result.flags.filter((f) => f.kind !== 'docs');
const docsFlags = result.flags.filter((f) => f.kind === 'docs');
if (areaFlags.length) {
  console.log(`\nAREA FLAGS — ${areaFlags.length} spec'd area(s) touched without their spec (a human decision, not a failure):`);
  for (const f of areaFlags) console.log(`  ${f.spec}: ${f.files.join(', ')}`);
}
if (docsFlags.length) {
  console.log(`\nDOCS FLAGS — ${docsFlags.length} commit(s) touching only documentation outside every spec's paths (a human decision, not a failure):`);
  for (const f of docsFlags) console.log(`  commit ${f.commit}: ${f.files.join(', ')}`);
}
process.exit(result.ok ? 0 : 1);
