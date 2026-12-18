import { describe, it, expect } from 'vitest';
import { readFileSync, existsSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const REPO = join(dirname(fileURLToPath(import.meta.url)), '..');
const read = (p) => readFileSync(join(REPO, p), 'utf8');
const spec = read('specs/014-model-key-from-dashboard/spec.md');
const nine = read('specs/009-connectors/spec.md');

describe('spec 014 amends FR-924 by reference and edits nothing of spec 009 (spec 014 FR-1309)', () => {
  // R: FR-1309
  it('names FR-924 and says it amends it, and spec 009 still says what it said', () => {
    const fr = /^- \*\*FR-1309\*\*: (.+)$/m.exec(spec)[1];
    expect(fr).toMatch(/amends spec 009 FR-924 by reference/);
    expect(fr).toMatch(/MCP connector has no tool for the model key at all/);
    expect(nine).toContain('- **FR-924**: The dashboard and the MCP connector may use a connection to push, read and link, but shall have no request or tool that returns, exports, connects, revokes or resets a credential.');
  });
  // R: FR-1309
  it('the one credential the dashboard writes is the model key, on the local listener, and the Connections page files themselves are unchanged (still no form, no POST)', () => {
    const html = read('src/dashboard/public/connections.html'); const js = read('src/dashboard/public/connections.js');
    expect(html).not.toMatch(/<form|<input|method=/i);
    expect(js).not.toMatch(/method:\s*['"](POST|PUT|DELETE|PATCH)/i);
    expect(read('src/dashboard/public/modelkey.js')).toMatch(/\/api\/model-key/);
  });
});

describe('the guide, the README and the kit say the field exists (spec 014 FR-1310)', () => {
  // R: FR-1310
  it('the guide leads with the dashboard way, keeps the shell way, and keeps its five sections and its limits', () => {
    const guide = read('docs/GUIDE.md');
    expect(guide).toMatch(/open the dashboard's Connections page on your own computer, choose the provider, paste the key and press Save/);
    expect(guide).toContain('export SPEC_OPENROUTER_KEY=');
    expect(guide.split(/^## /m).slice(1)).toHaveLength(5);
    expect(guide.split(/\s+/).filter(Boolean).length).toBeLessThanOrEqual(900);
    expect(guide.replace(/\n$/, '').split('\n').length).toBeLessThanOrEqual(120);
  });
  // R: FR-1310
  it('the README says it is on the local address only, kept encrypted, shown by its last four, and that an environment key wins', () => {
    const r = read('README.md');
    const i = r.indexOf('**Model key** card');
    expect(i).toBeGreaterThan(0);
    const t = r.slice(i, i + 900);
    for (const must of ['encrypted store', 'never in `spec.config.json`', 'last four', 'local address', 'wins', 'spec doctor']) expect(t, must).toContain(must);
  });
  // R: FR-1310
  it('the model page the install writes names the field too', () => {
    expect(read('kit/templates/spec-model.md')).toMatch(/Or paste the key in the dashboard/);
    expect(existsSync(join(REPO, 'specs/014-model-key-from-dashboard/plan.md'))).toBe(true);
  });
});
