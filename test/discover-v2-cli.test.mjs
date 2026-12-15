import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { mkdtempSync, rmSync, readFileSync, writeFileSync, readdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { execFileSync, spawnSync } from 'node:child_process';
import { main } from '../src/discover/spec-cli.mjs';
import { SCRIPT, IDEA } from './fixtures/v2-scenario.mjs';

let root, fake, lines;
beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), 'spec-cli-'));
  fake = join(root, 'fake-model.json');
  writeFileSync(fake, JSON.stringify(SCRIPT));
  lines = [];
});
afterEach(() => { rmSync(root, { recursive: true, force: true }); });

// Run one `spec ...` command in-process; record it like a terminal transcript.
async function spec(args, env = { SPEC_FAKE_MODEL: fake }) {
  lines.push(`$ spec ${args.map((a) => (/[\s"]/.test(a) ? JSON.stringify(a) : a)).join(' ')}`);
  const out = [];
  const code = await main(['--root', root, ...args], {
    cwd: root, env,
    out: (s) => { out.push(s); lines.push(s); },
    err: (s) => { out.push(s); lines.push(s); },
  });
  return { code, text: out.join('\n') };
}
const specDir = () => join(root, 'specs', readdirSync(join(root, 'specs'))[0]);
const specMd = () => readFileSync(join(specDir(), 'spec.md'), 'utf8');

describe('spec CLI (FR-614)', () => {
  // R: FR-614
  it('start creates specs/NNN-slug with state, live spec and log, and shows the first question in the new format', async () => {
    const r = await spec(['start', IDEA, '--mode', 'human']);
    expect(r.code).toBe(0);
    expect(readdirSync(join(root, 'specs'))[0]).toMatch(/^001-add-a-refund-button/);
    expect(readdirSync(specDir()).sort()).toEqual(['question-log.md', 'spec.md', 'state.json']);
    expect(r.text).toMatch(/\[fullScope\]/);
    expect(r.text).toMatch(/Recommended because/);
    expect(r.text).toMatch(/D\) Custom/);
  });

  // R: FR-614
  it('answer records, next advances, status reports blockers', async () => {
    await spec(['start', IDEA, '--mode', 'human']);
    let r = await spec(['answer', 'fullScope', 'C']);
    expect(r.code).toBe(0);
    r = await spec(['next']);
    expect(r.text).toMatch(/\[v1slice\]/);
    r = await spec(['status']);
    expect(r.text).toMatch(/answer_mode: human/);
    expect(r.text).toMatch(/blocking approval/);
    expect(r.text).toMatch(/size: floor full/);
  });

  // R: FR-614
  it('a bad answer or unknown question exits 1 with the reason', async () => {
    await spec(['start', IDEA, '--mode', 'human']);
    expect((await spec(['answer', 'nope', 'A'])).code).toBe(1);
    const r = await spec(['answer', 'fullScope', ' ']);
    expect(r.code).toBe(1);
    expect(r.text).toMatch(/empty answer/);
  });

  // R: FR-614
  it('approve refuses with every blocker and exit 1; a bad mode or missing verb is a usage error', async () => {
    await spec(['start', IDEA, '--mode', 'human']);
    const r = await spec(['approve', '--by', 'Eric']);
    expect(r.code).toBe(1);
    expect(r.text).toMatch(/Approval refused/);
    expect(r.text).toMatch(/unanswered: f-money/);
    expect((await spec(['start', 'x', '--mode', 'robot'])).code).toBe(2);
    expect((await spec(['bogus'])).code).toBe(2);
  });

  // R: FR-614
  it('plan and dashboard are later-stage seams that refuse loudly (exit 3)', async () => {
    await spec(['start', IDEA, '--mode', 'human']);
    for (const v of ['plan', 'dashboard']) {
      const r = await spec([v]);
      expect(r.code).toBe(3);
      expect(r.text).toMatch(/not available in stage 1/);
    }
  });

  // R: FR-614
  it('with no model configured, evidence answering and the ambition pass are skipped LOUDLY and the gate stays closed', async () => {
    await spec(['start', IDEA, '--mode', 'evidence'], {});
    for (const [id, v] of [['fullScope', 'C'], ['v1slice', 'A'], ['goal', 'A'], ['behavior', 'D: When a staff member presses Refund, the system refunds the order.'], ['who', 'A'], ['f-done', 'A']]) {
      await spec(['answer', id, v], {});
    }
    const n = await spec(['next'], {});
    expect(n.text).toMatch(/skipped: no model configured/);
    expect(n.text).toMatch(/\[f-env\]/); // routed to a human instead
    const a = await spec(['ambition', 'run'], {});
    expect(a.code).toBe(4);
    expect(a.text).toMatch(/skipped: no model configured/);
    const c = await spec(['compare', 'run'], {});
    expect(c.code).toBe(4);
    const ap = await spec(['approve', '--by', 'Eric'], {});
    expect(ap.text).toMatch(/ambition pass skipped: no model configured/);
    expect(ap.text).toMatch(/compare-to-best skipped: no model configured/);
  });

  // R: FR-614
  it('the real binary runs from the command line (spec start via node)', () => {
    const r = spawnSync('node', [join(process.cwd(), 'src/discover/spec-cli.mjs'), 'start', 'Fix the typo in the footer', '--root', root, '--mode', 'human'], { encoding: 'utf8' });
    expect(r.status).toBe(0);
    expect(r.stdout).toMatch(/Started specs\/001-fix-the-typo/);
  });
});

