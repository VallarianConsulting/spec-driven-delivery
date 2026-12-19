import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { mkdtempSync, rmSync, readFileSync, readdirSync, mkdirSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { main } from '../src/discover/spec-cli.mjs';
import { saveState } from '../src/discover/store.mjs';
import { AnthropicModel } from '../src/discover/model.mjs';
import { startSpec, applyAnswer, probeQuestions, runAmbition, runCompare, decideItem } from '../src/discover/v2.mjs';
import { IDEA } from './fixtures/v2-scenario.mjs';
import { realShapedFetch } from './fixtures/v2-e2e.mjs';

let root, lines;
beforeEach(() => { root = mkdtempSync(join(tmpdir(), 'spec-e2e-')); lines = []; });
afterEach(() => { rmSync(root, { recursive: true, force: true }); });

// The fetch in v2-e2e.mjs answers by the system prompt it receives, so this also proves each task gets its own prompt.
describe('scripted end to end run with real-shaped replies (FR-635)', () => {
  // R: FR-635
  it('answers, approves, plans and challenges to quiescence; the transcript shows each step', async () => {
    const { fetch, log } = realShapedFetch();
    const model = new AnthropicModel({ apiKey: 'test-key', fetch });
    const spec = async (args) => {
      lines.push(`$ spec ${args.join(' ')}`);
      const code = await main(['--root', root, ...args], { cwd: root, env: {}, model, out: (s) => lines.push(s), err: (s) => lines.push(s) });
      lines.push(`[exit ${code}]`);
      return code;
    };
    // 1. start, then answer every required question through the CLI.
    await spec(['start', IDEA, '--stakes', 'customer', '--mode', 'human']);
    const answers = [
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
    expect(await spec(['answer', 'f-scope', 'B'])).toBe(0); // T-2080: the scope question
    for (const [id, text] of answers) expect(await spec(['answer', id, text])).toBe(0);
    expect(await spec(['next'])).toBe(0); // T-2070: answers only record; `next` runs the model work they owe
    // probes
    const dir = join(root, 'specs', readdirSync(join(root, 'specs'))[0]);
    let st = JSON.parse(readFileSync(join(dir, 'state.json'), 'utf8'));
    for (const q of probeQuestions(st)) expect(await spec(['answer', q.id, 'R'])).toBe(0);
    // 2. the expansion steps go through the same real-shaped provider.
    expect(await spec(['ambition', 'run'])).toBe(0);
    for (let n = 1; n <= 5; n++) await spec(['ambition', 'decide', String(n), n <= 3 ? 'accepted' : 'rejected', 'decided with the owner']);
    expect(await spec(['compare', 'run'])).toBe(0);
    for (let n = 1; n <= 3; n++) await spec(['compare', 'decide', String(n), 'rejected', 'covered by the audit report']);
    // 3. plan is refused before approval, allowed after.
    expect(await spec(['plan'])).toBe(1);
    expect(await spec(['approve', '--by', 'Eric'])).toBe(0);
    expect(await spec(['plan'])).toBe(0);
    expect(await spec(['status'])).toBe(0);

    const t = lines.join('\n');
    expect(t).toMatch(/plan refused: spec is not APPROVED/);
    expect(t).toMatch(/APPROVED by Eric/);
    expect(t).toMatch(/Plan written to .*plan\.md, plan\.json, stack\.json, diagram\.mmd \(total \$39\.00 per month\)/);
    expect(t).toMatch(/stack: quiescent after 2 rounds over 4 components; plan FINAL/);
    // the challenge log: round 1 over all four, round 2 over all four with the new tool.
    const ch = log.filter((l) => l.task === 'stack-challenge');
    expect(ch.map((c) => `${c.round}:${c.component}`)).toEqual(['1:admin-ui', '1:refund-api', '1:payments', '1:mailer', '2:admin-ui', '2:refund-api', '2:payments', '2:mailer']);
    const plan = JSON.parse(readFileSync(join(dir, 'plan.json'), 'utf8'));
    expect(plan.components.find((c) => c.id === 'mailer').tool).toBe('Amazon SES');
    expect(plan.status).toBe('final');
    expect(readFileSync(join(dir, 'diagram.mmd'), 'utf8')).toMatch(/Amazon SES/);
    // transcript is saved for the PR (kept in the test output, not the repo).
    expect(lines.filter((l) => l.startsWith('$ ')).length).toBeGreaterThan(30);
  });
});
