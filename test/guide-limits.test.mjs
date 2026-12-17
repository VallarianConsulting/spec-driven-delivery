import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { MESSAGES, npmFailure } from '../kit/checks.mjs';

const REPO = join(dirname(fileURLToPath(import.meta.url)), '..');
const guide = readFileSync(join(REPO, 'docs/GUIDE.md'), 'utf8');
const sections = () => { const parts = guide.split(/^## /m).slice(1); return parts.map((p) => ({ title: p.split('\n')[0], body: p })); };

describe('the guide has five sections, in order, inside its limits (spec 012 FR-1219)', () => {
  // R: FR-1219
  it('has exactly five sections, in this order: install, sign in, connect Linear and GitHub, run one spec, push tickets into an epic', () => {
    const s = sections();
    expect(s).toHaveLength(5);
    const want = [/install/i, /sign in/i, /connect linear and github/i, /run one spec/i, /push tickets/i];
    s.forEach((x, i) => expect(x.title, `section ${i + 1}`).toMatch(want[i]));
    expect(guide.match(/^# /gm)).toHaveLength(1);
    expect(guide.match(/^### /gm)).toBeNull();
  });
  // R: FR-1219
  it('is at most 900 words and 120 lines', () => {
    const words = guide.split(/\s+/).filter(Boolean).length;
    expect(words).toBeLessThanOrEqual(900);
    expect(guide.replace(/\n$/, '').split('\n').length).toBeLessThanOrEqual(120);
    expect(words).toBeGreaterThan(300); // it is a guide, not a stub
  });
  // R: FR-1219
  it('gives each section the command to type, what you should see, and what to do if you do not', () => {
    for (const { title, body } of sections()) {
      expect(body, `${title}: a command to type`).toMatch(/\n {4}(npx|node) /);
      expect(body, `${title}: what you should see`).toMatch(/You should see/);
      expect(body, `${title}: what to do if you do not`).toMatch(/\bIf\b[^.\n]{3,}[.:]/);
    }
  });
  // R: FR-1219
  it('is written for a team lead who is not us: it names no person, company or machine of ours', () => {
    expect(guide).not.toMatch(/mithra|kira|beelink|vikon|superk|basement|\bEric\b|tailscale/i);
    expect(guide).not.toMatch(/\b(Fable|Opus|Sonnet)\b/);
  });
});

describe('the guide uses plain words (spec 012 FR-1220)', () => {
  // R: FR-1220
  it('uses none of: FR, EARS, MCP, PKCE, OAuth, loopback, trace, manifest, tailnet', () => {
    for (const w of ['FR', 'EARS', 'MCP', 'PKCE', 'OAuth', 'loopback', 'trace', 'manifest', 'tailnet']) {
      const re = w.length <= 4 ? new RegExp(`\\b${w}\\b`, 'i') : new RegExp(w, 'i');
      expect(guide, w).not.toMatch(re);
    }
  });
  // R: FR-1220
  it('names no spec number and no requirement or task id', () => {
    expect(guide).not.toMatch(/\bspec\s*#?\d{2,3}\b|\bspecs?\/\d{3}|\bFR-\d+|\bT-\d{3,}|\bVAL-\d+|\bFORGE-\d+/i);
  });
});

describe('the guide sends the reader on, and says what is needed first (spec 012 FR-1222)', () => {
  // R: FR-1222
  it('states the prerequisites in its first lines: Node, git, a Linear workspace they can add an app to, a GitHub repo they can read', () => {
    const first = guide.split('\n').slice(0, 6).join('\n');
    expect(first).toMatch(/Node 20 or newer/);
    expect(first).toMatch(/\bgit\b/);
    expect(first).toMatch(/Linear workspace where you can add an app/);
    expect(first).toMatch(/GitHub repo you can read/);
    expect(guide.indexOf('npx --yes')).toBeGreaterThan(guide.indexOf('You need'));
  });
  // R: FR-1222
  it('sends the reader to the full pages for the details instead of repeating them', () => {
    for (const page of ['docs/CONNECT-LINEAR.md', 'docs/CONNECT-GITHUB.md', 'docs/SETTINGS.md']) expect(guide, page).toContain(page);
    expect(guide).not.toMatch(/issues:create|device flow|client id|client_id/i); // the long pages own those details
  });
  // R: FR-1222
  it('says the Node it asks for is what the package asks for', () => {
    expect(JSON.parse(readFileSync(join(REPO, 'package.json'), 'utf8')).engines.node).toBe('>=20');
    expect(guide).toMatch(/Node 20 or newer/);
  });
});

describe('the three common install failures are copied from the checks, so they cannot drift (spec 012 FR-1205, FR-1219)', () => {
  // R: FR-1205
  it('says what the Node, git and npm messages say as their fix', () => {
    const node = MESSAGES.node({ found: '18.0.0', needs: '>=20' }).fix;
    const git = MESSAGES.git({}).fix;
    const net = npmFailure('npm error code ENOTFOUND\nnpm error network request failed\n').fix;
    expect(node).toMatch(/long-term release from nodejs\.org/);
    expect(guide).toMatch(/install the current long-term release from nodejs\.org/);
    expect(git).toContain('`git init`');
    expect(guide).toContain('run `git init`');
    expect(net).toMatch(/check your connection or proxy/);
    expect(guide).toMatch(/check your connection or proxy/);
  });
});
