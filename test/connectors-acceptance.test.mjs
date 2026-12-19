import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { mkdtempSync, rmSync, readFileSync, readdirSync, writeFileSync, realpathSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, basename, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { startLinear } from './helpers/linear-standin.mjs';
import { startGitHub } from './helpers/github-standin.mjs';
import { findSecrets, textHasSecret } from './helpers/secrets.mjs';
import { ConnectionStore } from '../src/connectors/store.mjs';
import { main } from '../src/discover/spec-cli.mjs';
import { AnthropicModel } from '../src/discover/model.mjs';
import { probeQuestions } from '../src/discover/v2.mjs';
import { IDEA } from './fixtures/v2-scenario.mjs';
import { realShapedFetch } from './fixtures/v2-e2e.mjs';
import { markerFor } from '../src/connectors/marker.mjs';

const HERE = dirname(fileURLToPath(import.meta.url));
let L; let G; let root; let state; let env; let lines;
beforeEach(async () => {
  L = await startLinear(); G = await startGitHub(); lines = [];
  root = realpathSync(mkdtempSync(join(tmpdir(), 'acc-root-')));
  state = realpathSync(mkdtempSync(join(tmpdir(), 'acc-state-')));
  env = { XDG_STATE_HOME: state }; // no SPEC_CONNECTOR_KEY: the key file made at first connect is used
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

describe('the acceptance run, on stand-in Linear and GitHub (FR-971)', () => {
  // R: FR-971
  it('connects both, runs one spec from idea to an approved plan, and pushes its tickets into an epic that already exists; no token is anywhere but the encrypted file', async () => {
    const { fetch: modelFetch } = realShapedFetch();
    const model = new AnthropicModel({ apiKey: 'test-model-key', fetch: modelFetch });
    const answersQueue = ['ENG', '', 'ENG-12']; // team, no project, the existing epic
    const connect = { endpoints: L.endpoints, githubEndpoints: G.endpoints, sleep: async () => {}, backoffMs: 1, ask: async (q) => { lines.push(`? ${q}`); const a = answersQueue.shift() ?? ''; lines.push(`> ${a}`); return a; },
      openUrl: async (u) => { if (/linear|oauth\/authorize/.test(u)) await fetch(L.authorize(u)); else G.approveAll(); } };
    const spec = async (args, extra = {}) => {
      lines.push(`$ spec ${args.join(' ')}`);
      const code = await main(['--root', root, ...args], { cwd: root, env, model, connect, out: (s) => lines.push(String(s)), err: (s) => lines.push(String(s)), ...extra });
      lines.push(`[exit ${code}]`);
      return code;
    };

    // 1. connect both
    expect(await spec(['connect', 'linear'])).toBe(0);
    expect(await spec(['connect', 'github'])).toBe(0);
    expect(await spec(['connect', 'status'])).toBe(0);
    // the picker saved the tracker; the repo is added for the link step
    const cfgFile = join(root, 'spec.config.json');
    const cfg = JSON.parse(readFileSync(cfgFile, 'utf8'));
    expect(cfg.tracker).toEqual({ kind: 'linear', team: 'team-1', epic: 'ENG-12' });
    writeFileSync(cfgFile, JSON.stringify({ ...cfg, tracker: { ...cfg.tracker, repo: 'acme/app' } }, null, 2));
    expect(await spec(['config', 'check'])).toBe(0);

    // 2. one spec from idea to an approved plan
    expect(await spec(['start', IDEA, '--stakes', 'customer', '--mode', 'human'])).toBe(0);
    expect(await spec(['answer', 'f-scope', 'B'])).toBe(0); // T-2080: the scope question
    for (const [id, text] of ANSWERS) expect(await spec(['answer', id, text])).toBe(0);
    expect(await spec(['next'])).toBe(0); // T-2070: answers only record; `next` runs the model work they owe
    const dir = join(root, 'specs', readdirSync(join(root, 'specs'))[0]);
    for (const q of probeQuestions(JSON.parse(readFileSync(join(dir, 'state.json'), 'utf8')))) expect(await spec(['answer', q.id, 'R'])).toBe(0);
    expect(await spec(['ambition', 'run'])).toBe(0);
    for (let n = 1; n <= 5; n++) await spec(['ambition', 'decide', String(n), n <= 3 ? 'accepted' : 'rejected', 'decided with the owner']);
    expect(await spec(['compare', 'run'])).toBe(0);
    for (let n = 1; n <= 3; n++) await spec(['compare', 'decide', String(n), 'rejected', 'covered by the audit report']);
    expect(await spec(['approve', '--by', 'Eric'])).toBe(0);
    expect(await spec(['plan'])).toBe(0);
    const plan = JSON.parse(readFileSync(join(dir, 'plan.json'), 'utf8'));
    expect(plan.status).toBe('final');

    // 3. push the tickets into the epic that already exists
    const tasks = plan.tasks.length;
    expect(tasks).toBeGreaterThan(2);
    expect(await spec(['tickets', '--push'])).toBe(0);
    const made = L.created();
    expect(made).toHaveLength(tasks);
    expect(made.every((i) => i.parent === 'epic-1' && i.creator === 'u-1')).toBe(true); // children only, as the connected person
    expect(made.some((i) => /^Epic:/.test(i.title))).toBe(false); // no new epic
    expect(made.every((i) => i.description.trimEnd().endsWith(`via Spec tool: ${basename(dir)}`))).toBe(true);
    const rec = JSON.parse(readFileSync(join(dir, 'report', 'tickets.json'), 'utf8'));
    expect(rec.created.EPIC).toBe('epic-1');
    expect(rec.epic).toMatchObject({ existing: true, workspace: 'Acme Inc', key: 'ENG-12' });

    // 4. link pull requests (GitHub read only)
    const first = plan.tasks[0].id;
    G.repos['acme/app'].pulls = [{ number: 1, html_url: 'https://github.com/acme/app/pull/1', title: 'first change', head: { sha: 'f'.repeat(40) }, commits: [{ sha: '1'.repeat(40), message: `build it\n\nTask: ${first}` }] }];
    expect(await spec(['tickets', '--link'])).toBe(0);
    expect(L.attachments.map((a) => a.url)).toEqual(['https://github.com/acme/app/pull/1']);
    expect(G.nonGet()).toEqual([]);

    // 5. a rerun creates nothing twice
    const n = L.createdCount;
    expect(await spec(['tickets', '--push'])).toBe(0);
    expect(L.createdCount).toBe(n);
    expect(made.filter((i) => i.description.includes(markerFor(basename(dir), first)))).toHaveLength(1);

    // 6. no token, refresh token, client secret or key anywhere but the encrypted file (FR-922)
    const st = new ConnectionStore({ root, env });
    const lin = st.read('linear'); const gh = st.read('github');
    const keyBytes = readFileSync(join(st.dir, 'key'));
    const secrets = [lin.accessToken, lin.refreshToken, gh.accessToken, gh.refreshToken, keyBytes.toString('hex'), keyBytes.toString('base64')];
    expect(secrets.every((x) => x && x.length > 20)).toBe(true);
    expect(findSecrets([root], secrets)).toEqual([]); // the repo: config, state.json, reports, ticket files, logs
    expect(findSecrets([st.dir], secrets, (p) => basename(p) === 'key')).toEqual([]); // the state folder: even the ciphertext holds none in plain
    expect(textHasSecret(lines.join('\n'), secrets)).toBe(false); // everything the commands printed
    expect(L.sawSecret).toBeFalsy();
    expect(G.sawSecret).toBeFalsy();
    expect(JSON.stringify(L.authorizes)).not.toMatch(/write|admin/);
    // the dashboard page is covered by its own test; here, the status text and the settings check
    expect(existsSync(join(dir, 'report', 'tickets.json'))).toBe(true);

    // the transcript, for docs/CONNECTORS-PROOF.md
    if (process.env.SPEC_PROOF_OUT) writeFileSync(process.env.SPEC_PROOF_OUT, `${lines.join('\n')}\n`);
  }, 60000);
});

describe('docs/CONNECTORS-PROOF.md (FR-971)', () => {
  const doc = readFileSync(join(HERE, '..', 'docs', 'CONNECTORS-PROOF.md'), 'utf8');
  it('says plainly that the real run on a fresh workspace and repo is still pending', () => {
    expect(doc).toMatch(/## Real run: pending/);
    expect(doc).toMatch(/not been done/i);
  });
  it('records the stand-in run, labelled as a stand-in and not as the acceptance', () => {
    expect(doc).toMatch(/## Stand-in run \(not the acceptance\)/);
    expect(doc).toMatch(/\$ spec connect linear/);
    expect(doc).toMatch(/\$ spec tickets --push/);
  });
});
