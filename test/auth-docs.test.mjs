import { describe, it, expect } from 'vitest';
import { readFileSync, existsSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { USAGE, BOOL_FLAGS, VALUE_FLAGS } from '../src/discover/spec-cli.mjs';
import { AUTH_USAGE } from '../src/auth/cli.mjs';
import { validateConfig } from '../src/config/validate.mjs';
import { DEFAULT_IDLE_HOURS, DEFAULT_MAX_DAYS } from '../src/auth/sessions.mjs';
import { LINK_MINUTES } from '../src/auth/link.mjs';
import { notListedMessage } from '../src/auth/access.mjs';

const REPO = join(dirname(fileURLToPath(import.meta.url)), '..');
const read = (p) => readFileSync(join(REPO, p), 'utf8');
const doc = read('docs/SIGN-IN.md');
const SUBS = AUTH_USAGE.replace(/^usage: spec auth /, '').split('|').map((x) => x.trim().split(' ')[0]);

/** Every command the page tells a person to type: an indented line, or an inline `spec ...`. */
function commands(text) {
  const out = [];
  for (const l of text.split('\n')) if (/^ {4,}(SPEC_[A-Z_]+=\S+ )?spec /.test(l)) out.push(l.trim().replace(/^SPEC_[A-Z_]+=\S+ /, ''));
  for (const m of text.matchAll(/`((?:SPEC_[A-Z_]+=\S+ )?spec [^`]+)`/g)) out.push(m[1].replace(/^SPEC_[A-Z_]+=\S+ /, ''));
  return out;
}
const verbsOfUsage = new Set(USAGE.replace(/^usage: spec /, '').split('|').map((v) => v.split(' ')[0]));

describe('docs/SIGN-IN.md is the operator\'s page, and every command in it exists (spec 013 FR-1276)', () => {
  // R: FR-1276
  it('names the five things the spec lists: turn it on, add and remove a person, end a session, GitHub down, locked out', () => {
    for (const must of ['## Turn it on', '## Add and remove people', '## End a session', '## When GitHub is down', '## When you are locked out', 'dashboard.public_origin', 'spec auth allow', 'spec auth link', 'spec auth reset']) expect(doc, must).toContain(must);
  });
  // R: FR-1276
  it('every `spec` command in it uses a verb the CLI has, and every spec auth word and flag is one the CLI knows', () => {
    const cmds = commands(doc);
    expect(cmds.length).toBeGreaterThan(8);
    for (const c of cmds) {
      const words = c.split(/\s+/).slice(1);
      expect(verbsOfUsage.has(words[0]), `spec ${words[0]} is not a verb in the usage line`).toBe(true);
      if (words[0] === 'auth' && words[1]) expect(SUBS, c).toContain(words[1]);
      for (const w of words.filter((x) => x.startsWith('--'))) expect([...BOOL_FLAGS, ...VALUE_FLAGS], `${c}: ${w}`).toContain(w.slice(2));
    }
  });
  // R: FR-1276
  it('documents every spec auth word the CLI has, so a new one cannot be left out', () => {
    expect(SUBS).toEqual(['allow', 'remove', 'list', 'sessions', 'revoke', 'link', 'reset', 'status']);
    for (const s of SUBS) expect(doc, `spec auth ${s}`).toMatch(new RegExp(`spec auth ${s}\\b`));
  });
  // R: FR-1276
  it('its settings examples are valid settings, and the numbers it states are the numbers the code uses', () => {
    const blocks = [...doc.matchAll(/\n {4,}(\{.*\})\n/g)].map((m) => JSON.parse(m[1]));
    expect(blocks.length).toBeGreaterThanOrEqual(2);
    for (const b of blocks) expect(validateConfig(b), JSON.stringify(b)).toEqual([]);
    expect(doc).toContain(`after ${DEFAULT_IDLE_HOURS} hours without use`);
    expect(doc).toContain(`${DEFAULT_MAX_DAYS} days`);
    expect(doc).toContain(`works once and for ${LINK_MINUTES} minutes`);
    expect(doc).toContain('`idle_hours` is 1 to 24, `max_days` is 1 to 30');
  });
  // R: FR-1276
  it('says what the three states of an unsigned person look like, in the words the page and the server use', () => {
    const page = read('src/dashboard/public/signin.html');
    expect(doc).toContain('Sign in with GitHub');
    expect(page).toContain('Sign in with GitHub');
    expect(doc).toContain(notListedMessage(null).replace('the person who runs this dashboard', '...'));
    expect(doc).toContain('Nobody has been set up to sign in yet.');
    expect(page).toContain('Nobody has been set up to sign in yet');
    expect(doc).toMatch(/GitHub cannot be reached the page says exactly that/);
  });
  // R: FR-1276
  it('the files, the environment variables and the other pages it names exist', () => {
    for (const f of ['docs/CONNECT-GITHUB.md']) expect(existsSync(join(REPO, f)), f).toBe(true);
    const src = ['src/dashboard/server.mjs', 'src/discover/spec-cli.mjs', 'src/config/load.mjs', 'src/auth/door.mjs', 'src/auth/signin-web.mjs'].map(read).join('\n');
    for (const v of new Set(doc.match(/SPEC_[A-Z_]+/g))) expect(src, v).toContain(v);
    const authSrc = ['access', 'sessions', 'link', 'log', 'statefile'].map((n) => read(`src/auth/${n}.mjs`)).join('\n');
    for (const f of ['access.json', 'sessions.json', 'links.json', 'auth.log']) { expect(doc, f).toContain(f); expect(authSrc, f).toContain(`'${f}'`); }
    expect(read('package.json')).toMatch(/"docs\/SIGN-IN\.md"/);
  });
});

describe('the README says a public address needs sign-in and a local address is unchanged (spec 013 FR-1276)', () => {
  const readme = read('README.md');
  // R: FR-1276
  it('the Who is acting section says a public address needs sign-in, that what a person answers is recorded under their own login, and that the local address is unchanged', () => {
    const who = readme.slice(readme.indexOf('## Who is acting'));
    const section = who.slice(0, who.indexOf('\n## ', 5) > 0 ? who.indexOf('\n## ', 5) : undefined);
    expect(section).toMatch(/public address is different: it needs sign-in/);
    expect(section).toMatch(/never accepts the URL's token/);
    expect(section).toMatch(/under their own GitHub login, never under `--as`/);
    expect(section).toMatch(/local address is unchanged/);
    expect(section).toContain('docs/SIGN-IN.md');
  });
  // R: FR-1276
  it('the password-link text and the public-origin text point at sign-in and say the local address is unchanged', () => {
    expect(readme).toMatch(/Treat the token like a password\. That is the local address.*works exactly as it always did.*a public address.*does not accept the token at all and needs people to sign in \(docs\/SIGN-IN\.md\)/);
    expect(readme).toMatch(/A public address needs sign-in, not the token.*The local address is unchanged and still takes the token\./);
    expect(readme).not.toMatch(/the token is still required\.(?! A public)/);
  });
});
