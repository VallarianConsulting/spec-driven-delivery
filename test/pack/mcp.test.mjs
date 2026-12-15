import { describe, it, expect } from 'vitest';
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';

const REPO = fileURLToPath(new URL('../..', import.meta.url));
const LITERAL_TOKEN = /(ghp_[A-Za-z0-9]{20,}|gho_[A-Za-z0-9]{20,}|ghs_[A-Za-z0-9]{20,}|github_pat_[A-Za-z0-9_]{20,}|Bearer\s+[A-Za-z0-9_\-.]{30,})/;

function files(dir) {
  const out = [];
  for (const e of readdirSync(dir)) {
    const p = join(dir, e);
    if (statSync(p).isDirectory()) out.push(...files(p));
    else out.push(p);
  }
  return out;
}

// R: FR-314
describe('GitHub MCP config (FR-314)', () => {
  const cfg = JSON.parse(readFileSync(join(REPO, '.mcp.json'), 'utf8'));
  const gh = cfg.mcpServers?.github;

  it('defines the official GitHub MCP server over HTTP', () => {
    expect(gh).toBeTruthy();
    expect(gh.type).toBe('http');
    expect(gh.url).toBe('https://api.githubcopilot.com/mcp/');
  });

  it('takes the token from an environment variable, by reference only', () => {
    expect(gh.headers.Authorization).toBe('Bearer ${GITHUB_PERSONAL_ACCESS_TOKEN}');
  });

  it('no file in the pack contains a literal token', () => {
    const scanned = [join(REPO, '.mcp.json'), ...files(join(REPO, '.claude'))];
    expect(scanned.length).toBeGreaterThan(5);
    for (const f of scanned) expect(LITERAL_TOKEN.test(readFileSync(f, 'utf8')), relative(REPO, f)).toBe(false);
  });

  it('the scan itself recognises a literal token (so a clean result means something)', () => {
    expect(LITERAL_TOKEN.test(`Authorization: Bearer ${'gh'}p_${'a1B2'.repeat(9)}`)).toBe(true);
    expect(LITERAL_TOKEN.test('Bearer ${GITHUB_PERSONAL_ACCESS_TOKEN}')).toBe(false);
  });
});
