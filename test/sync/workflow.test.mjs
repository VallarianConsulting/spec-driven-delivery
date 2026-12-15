import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';

const wf = readFileSync(new URL('../../.github/workflows/issue-sync.yml', import.meta.url), 'utf8');
const job = (name) => {
  const start = wf.indexOf(`\n  ${name}:`);
  expect(start, `job ${name} present`).toBeGreaterThan(-1);
  const rest = wf.slice(start + 1);
  const next = rest.slice(1).search(/\n  [a-z][\w-]*:\n/);
  return next === -1 ? rest : rest.slice(0, next + 1);
};

// R: FR-216
describe('issue-sync workflow (FR-216)', () => {
  it('triggers on pull_request closed and on pushes to main that touch a tasks.md', () => {
    expect(wf).toMatch(/pull_request:\s*\n\s+types: \[closed\]/);
    expect(wf).toMatch(/push:\s*\n\s+branches: \[main\]\s*\n\s+paths:\s*\n\s+- 'specs\/\*\*\/tasks\.md'/);
  });

  it('close-merged job runs only when the PR was merged, with that PR number', () => {
    const j = job('close-merged');
    expect(j).toMatch(/if: github\.event_name == 'pull_request' && github\.event\.pull_request\.merged == true/);
    expect(j).toContain('close-merged --tracker github --pr ${{ github.event.pull_request.number }}');
  });

  it('sync job runs only on push and runs the sync command', () => {
    const j = job('sync');
    expect(j).toMatch(/if: github\.event_name == 'push'/);
    expect(j).toContain('sync --tracker github');
    expect(j).toMatch(/concurrency:\s*\n\s+group: issue-sync\s*\n\s+cancel-in-progress: false/);
  });

  it('takes credentials from the Actions token and secrets, never inline, with least privilege', () => {
    expect(wf).toContain('GITHUB_TOKEN: ${{ secrets.GITHUB_TOKEN }}');
    expect(wf).toContain('JIRA_API_TOKEN: ${{ secrets.JIRA_API_TOKEN }}');
    expect(wf).toMatch(/permissions:\s*\n\s+contents: read\s*\n\s+issues: write\s*\n\s+pull-requests: read/);
    expect(wf).not.toMatch(/(ghp_|gho_|github_pat_|ATATT)/);
  });
});
