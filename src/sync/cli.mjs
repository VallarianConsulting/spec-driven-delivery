#!/usr/bin/env node
// Issue sync CLI (spec 003).
//
//   node src/sync/cli.mjs sync --tracker github|jira [--root <dir>] [--repo owner/name] [--dry-run]
//   node src/sync/cli.mjs close-merged --tracker github|jira --pr <number> [--repo owner/name] [--dry-run]
//
// Credentials are read ONLY from the environment (FR-213); there is no --token option.
//   GITHUB_TOKEN                          always (GitHub tracker; PR reads for close-merged)
//   GITHUB_REPOSITORY, GITHUB_API_URL     repo and API root (set by GitHub Actions)
//   JIRA_BASE_URL, JIRA_EMAIL, JIRA_API_TOKEN, JIRA_PROJECT   for --tracker jira

import { parseArgs } from 'node:util';
import { pathToFileURL } from 'node:url';
import { realpathSync } from 'node:fs';
import { loadTasks } from './tasks.mjs';
import { syncTasks, closeMergedPr } from './sync.mjs';
import { createGithubTracker } from './github.mjs';
import { createJiraTracker } from './jira.mjs';
import { createPrSource } from './prs.mjs';

const OPTIONS = {
  tracker: { type: 'string', default: 'github' },
  root: { type: 'string', default: '.' },
  repo: { type: 'string' },
  pr: { type: 'string' },
  'dry-run': { type: 'boolean', default: false },
  help: { type: 'boolean', default: false },
};

class UsageError extends Error {}

function need(env, names) {
  const missing = names.filter((n) => !env[n]);
  if (missing.length) throw new UsageError(`missing environment variable${missing.length > 1 ? 's' : ''}: ${missing.join(', ')}`);
}

function build(opts, env) {
  const repo = opts.repo || env.GITHUB_REPOSITORY;
  const api = env.GITHUB_API_URL || 'https://api.github.com';
  const serverUrl = env.GITHUB_SERVER_URL || 'https://github.com';
  const ref = env.SDD_SPEC_REF || 'main';
  if (opts.tracker === 'github') {
    need(env, ['GITHUB_TOKEN']);
    if (!repo) throw new UsageError('missing --repo owner/name (or GITHUB_REPOSITORY)');
    return { tracker: createGithubTracker({ baseUrl: api, token: env.GITHUB_TOKEN, repo, serverUrl, ref }), prSource: createPrSource({ baseUrl: api, token: env.GITHUB_TOKEN, repo }) };
  }
  if (opts.tracker === 'jira') {
    need(env, ['JIRA_BASE_URL', 'JIRA_EMAIL', 'JIRA_API_TOKEN', 'JIRA_PROJECT']);
    const tracker = createJiraTracker({
      baseUrl: env.JIRA_BASE_URL,
      email: env.JIRA_EMAIL,
      apiToken: env.JIRA_API_TOKEN,
      project: env.JIRA_PROJECT,
      specUrlBase: repo ? `${serverUrl}/${repo}/blob/${ref}` : '',
    });
    let prSource = null;
    return {
      tracker,
      get prSource() {
        // The merged PR lives on GitHub even when the tracker is Jira.
        if (!prSource) {
          need(env, ['GITHUB_TOKEN']);
          if (!repo) throw new UsageError('missing --repo owner/name (or GITHUB_REPOSITORY)');
          prSource = createPrSource({ baseUrl: api, token: env.GITHUB_TOKEN, repo });
        }
        return prSource;
      },
    };
  }
  throw new UsageError(`unknown tracker "${opts.tracker}" (use github or jira)`);
}

export async function main(argv, env = process.env, io = { out: console.log, err: console.error }) {
  try {
    let parsed;
    try {
      parsed = parseArgs({ args: argv, options: OPTIONS, allowPositionals: true, strict: true });
    } catch (e) {
      throw new UsageError(`unknown option or bad usage: ${e.message}`);
    }
    const [command] = parsed.positionals;
    const opts = parsed.values;
    if (opts.help || !['sync', 'close-merged'].includes(command)) {
      io.out('usage: cli.mjs <sync|close-merged> --tracker github|jira [--root dir] [--repo owner/name] [--pr n] [--dry-run]');
      return opts.help ? 0 : 2;
    }
    const { tracker, prSource } = build(opts, env);
    const dry = opts['dry-run'];

    if (command === 'sync') {
      const tasks = loadTasks(opts.root);
      const r = await syncTasks(tracker, tasks, { dryRun: dry });
      if (dry) {
        io.out('dry run: no write requests sent');
        for (const id of r.created) io.out(`would create ${id}`);
        for (const id of r.updated) io.out(`would update ${id}`);
      }
      if (r.notVisible.length) io.err(`warning: ${r.notVisible.join(', ')} created but not yet listable after the wait; do not rerun for a minute or duplicates may be created`);
      for (const d of r.duplicates) io.err(`warning: ${d.id} has duplicate issues ${d.numbers.join(', ')}; updated the first only`);
      io.out(`created ${r.created.length} updated ${r.updated.length} unchanged ${r.unchanged.length}`);
      return 0;
    }

    if (!opts.pr || !/^\d+$/.test(opts.pr)) throw new UsageError('close-merged needs --pr <number>');
    const r = await closeMergedPr(tracker, prSource, Number(opts.pr), { dryRun: dry });
    if (!r.merged) io.out(`PR #${r.pr} is not merged: nothing to do`);
    for (const id of r.closed) io.out(`${dry ? 'would close' : 'closed'} ${id}`);
    for (const id of r.alreadyClosed) io.out(`already closed ${id}`);
    for (const id of r.unmatched) io.out(`unmatched ${id}: no issue carries that task marker`);
    return 0;
  } catch (e) {
    io.err(`error: ${e.message}`);
    return e instanceof UsageError ? 2 : 1;
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(realpathSync(process.argv[1])).href) {
  main(process.argv.slice(2)).then((code) => process.exit(code));
}
