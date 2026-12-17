// Spec 009 FR-933: the one validated edit of spec.config.json. It keeps every other key, is refused when the file is not valid
// JSON (so a half-edited file is never "repaired" by overwriting it), and is refused when the result would not pass the checks.
import { readFileSync, existsSync } from 'node:fs';
import { join } from 'node:path';
import { loadConfig } from './load.mjs';
import { validateConfig, formatProblems } from './validate.mjs';
import { safeWrite } from '../discover/safe-write.mjs';

export class ConfigEditError extends Error {
  constructor(message) { super(message); this.name = 'ConfigEditError'; this.exit = 2; }
}

/**
 * @param {string} root
 * @param {(config: object) => object} change  returns the new whole config (it gets a copy; other keys come through untouched)
 * @returns {object} the config as written
 */
export function editConfig(root, change, { env = {} } = {}) {
  const file = join(root, 'spec.config.json');
  let current = {};
  if (existsSync(file)) {
    const loaded = loadConfig(root, { env: { ...env, SPEC_SAFE_MODE: '' } });
    if (loaded.jsonError || (loaded.error && !loaded.problems.length)) throw new ConfigEditError(`spec.config.json was not changed: ${loaded.error}`);
    current = JSON.parse(readFileSync(file, 'utf8')); // valid JSON here; other problems are checked on the result below
  }
  const next = change(JSON.parse(JSON.stringify(current)));
  const problems = validateConfig(next);
  if (problems.length) throw new ConfigEditError(`spec.config.json was not changed: the result would not be valid.\n${formatProblems(problems)}`);
  safeWrite(root, 'spec.config.json', `${JSON.stringify(next, null, 2)}\n`);
  return next;
}

/** Set `tracker` for Linear: kind, team, project and epic (the given keys), leaving the other tracker keys and every other key alone. */
export function setLinearTracker(root, pick, opts) {
  return editConfig(root, (c) => {
    const t = { ...(c.tracker || {}), kind: 'linear', team: pick.team };
    for (const k of ['project', 'epic', 'epic_kind']) { if (pick[k]) t[k] = pick[k]; else delete t[k]; }
    delete t.repo;
    return { ...c, tracker: t };
  }, opts);
}
