import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { SOURCE } from '../kit/install.mjs';

const REPO = join(dirname(fileURLToPath(import.meta.url)), '..');
const read = (p) => readFileSync(join(REPO, p), 'utf8');
const ONE = `npx --yes ${SOURCE} install`;
const section = (text, heading) => { const i = text.indexOf(heading); if (i < 0) return ''; const rest = text.slice(i + heading.length); const j = rest.search(/\n## /); return heading + (j < 0 ? rest : rest.slice(0, j)); };
const OLD = [/npm i -D github:VallarianConsulting/, /node node_modules\/@vallarian\/spec-driven-delivery\/kit\/init\.mjs/, /npm init -y\s*\n\s*npm i/];

describe('the README names the one command and the guide (spec 012 FR-1224)', () => {
  const readme = read('README.md');
  // R: FR-1224
  it('has an install section with the one command, the guide, the check and the way back out', () => {
    const s = section(readme, '## Install in your own repo');
    expect(s.length).toBeGreaterThan(200);
    expect(s).toContain(ONE);
    expect(s).toContain('docs/GUIDE.md');
    expect(s).toMatch(/Node 20 or newer/);
    expect(s).toContain('spec doctor');
    expect(s).toContain('spec uninstall');
    expect(s).toMatch(/--dry-run/);
  });
  // R: FR-1224
  it('no longer lists the separate commands as the way to install', () => {
    const s = section(readme, '## Install in your own repo');
    for (const re of OLD) expect(s, String(re)).not.toMatch(re);
    expect(readme).not.toMatch(/npm i -D github:VallarianConsulting/);
  });
  // R: FR-1224
  it('keeps the trace dashboard installer as a separate, later step that the install does not run', () => {
    const s = section(readme, '## Install in your own repo');
    expect(s).toMatch(/trace dashboard.*separate|separate.*trace dashboard/is);
    expect(s).toContain('node scripts/dashboard/install.mjs');
    expect(readme).toContain('node scripts/dashboard/install.mjs');
  });
});

describe('QUICKSTART steps 1 and 2 name the one command and the guide (spec 012 FR-1224)', () => {
  const qs = read('docs/QUICKSTART.md');
  const head = qs.slice(0, qs.indexOf('## 3. Start a spec'));
  // R: FR-1224
  it('step 1 is the one command, and says which folder it must be run in and why', () => {
    expect(head).toContain(ONE);
    expect(head).toContain('docs/GUIDE.md');
    expect(head).toMatch(/Node 20 or newer/);
    expect(head).not.toMatch(/Node 18/);
    expect(head).toMatch(/git repo/i);
    expect(head).toMatch(/will not make (them|it) for you|does not make (them|it) for you|not .* for you/i);
  });
  // R: FR-1224
  it('no longer lists the separate commands as the way to install', () => {
    for (const re of OLD) expect(head, String(re)).not.toMatch(re);
    expect(qs).not.toMatch(/node node_modules\/@vallarian\/spec-driven-delivery\/kit\/init\.mjs/);
  });
  // R: FR-1224
  it('keeps its scripted-model walkthrough: the steps after the install, with their real output, are as they were', () => {
    expect(qs).toMatch(/^## 3\. Start a spec$/m);
    expect(qs).toMatch(/scripted/i);
    expect(qs).toMatch(/Started specs\/001-a-contact-form-for-a-flower/);
    expect(qs).toMatch(/approved spec/i);
    expect(qs.split('\n').length).toBeGreaterThan(200);
  });
  // R: FR-1224
  it('says where the longer story is: the guide for a team lead, the connect pages and the settings', () => {
    expect(qs).toContain('docs/GUIDE.md');
  });
});
