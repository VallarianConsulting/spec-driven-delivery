#!/usr/bin/env node
// CI-result fetcher (spec 005 T-403, FR-405).
//
// Writes the ci.json the dashboard consumes. Two modes, both honest:
//
//   node scripts/dashboard/ci-result.mjs --vitest <vitest-results.json>
//        [--trace <trace.json>] [--collector-rc <file>] [--vitest-rc <file>]
//        [--out ci.json]
//     Per-test outcomes from a vitest JSON report (the workflow runs vitest with
//     --reporter=json --outputFile). A requirement's outcome is derived from the
//     test FILES that carry its R: tag (the collector's dashboard block knows
//     them): any failure in its files -> "failed", otherwise "passed".
//
//     The workflow CAPTURES each step's exit code (rc=$? written to trace.rc /
//     vitest.rc — Kira-prime ruling 2026-12-15) and this step folds them into
//     ci.json as rc: { collector, vitest }. A failing check is data, recorded,
//     never discarded (FR-410).
//
//   node scripts/dashboard/ci-result.mjs [--out ci.json]
//     Degrades to the latest main run's CONCLUSION via the GitHub API using the
//     built-in GITHUB_TOKEN (read-only actions scope — no new secret). Per-test
//     outcomes stay null: the page must never guess (FR-405).
//
// Output: { recorded: boolean, runId?: string, conclusion?: string,
//           tests?: { "FR-###": "passed" | "failed" }, reason?: string }

import { readFileSync, writeFileSync } from 'node:fs';

// Each GitHub API call gives up after this long, so a hung API can never hang the CI step.
const API_TIMEOUT_MS = 20000;

const TEST_FAIL_RE = /\b(failed|failure)\b/i;

/**
 * Pure: derive per-FR outcomes from a vitest JSON report plus the dashboard
 * block's requirement->test-file mapping. Exported for tests.
 * @param {object} vitest  parsed vitest JSON report
 * @param {object} trace   collector JSON with dashboard block (optional)
 */
export function buildTests(vitest, trace) {
  const reqs = trace?.dashboard?.requirements || [];
  const results = []; // { file, failed } — every test-result file in the report
  for (const tr of vitest.testResults || []) {
    const file = tr.name || tr.assertionResults?.[0]?.ancestorTitles?.[0];
    if (!file) continue;
    const failed = (tr.assertionResults || []).some(
      (a) => a.status === 'failed' || (Array.isArray(a.failureMessages) && a.failureMessages.length > 0),
    );
    results.push({ file: String(file).replace(/^\.\//, ''), failed });
  }
  const tests = {};
  for (const r of reqs) {
    const files = (r.tests || []).map((f) => f.replace(/^\.\//, ''));
    if (!files.length) continue;
    const outcomes = [];
    for (const want of files) {
      // The vitest JSON reporter writes ABSOLUTE paths (verified on the first
      // main run, 49599288208: "0 FR outcomes"); the collector writes
      // repo-relative paths. Match on path suffix: EVERY result whose path
      // ends with the wanted path is merged in — an exact match is simply one
      // such hit; if ANY merged hit failed, the outcome is failed (fail
      // closed, like everything else here).
      const hits = results.filter(
        (res) => res.file === want || res.file.endsWith('/' + want) || want.endsWith('/' + res.file),
      );
      for (const hit of hits) outcomes.push(hit.failed ? 'failed' : 'passed');
    }
    if (!outcomes.length) continue; // no result for this FR's files: stay silent, never guess
    tests[r.id] = outcomes.includes('failed') ? 'failed' : 'passed';
  }
  return tests;
}

export async function main(argv, { fetch = globalThis.fetch, timeoutMs = API_TIMEOUT_MS, env = process.env } = {}) {
  const opt = (name) => {
    const i = argv.indexOf(`--${name}`);
    return i >= 0 && argv[i + 1] ? argv[i + 1] : null;
  };
  const out = opt('out') || 'ci.json';

  // Mode A: a vitest JSON report is present — derive per-test outcomes.
  const vitestPath = opt('vitest');
  if (vitestPath) {
    let vitest;
    let trace = null;
    try {
      vitest = JSON.parse(readFileSync(vitestPath, 'utf8'));
      const tracePath = opt('trace');
      if (tracePath) trace = JSON.parse(readFileSync(tracePath, 'utf8'));
    } catch (e) {
      console.error(`ci-result: cannot read ${vitestPath}: ${e.message} — degrading to no CI record`);
      writeFileSync(out, JSON.stringify({ recorded: false, reason: `vitest report unreadable: ${e.message}` }, null, 2) + '\n');
      return 0;
    }
    const conclusion = (vitest.testResults || []).some((tr) =>
      (tr.assertionResults || []).some((a) => a.status === 'failed')) ? 'failure' : 'success';
    // Kira-prime ruling 2026-12-15: the workflow's `|| true` steps CAPTURE their
    // exit codes (rc=$? -> trace.rc / vitest.rc); fold them into the JSON here so
    // a failing check is recorded data, never a discarded code.
    const readRc = (p) => {
      if (!p) return null;
      try {
        const v = readFileSync(p, 'utf8').trim();
        return /^-?\d+$/.test(v) ? Number(v) : null;
      } catch { return null; }
    };
    const result = {
      recorded: true,
      conclusion,
      tests: buildTests(vitest, trace),
      rc: { collector: readRc(opt('collector-rc')), vitest: readRc(opt('vitest-rc')) },
    };
    writeFileSync(out, JSON.stringify(result, null, 2) + '\n');
    console.log(`ci-result: wrote ${out} (conclusion ${conclusion}, ${Object.keys(result.tests).length} FR outcomes)`);
    return 0;
  }

  // Mode B: ask GitHub for the latest main run's conclusion. Built-in token only.
  const token = env.GITHUB_TOKEN;
  const repo = env.GITHUB_REPOSITORY;
  if (!token || !repo) {
    writeFileSync(out, JSON.stringify({ recorded: false, reason: 'no GITHUB_TOKEN / GITHUB_REPOSITORY — no CI run recorded' }, null, 2) + '\n');
    console.error('ci-result: no token or repository — degrading to no CI record');
    return 0;
  }
  const api = async (url) => {
    const r = await fetch(url, { headers: { Authorization: `Bearer ${token}`, Accept: 'application/vnd.github+json' }, signal: AbortSignal.timeout(timeoutMs) });
    if (!r.ok) throw new Error(`HTTP ${r.status} for ${url}`);
    return r.json();
  };
  try {
    const runs = await api(`https://api.github.com/repos/${repo}/actions/runs?branch=main&per_page=1`);
    const run = runs.workflow_runs?.[0];
    if (!run) {
      writeFileSync(out, JSON.stringify({ recorded: false, reason: 'no workflow runs on main yet' }, null, 2) + '\n');
      return 0;
    }
    const result = { recorded: true, runId: String(run.id), conclusion: run.conclusion || 'unknown', tests: null, rc: { collector: null, vitest: null } };
    writeFileSync(out, JSON.stringify(result, null, 2) + '\n');
    console.log(`ci-result: wrote ${out} (run ${result.runId}: ${result.conclusion}, per-test outcomes unavailable)`);
  } catch (e) {
    writeFileSync(out, JSON.stringify({ recorded: false, reason: `API failure: ${e.message}` }, null, 2) + '\n');
    console.error(`ci-result: API failure — ${e.message}`);
  }
  return 0;
}

const isMain = process.argv[1] && import.meta.url === `file://${process.argv[1]}`;
if (isMain) process.exitCode = await main(process.argv.slice(2));
