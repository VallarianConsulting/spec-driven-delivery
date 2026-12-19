// T-2090 (FR-2050): in lead mode the agent must see the repo it runs in, or it invents premises about a codebase it cannot read.
// When nothing is configured, evidence_roots defaults to the git repo root of the working directory.
import { execFileSync } from 'node:child_process';
import { realpathSync } from 'node:fs';

/** The git repo root that holds `cwd`, or null (not a repo, or no git). */
export function cwdRepoRoot(cwd) {
  try {
    const top = execFileSync('git', ['rev-parse', '--show-toplevel'], { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'], timeout: 5000 }).trim();
    return top ? realpathSync(top) : null;
  } catch { return null; }
}
