import { describe, it, expect } from 'vitest';
import { mkdtempSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { main } from '../scripts/dashboard/ci-result.mjs';

// A GitHub API that never answers, but honours an abort signal like real fetch does.
const hangs = (url, opts = {}) => new Promise((_, reject) => {
  opts.signal?.addEventListener('abort', () => reject(opts.signal.reason));
});

describe('ci-result never hangs on the GitHub API (FR-405)', () => {
  // R: FR-405
  it('a GitHub API that never answers is recorded as an API failure within the timeout', async () => {
    const out = join(mkdtempSync(join(tmpdir(), 'cir-')), 'ci.json');
    const env = { GITHUB_TOKEN: 't', GITHUB_REPOSITORY: 'o/r' };
    const rc = await main(['--out', out], { fetch: hangs, timeoutMs: 50, env });
    expect(rc).toBe(0);
    const j = JSON.parse(readFileSync(out, 'utf8'));
    expect(j.recorded).toBe(false);
    expect(j.reason).toMatch(/API failure/);
  }, 3000);
});