describe('end to end: a scripted run of the whole engine (spec 006 proof of done, stage 1)', () => {
  // R: FR-613
  it('start, evidence answers with citations, a custom combination, an overrule that reopens, the thin gate, the floor and depth refusals, then approval', async () => {
    // 1. start in evidence mode: the first question is the final form, in the new format
    let r = await spec(['start', IDEA, '--mode', 'evidence']);
    expect(r.text).toMatch(/\[fullScope\]/);
    expect(r.text).toMatch(/Recommended because/);

    // 2. a human answers the goal-type questions (one with a custom answer using the word "later")
    await spec(['answer', 'fullScope', 'D: Staff refund whole or partial orders from the shop admin; the customer is emailed a receipt; finance gets a report; every refund is audited and reconcilable against the payment provider, with reason codes and a fraud flag on repeat refunds.']);
    await spec(['answer', 'v1slice', 'D: Whole-order refunds with an audit row, the receipt email and manager approval above the limit; partial refunds, reports and fraud flags are the rest of the final form.']);
    await spec(['answer', 'goal', 'D: Stop staff leaving the admin to refund by hand in the payment dashboard; we will do the reporting later.']);
    await spec(['answer', 'behavior', 'D: When a staff member presses Refund on a paid order, the system refunds the order through the payment provider, writes an audit row and emails the customer.']);
    await spec(['answer', 'who', 'D: Support staff press the button; the shop manager approves refunds above two hundred dollars; finance reads the audit rows.']);
    await spec(['answer', 'f-done', 'recommended']);

    // 3. next: the agent answers what it can prove, citing evidence, and stops at the first human-only question
    r = await spec(['next']);
    expect(r.text).toMatch(/\[agent\] f-env answered by agent, because: \.github\/workflows\/deploy\.yml:12/);
    expect(r.text).toMatch(/\[agent\] f-exists answered by agent, because: rg refund src\/ returned 0 hits/);
    expect(r.text).toMatch(/\[f-money\]/);
    expect(specMd()).toMatch(/answered by agent, because: .github\/workflows\/deploy\.yml:12/);

    // 4. money: opens a follow-up; the human answers it, then user-visible with a custom combination
    r = await spec(['answer', 'f-money', 'C']);
    expect(r.text).toMatch(/New follow-up: money-detail/);
    await spec(['answer', 'money-detail', 'D: Refunds up to the original charge only, a manager approves anything above two hundred dollars, and a kill switch environment variable disables the endpoint.']);
    r = await spec(['answer', 'f-eyes', 'B and C']);
    expect(r.text).toMatch(/owner must eyeball.*AND.*Customers will see it/);
    await spec(['answer', 'f-failure', 'B']);
    await spec(['answer', 'f-data', 'B']);
    await spec(['answer', 'data-detail', 'D: Order id, customer email and refund amount, kept seven years in the existing database, readable by finance and support only.']);
    r = await spec(['next']);
    expect(r.text).toMatch(/\[agent\] f-adopt answered by agent/);
    expect(r.text).toMatch(/\[agent\] f-deps answered by agent/);
    expect(r.text).toMatch(/\[probe:FR-001:failure\] What about failure/);

    // 5. a human overrules an agent answer: dependent sections reopen
    r = await spec(['answer', 'f-exists', 'B']);
    expect(r.text).toMatch(/Reopened by this answer \(answer them again\): f-adopt, f-deps, f-env, f-failure/);
    expect(r.text).toMatch(/New follow-up: exists-delta/);
    expect(specMd()).toMatch(/overruled the agent/);
    await spec(['answer', 'exists-delta', 'D: An admin order page exists; it has no refund action and no audit table, which are exactly what this adds.']);
    r = await spec(['next']);
    expect(r.text).toMatch(/\[agent\] f-env answered by agent/);
    expect(r.text).toMatch(/\[f-failure\]/); // the human-owned risk question reopened too (it depended on f-env)
    await spec(['answer', 'f-failure', 'B']);
    r = await spec(['next']);
    expect(r.text).toMatch(/\[agent\] f-adopt answered by agent/);
    expect(r.text).toMatch(/\[agent\] f-deps answered by agent/);

    // 6. requirements exist, so each gets the ten "what about" probes; answer them with the recommended option
    await spec(['answer', 'errors', 'D: When the payment provider rejects the refund, the system keeps the order paid, records the failure and shows the staff member the provider message.']);
    const state = JSON.parse(readFileSync(join(specDir(), 'state.json'), 'utf8'));
    const { probeQuestions } = await import('../src/discover/v2.mjs');
    for (const q of probeQuestions(state)) await spec(['answer', q.id, 'recommended']);

    // 7. approval is refused: expansion steps not run, "later" in the goal, no reasons
    r = await spec(['approve', '--by', 'Eric Newbury']);
    expect(r.code).toBe(1);
    expect(r.text).toMatch(/ambition pass not run/);
    expect(r.text).toMatch(/compare-to-best not run/);
    expect(r.text).toMatch(/thin word "later" in goal needs a written reason and a follow-up ticket/);

    // 8. run the ambition pass and compare-to-best with the fake model; decide every item with a reason
    r = await spec(['ambition', 'run']);
    expect(r.code).toBe(0);
    for (let n = 1; n <= 5; n++) await spec(['ambition', 'decide', String(n), n <= 3 ? 'accepted' : 'rejected', 'decided with the owner']);
    await spec(['compare', 'run']);
    for (let n = 1; n <= 3; n++) await spec(['compare', 'decide', String(n), 'rejected', 'covered by the audit report in the final form']);

    // 9. the floor: payments cannot finish as a paragraph; going below needs a reason
    await spec(['tier', 'paragraph']);
    r = await spec(['approve', '--by', 'Eric Newbury']);
    expect(r.code).toBe(1);
    expect(r.text).toMatch(/below the floor \(full: the idea touches money.*a written reason is required/);

    // 10. back to the floor; the thin word still blocks until a reason and a ticket exist
    await spec(['tier', 'full']);
    r = await spec(['approve', '--by', 'Eric Newbury']);
    expect(r.text).toMatch(/thin word "later"/);
    expect((await spec(['allow-thin', 'later', '--reason', 'reporting is a separate final-form slice'])).code).toBe(1); // no ticket
    await spec(['allow-thin', 'later', '--reason', 'reporting is a separate final-form slice', '--ticket', 'T-910']);

    // 11. everything answered: approval allowed, marker written
    r = await spec(['approve', '--by', 'Eric Newbury']);
    expect(r.code).toBe(0);
    expect(r.text).toMatch(/APPROVED by Eric Newbury/);
    expect(specMd()).toMatch(/^APPROVED: Eric Newbury \d{4}-\d{2}-\d{2}$/m);

    // 12. the depth floor on its own: a too-small spec is refused at its tier
    const other = join(root, 'other');
    lines.push('--- a second, tiny spec: the depth floor ---');
    const small = async (args) => { lines.push(`$ spec ${args.join(' ')}`); const o = []; const code = await main(['--root', other, ...args], { cwd: other, env: { SPEC_FAKE_MODEL: fake }, out: (s) => { o.push(s); lines.push(s); }, err: (s) => { o.push(s); lines.push(s); } }); return { code, text: o.join('\n') }; };
    await small(['start', IDEA, '--mode', 'human']);
    await small(['answer', 'goal', 'D: staff can refund orders']);
    r = await small(['approve', '--by', 'Eric Newbury']);
    expect(r.text).toMatch(/spec body is \d+ words; tier full needs at least 250/);

    if (process.env.SPEC_E2E_TRANSCRIPT) writeFileSync(process.env.SPEC_E2E_TRANSCRIPT, lines.join('\n') + '\n');
  });
});
