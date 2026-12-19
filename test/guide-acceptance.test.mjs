import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { mkdtempSync, rmSync, readFileSync, readdirSync, writeFileSync, realpathSync, existsSync, mkdirSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { tmpdir } from 'node:os';
import { join, basename, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { startLinear } from './helpers/linear-standin.mjs';
import { startGitHub } from './helpers/github-standin.mjs';
import { findSecrets, textHasSecret } from './helpers/secrets.mjs';
import { ConnectionStore } from '../src/connectors/store.mjs';
import { main } from '../src/discover/spec-cli.mjs';
import { main as install } from '../kit/install.mjs';
import { AnthropicModel } from '../src/discover/model.mjs';
import { probeQuestions } from '../src/discover/v2.mjs';
import { IDEA } from './fixtures/v2-scenario.mjs';
import { realShapedFetch } from './fixtures/v2-e2e.mjs';
import { standIn } from './helpers/install-fixture.mjs';

const HERE = dirname(fileURLToPath(import.meta.url));
const GUIDE = readFileSync(join(HERE, '..', 'docs', 'GUIDE.md'), 'utf8');
const PROOF = readFileSync(join(HERE, '..', 'docs', 'GUIDE-PROOF.md'), 'utf8');
let L; let G; let root; let state; let env; let lines;
beforeEach(async () => {
  L = await startLinear(); G = await startGitHub(); lines = [];
  root = realpathSync(mkdtempSync(join(tmpdir(), 'guide-root-')));
  state = realpathSync(mkdtempSync(join(tmpdir(), 'guide-state-')));
  env = { XDG_STATE_HOME: state };
});
afterEach(async () => { await L.close(); await G.close(); rmSync(root, { recursive: true, force: true }); rmSync(state, { recursive: true, force: true }); });

const ANSWERS = [
  ['fullScope', 'D: Staff refund whole or partial orders from the shop admin; the customer is emailed a receipt; finance gets a report; every refund is audited and reconciled against the payment provider.'],
  ['v1slice', 'D: Whole-order refunds through the payment provider with an audit row and the receipt email; partial refunds and reports are the rest of the final form.'],
  ['goal', 'D: Stop staff leaving the admin to refund orders by hand in the payment dashboard, which loses the audit trail.'],
  ['behavior', 'D: When a staff member presses Refund on a paid order, the system refunds the order through the payment provider, writes an audit row and emails the customer.'],
  ['who', 'D: Support staff press the button; the shop manager approves refunds above two hundred dollars.'],
  ['f-done', 'A'], ['f-env', 'A'], ['f-exists', 'A'], ['f-adopt', 'B'], ['f-deps', 'A'], ['f-money', 'C'],
  ['money-detail', 'D: Up to the original charge only; a manager approves above two hundred dollars; an environment variable kill switch disables the endpoint.'],
  ['f-eyes', 'C'], ['f-failure', 'B'], ['f-data', 'B'],
  ['data-detail', 'D: Order id, customer email and refund amount, kept seven years in the existing database, readable by finance and support only.'],
  ['errors', 'D: When the payment provider rejects the refund, the system keeps the order paid, records the failure and shows the provider message.'],
];

// The commands the guide gives, with its placeholders filled in for this run.
const guideCommands = () => [...GUIDE.split('\n').filter((l) => /^ {4}(npx|node) /.test(l)).map((l) => l.trim()), ...[...GUIDE.matchAll(/`((?:npx|node) [^`]+)`/g)].map((m) => m[1])];
const fill = (c) => c.replace('"a short description of what you want built"', JSON.stringify(IDEA)).replace('ENG-123', 'ENG-12').replace('their-github-name', 'ada').replace('"Your Name"', '"Eric"');
const argsOf = (c) => (c.match(/"[^"]*"|\S+/g) || []).slice(2).map((x) => (/^".*"$/.test(x) ? JSON.parse(x) : x));

describe('the guide, followed from an empty folder to tickets in an existing epic, on stand-ins (spec 012 FR-1226)', () => {
  // R: FR-1226
  it('install, sign in, connect both, run one spec, push into the epic that exists; each step is a command the guide gives, and nothing secret is left', async () => {
    const { fetch: modelFetch } = realShapedFetch();
    const model = new AnthropicModel({ apiKey: 'test-model-key', fetch: modelFetch });
    const answersQueue = ['ENG', '', 'ENG-12'];
    const connect = { endpoints: L.endpoints, githubEndpoints: G.endpoints, sleep: async () => {}, backoffMs: 1, ask: async (q) => { lines.push(`? ${q}`); const a = answersQueue.shift() ?? ''; lines.push(`> ${a}`); return a; },
      openUrl: async (u) => { if (/linear|oauth\/authorize/.test(u)) await fetch(L.authorize(u)); else G.approveAll(); } };
    const given = guideCommands().map(fill);
    const ran = [];
    const spec = async (given0, extra = {}) => {
      const command = fill(given0);
      expect(given, `the guide does not give: ${command}`).toContain(command);
      ran.push(command);
      const args = [...argsOf(command), ...(extra.more || [])];
      lines.push(`$ ${command.replace(/^node scripts\/spec\.mjs/, 'spec').replace(JSON.stringify(IDEA), '"<the idea>"')}`);
      const code = await main(['--root', root, ...args], { cwd: root, env, model, connect, out: (s) => lines.push(String(s)), err: (s) => lines.push(String(s)), ...Object.fromEntries(Object.entries(extra).filter(([k]) => k !== 'more')) });
      lines.push(`[exit ${code}]`);
      return code;
    };
    const norm = (s) => String(s).replaceAll(root, '<folder>').replace(/\/tmp\/[\w.-]+/g, '<tmp>').replace(/127\.0\.0\.1:\d+/g, '<local>').replace(/state=[\w-]+/g, 'state=<state>').replace(/code_challenge=[\w-]+/g, 'code_challenge=<challenge>').replace(/\?t=[\w-]+/g, '?t=<token>').replace(/node: \d+\.\d+\.\d+/g, 'node: <version>').replace(/npm \d+\.\d+\.\d+/g, 'npm <version>').replace(/\d{4}-\d{2}-\d{2} \d{2}:\d{2} UTC/g, '<date> UTC').replace(/\d{4}-\d{2}-\d{2}/g, '<date>');

    // the folder the guide asks for: a git repo with a package.json (real git, real npm init)
    expect(spawnSync('git', ['init', '-q'], { cwd: root }).status).toBe(0);
    expect(spawnSync('npm', ['init', '-y'], { cwd: root, encoding: 'utf8' }).status).toBe(0);
    lines.push('$ git init', '$ npm init -y');

    // 1. install: the one command (real git and npm --version; the dependency step is a stand-in, as the real one needs the network)
    const one = given.find((c) => c.startsWith('npx'));
    lines.push(`$ ${one}`);
    const exec = standIn({ git: true });
    const real = async (cmd, a, o) => (cmd === 'git' ? (await import('../kit/checks.mjs')).defaultExec(cmd, a, o) : exec(cmd, a, o));
    const out = []; const err = [];
    const code = await install(['install'], { cwd: root, exec: real, out: (s) => out.push(String(s)), err: (s) => err.push(String(s)) });
    for (const l of [...out, ...err].join('\n').split('\n')) lines.push(norm(l));
    lines.push(`[exit ${code}]`);
    expect(code, err.join('\n')).toBe(0);
    for (const f of ['spec.config.json', 'scripts/spec.mjs', 'docs/GUIDE.md', 'docs/SETTINGS.md', 'docs/CONNECT-LINEAR.md', 'docs/CONNECT-GITHUB.md', 'docs/SIGN-IN.md', '.spec-install.json']) expect(existsSync(join(root, f)), f).toBe(true);
    expect(readFileSync(join(root, 'docs/GUIDE.md'), 'utf8')).toBe(GUIDE);
    expect(out.filter((l) => /^ok {3}/.test(l)).length).toBeGreaterThanOrEqual(7); // "a line starting ok for each check"
    expect(JSON.parse(readFileSync(join(root, 'package.json'), 'utf8')).devDependencies['@vallarian/spec-driven-delivery']).toBeTruthy();
    expect(await spec('node scripts/spec.mjs doctor', { checkExec: real })).toBe(0);

    // 2. sign in: nothing to do on one's own computer; the person who lets others in adds them
    expect(await spec('node scripts/spec.mjs auth allow ada')).toBe(0);
    expect(await spec('node scripts/spec.mjs auth list')).toBe(0);

    // 3. connect Linear and GitHub
    expect(await spec('node scripts/spec.mjs connect linear')).toBe(0);
    expect(await spec('node scripts/spec.mjs connect github')).toBe(0);
    expect(await spec('node scripts/spec.mjs connect status')).toBe(0);
    const cfg = JSON.parse(readFileSync(join(root, 'spec.config.json'), 'utf8'));
    expect(cfg.tracker).toEqual({ kind: 'linear', team: 'team-1', epic: 'ENG-12' });

    // 4. run one spec: start, answer (in the dashboard for a person; here by the same engine's CLI), approve, plan
    expect(await spec('node scripts/spec.mjs start "a short description of what you want built"')).toBe(0);
    const ask = async (args) => { lines.push(`$ spec ${args.join(' ')}`.replace(/\$ spec answer (\S+) .*/, '$$ spec answer $1 <the answer>')); const c = await main(['--root', root, ...args], { cwd: root, env, model, connect, out: (s) => lines.push(String(s)), err: (s) => lines.push(String(s)) }); lines.push(`[exit ${c}]`); return c; };
    expect(await ask(['answer', 'f-stakes', 'B'])).toBe(0); // the stakes question: a customer sees it (the dashboard asks it first for a person)
    expect(await ask(['answer', 'f-scope', 'B'])).toBe(0); // T-2080: the scope question
    for (const [id, text] of ANSWERS) expect(await ask(['answer', id, text])).toBe(0);
    expect(await ask(['next'])).toBe(0); // T-2070: answers only record; `next` runs the model work they owe
    const dir = join(root, 'specs', readdirSync(join(root, 'specs'))[0]);
    for (const q of probeQuestions(JSON.parse(readFileSync(join(dir, 'state.json'), 'utf8')))) expect(await ask(['answer', q.id, 'R'])).toBe(0);
    expect(await ask(['ambition', 'run'])).toBe(0);
    for (let n = 1; n <= 5; n++) await ask(['ambition', 'decide', String(n), n <= 3 ? 'accepted' : 'rejected', 'decided with the owner']);
    expect(await ask(['compare', 'run'])).toBe(0);
    for (let n = 1; n <= 3; n++) await ask(['compare', 'decide', String(n), 'rejected', 'covered by the audit report']);
    expect(await ask(['approve', '--by', 'Eric'])).toBe(0);
    expect(await ask(['plan'])).toBe(0);
    const plan = JSON.parse(readFileSync(join(dir, 'plan.json'), 'utf8'));
    expect(plan.status).toBe('final');
    // the dashboard command of the guide starts (here without opening a browser) and answers as the named person
    let server;
    expect(await spec('node scripts/spec.mjs dashboard --as "Eric"', { more: ['--no-open'], onServer: (d) => { server = d; } })).toBe(0);
    await server.close();

    // 5. push the tickets into the epic that already exists; a rerun creates nothing twice
    const tasks = plan.tasks.length;
    expect(await spec('node scripts/spec.mjs tickets --push --epic-parent ENG-12')).toBe(0);
    const made = L.created();
    expect(made).toHaveLength(tasks);
    expect(made.every((i) => i.parent === 'epic-1' && i.creator === 'u-1')).toBe(true);
    expect(made.some((i) => /^Epic:/.test(i.title))).toBe(false);
    const n = L.createdCount;
    expect(await spec('node scripts/spec.mjs tickets --push --epic-parent ENG-12')).toBe(0);
    expect(L.createdCount).toBe(n);
    expect(lines.join('\n')).toMatch(/Attached \d+ ticket\(s\) to \w+ \S+\. No epic was created/);

    // every command the guide gives that this run has not used is one a person runs on purpose later (uninstall, revoke, reset, remove, epic-project)
    const untouched = given.filter((c) => !ran.includes(c) && !/^npx/.test(c));
    expect(untouched.every((c) => /uninstall|revoke|reset|auth remove|epic-project|dashboard/.test(c))).toBe(true);

    // 6. the way back out keeps the team's work
    const out2 = [];
    expect(await main(['--root', root, 'uninstall', '--yes'], { cwd: root, env, out: (s) => out2.push(String(s)), err: (s) => out2.push(String(s)), checkExec: exec })).toBe(0);
    lines.push('$ spec uninstall --yes', ...out2.join('\n').split('\n').map(norm), '[exit 0]');
    expect(existsSync(join(root, 'specs'))).toBe(true);
    expect(existsSync(join(root, 'report')) || existsSync(join(dir, 'report'))).toBe(true);
    expect(existsSync(join(root, 'scripts/spec.mjs'))).toBe(false);
    expect(existsSync(join(root, 'docs/GUIDE.md'))).toBe(false);

    // no token, refresh token, client secret or key anywhere but the encrypted file
    const st = new ConnectionStore({ root, env });
    const lin = st.read('linear'); const gh = st.read('github');
    const keyBytes = readFileSync(join(st.dir, 'key'));
    const secrets = [lin.accessToken, lin.refreshToken, gh.accessToken, gh.refreshToken, keyBytes.toString('hex'), keyBytes.toString('base64')];
    expect(findSecrets([root], secrets)).toEqual([]);
    expect(textHasSecret(lines.join('\n'), secrets)).toBe(false);

    const T = lines.map(norm).join('\n').split('\n');
    if (process.env.SPEC_PROOF_OUT) writeFileSync(process.env.SPEC_PROOF_OUT, `${T.join('\n')}\n`);
    // the document records exactly this run (paths, ports, dates aside), so it cannot drift from what the test does
    for (const line of T.filter((l) => l.trim())) expect(PROOF, `GUIDE-PROOF.md is missing: ${line}`).toContain(line);
  }, 120000);
});

describe('docs/GUIDE-PROOF.md says what has and has not been done (spec 012 FR-1226)', () => {
  // R: FR-1226
  it('marks the real run pending and says who, what and why: a person who did not write the tool, only the guide in front of them, an empty folder to tickets in an epic that exists', () => {
    expect(PROOF).toMatch(/^## Real run: pending$/m);
    expect(PROOF).toMatch(/has not been done/);
    for (const need of ['did not write the tool', 'only the guide', 'empty folder', 'epic that already exists', 'every place they stopped']) expect(PROOF, need).toContain(need);
    expect(PROOF).toMatch(/not named|not decided|Eric/);
  });
  // R: FR-1226
  it('keeps the stand-in run apart from the acceptance and lists what the real run must settle, including what is not decided', () => {
    expect(PROOF).toMatch(/^## Stand-in run \(not the acceptance\)$/m);
    expect(PROOF).toMatch(/does not prove/);
    expect(PROOF).toMatch(/^### What the real run must settle$/m);
    expect(PROOF).toMatch(/npm/);
    expect(PROOF).toMatch(/placeholder/i);
  });
});
