#!/usr/bin/env node
// One-command installer for the trace dashboard (spec 005 T-405, FR-423).
//
//   node scripts/dashboard/install.mjs [--repo <dir>]
//
// Writes the GitHub Actions workflow and the snapshot README into the repo and
// LISTS what it wrote. No scope warnings, no scope changes (FR-423): the
// workflow uses the built-in GITHUB_TOKEN with read-only permissions.
// The buyer's own knobs live in docs/dashboard/README.md (FR-424).

import { writeFileSync, mkdirSync, existsSync } from 'node:fs';
import { join, resolve } from 'node:path';

export const WORKFLOW_YML = `name: dashboard
# Spec 005 (FR-411): regenerate the trace dashboard on every merge to main,
# daily regardless, and on demand. The workflow NEVER commits to main — it
# generates the page as an artifact and optionally deploys Pages. The committed
# copy under docs/dashboard/ is a snapshot refreshed in normal PRs.
on:
  push:
    branches: [main]
  schedule:
    - cron: '17 4 * * *'
  workflow_dispatch:
permissions:
  contents: read
  actions: read
  # deploy-pages needs these two: the Pages deploy authenticates with an OIDC
  # token minted per job. Everything else stays read.
  pages: write
  id-token: write
concurrency:
  group: dashboard
  cancel-in-progress: true
jobs:
  dashboard:
    runs-on: ubuntu-latest
    steps:
      - uses: actions/checkout@v4
        with:
          fetch-depth: 0
      - uses: actions/setup-node@v4
        with:
          node-version: 20
      - run: npm ci
      - name: Collect full history
        # The collector exits 1 when the check fails — that is data, not an
        # error (FR-410): the dashboard mirrors the chain, it does not gate.
        # The exit code is CAPTURED (rc=$? -> trace.rc), never discarded
        # (Kira-prime ruling 2026-12-15); the ci-result step folds it into ci.json.
        run: |
          BASE=$(git rev-list --max-parents=0 HEAD | head -1)
          rc=0
          node scripts/trace/collect.mjs --base "$BASE" --head HEAD --json-out trace.json --report-out trace-report.txt || rc=$?
          echo "$rc" > trace.rc
          test -s trace.json
      - name: Unit suite (feeds the CI result)
        # Exit codes are inputs, not gates: a failing suite is recorded, and
        # the page still generates with the red state (FR-405/FR-410).
        # CAPTURED (rc=$? -> vitest.rc), never discarded.
        run: |
          rc=0
          npx vitest run --reporter=json --outputFile=vitest-results.json --minWorkers=2 --maxWorkers=2 || rc=$?
          echo "$rc" > vitest.rc
          test -s vitest-results.json
      - name: CI result
        run: node scripts/dashboard/ci-result.mjs --vitest vitest-results.json --trace trace.json --collector-rc trace.rc --vitest-rc vitest.rc --out ci.json
      - name: Generate dashboard
        run: node scripts/dashboard/generate.mjs --json trace.json --ci ci.json --out docs/dashboard/index.html --repo "$GITHUB_REPOSITORY"
      - uses: actions/upload-artifact@v4
        with:
          name: dashboard
          path: docs/dashboard/index.html
      - name: Stage Pages artifact (optional)
        if: vars.PAGES_ENABLED == 'true'
        run: |
          mkdir -p _site
          cp docs/dashboard/index.html _site/index.html
      - uses: actions/upload-pages-artifact@v3
        if: vars.PAGES_ENABLED == 'true'
        with:
          path: _site
      - uses: actions/deploy-pages@v4
        if: vars.PAGES_ENABLED == 'true'
`;

export const SNAPSHOT_README = `# The committed dashboard is a SNAPSHOT

This page is generated, never hand-typed. The live view is the CI artifact (or
Pages, when enabled); the copy committed here is a snapshot with its own
"as of" timestamp, refreshed in normal PRs like any other repo file.

## Refresh the snapshot (a normal PR)

    node scripts/trace/collect.mjs --base $(git rev-list --max-parents=0 HEAD | head -1) --head HEAD --json-out trace.json --report-out trace-report.txt || true
    npx vitest run --reporter=json --outputFile=vitest-results.json || true
    node scripts/dashboard/ci-result.mjs --vitest vitest-results.json --trace trace.json --out ci.json
    node scripts/dashboard/generate.mjs --json trace.json --ci ci.json --out docs/dashboard/index.html --repo <owner/name>

Commit the regenerated docs/dashboard/index.html in a PR with a \`Task: T-###\`
trailer. The page shows its own "as of" date and warns the reader after 48 hours.

## Buyer settings

- **Approver display** (FR-424): \`--approver-display role\` shows the approver's
  role label instead of their handle (set \`DASHBOARD_APPROVER_DISPLAY=role\` in
  the workflow environment to make it the repo default).
- **Pages** (FR-413): set the repository variable \`PAGES_ENABLED=true\` (Settings
  → Secrets and variables → Actions → Variables) and enable Pages with
  "Source: GitHub Actions". The workflow deploys the generated page; when Pages
  is off, the artifact is the live view.
`;

function main(argv) {
  const i = argv.indexOf('--repo');
  const dir = i >= 0 && argv[i + 1] ? resolve(argv[i + 1]) : process.cwd();
  const files = [
    ['.github/workflows/dashboard.yml', WORKFLOW_YML],
    ['docs/dashboard/README.md', SNAPSHOT_README],
  ];
  const written = [];
  for (const [rel, content] of files) {
    const abs = join(dir, rel);
    mkdirSync(join(abs, '..'), { recursive: true });
    writeFileSync(abs, content);
    written.push(rel);
  }
  // FR-423: the installer LISTS what it wrote — no silent writes.
  console.log(`dashboard installer: wrote ${written.length} file(s) into ${dir}:`);
  for (const rel of written) console.log(`  wrote ${rel}`);
  console.log('next: commit these files in a PR; the workflow runs on the next merge to main.');
  if (existsSync(join(dir, 'package.json'))) console.log('note: npm ci runs in CI — keep package-lock.json committed.');
  return 0;
}

if (process.argv[1] && import.meta.url === `file://${process.argv[1]}`) {
  process.exitCode = main(process.argv.slice(2));
}
