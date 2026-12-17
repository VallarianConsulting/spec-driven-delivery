import { describe, it, expect } from 'vitest';
import { readFileSync, existsSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { USAGE, BOOL_FLAGS, VALUE_FLAGS } from '../src/discover/spec-cli.mjs';
import { AUTH_USAGE } from '../src/auth/cli.mjs';
import { SOURCE, CARRIED, USAGE as INSTALL_USAGE } from '../kit/install.mjs';
import { plannedFiles } from '../kit/init.mjs';

const REPO = join(dirname(fileURLToPath(import.meta.url)), '..');
const guide = readFileSync(join(REPO, 'docs/GUIDE.md'), 'utf8');
const cliSource = readFileSync(join(REPO, 'src/discover/spec-cli.mjs'), 'utf8');

// Every command the guide tells a person to type: an indented line, or an inline `...` that starts with npx or node.
const commands = () => {
  const out = [];
  for (const l of guide.split('\n')) if (/^ {4}(npx|node) /.test(l)) out.push(l.trim());
  for (const m of guide.matchAll(/`((?:npx|node) [^`]+)`/g)) out.push(m[1]);
  return out;
};
const cli = (c) => /^node scripts\/spec\.mjs (.+)$/.exec(c);
const words = (s) => s.match(/"[^"]*"|\S+/g);
const verbs = new Set(USAGE.replace(/^usage: spec /, '').split('|').map((x) => x.trim().split(' ')[0]));

// The flags a verb documents: those on its segment of the usage line and on its line of the header of spec-cli.mjs. A flag the parser does not
// know at all is refused with "unknown flag", so it must be in the parser's lists too.
function documentedFlags(verb) {
  const seg = USAGE.replace(/^usage: spec /, '').split('|').filter((x) => x.trim().split(' ')[0] === verb || new RegExp(`^${verb}\\b`).test(x.trim()));
  const head = cliSource.split('\n').filter((l) => /^\/\/\s+spec /.test(l) && new RegExp(`^//\\s+spec ${verb}\\b`).test(l));
  return new Set([...seg, ...head].flatMap((t) => [...t.matchAll(/--([a-z-]+)/g)].map((m) => m[1])));
}
// `tickets --push|--link [--repo ...] [--epic ...|--epic-parent <id>|...` is one segment: split it from the verb that follows (usage uses | inside it)
const ticketsFlags = new Set([...USAGE.match(/tickets [^|]*(?:\|[^|]*){0,6}/)[0].matchAll(/--([a-z-]+)/g)].map((m) => m[1]));

describe('every command the guide tells a person to type exists (spec 012 FR-1221)', () => {
  // R: FR-1221
  it('finds the commands: there are at least a dozen, and each starts with npx or node', () => {
    const c = commands();
    expect(c.length).toBeGreaterThanOrEqual(12);
    for (const x of c) expect(x).toMatch(/^(npx --yes |node scripts\/spec\.mjs )/);
  });
  // R: FR-1221
  it('the install command is the one the installer runs from, with the word install', () => {
    const npx = commands().filter((c) => c.startsWith('npx'));
    expect(npx).toEqual([`npx --yes ${SOURCE} install`]);
    expect(INSTALL_USAGE).toMatch(/\[install\]/);
  });
  // R: FR-1221
  it('the verb of every `node scripts/spec.mjs` command is in the usage line of the CLI', () => {
    for (const c of commands()) {
      const m = cli(c); if (!m) continue;
      const w = words(m[1]);
      expect(verbs.has(w[0]), `"${w[0]}" in: ${c}`).toBe(true);
    }
    expect(commands().filter((c) => cli(c)).length).toBeGreaterThanOrEqual(10);
  });
  // R: FR-1221
  it('the word after connect and after auth is one the CLI has, and the usage line of each says so', () => {
    const connect = USAGE.match(/connect status\|linear\|github\|revoke\|reset/)[0];
    const authSubs = AUTH_USAGE.replace(/^usage: spec auth /, '').split('|').map((x) => x.trim().split(' ')[0]);
    for (const c of commands()) {
      const m = cli(c); if (!m) continue;
      const w = words(m[1]);
      if (w[0] === 'connect') expect(connect.split(' ')[1].split('|'), c).toContain(w[1]);
      if (w[0] === 'connect' && ['revoke'].includes(w[1])) expect(['linear', 'github'], c).toContain(w[2]);
      if (w[0] === 'connect' && w[1] === 'reset') expect(['linear', 'github', 'all'], c).toContain(w[2]);
      if (w[0] === 'auth') expect(authSubs, c).toContain(w[1]);
    }
  });
  // R: FR-1221
  it('every flag a command uses is one the CLI parses and one that verb documents', () => {
    const known = new Set([...BOOL_FLAGS, ...VALUE_FLAGS]);
    let seen = 0;
    for (const c of commands()) {
      const m = cli(c); if (!m) continue;
      const w = words(m[1]);
      for (const f of w.filter((x) => x.startsWith('--')).map((x) => x.slice(2))) {
        seen += 1;
        expect(known.has(f), `--${f} is unknown to the parser (${c})`).toBe(true);
        const ok = w[0] === 'tickets' ? ticketsFlags : documentedFlags(w[0]);
        expect(ok.has(f), `--${f} is not documented for \`${w[0]}\` (${c})`).toBe(true);
      }
    }
    expect(seen).toBeGreaterThanOrEqual(3); // --as, --push, --epic-parent at least
  });
  // R: FR-1221
  it('the epic flags the guide names are the ones the push reads', () => {
    expect(guide).toContain('--epic-parent');
    expect(guide).toContain('--epic-project');
    expect(cliSource).toMatch(/flags\['epic-parent'\]/);
    expect(cliSource).toMatch(/flags\['epic-project'\]/);
  });
  // R: FR-1221
  it('every file path the guide names exists in this repo or in what the install writes', () => {
    const written = new Set([...plannedFiles(), ...CARRIED]);
    const paths = [...new Set(guide.match(/\b(?:docs|scripts|src|kit|specs)\/[\w./-]*\w\.(?:md|mjs|json|yml)\b/g))];
    expect(paths.length).toBeGreaterThanOrEqual(5);
    for (const p of paths) {
      const inRepo = existsSync(join(REPO, p));
      expect(inRepo || written.has(p), `${p} is neither in the repo nor written by the install`).toBe(true);
      // a team does not have this repo: the page must be one the install writes (or the entry the install writes)
      expect(written.has(p), `${p} is in this repo but a team that installed would not have it`).toBe(true);
    }
  });
  // R: FR-1221
  it('a path in a command is exactly the entry the install writes', () => {
    for (const c of commands()) { const m = /^node (\S+)/.exec(c); if (m) expect(plannedFiles(), c).toContain(m[1]); }
  });
});
