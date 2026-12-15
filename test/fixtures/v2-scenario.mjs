// A fully specified v2 spec, built through the public engine API with the
// deterministic fake model. Used by the approval tests.
import { startSpec, applyAnswer, runAmbition, runCompare, decideItem, probeQuestions, v2Questions } from '../../src/discover/v2.mjs';
import { FakeModel } from '../../src/discover/model.mjs';

export const IDEA = 'Add a refund button to the shop admin so staff can refund an order';

export const SCRIPT = {
  ambition: { proposals: ['Partial refunds by line item', 'Automatic customer email with the refund receipt', 'A refund report for finance', 'Fraud flag on repeat refunds', 'Restock the item when it is refunded'] },
  compare: { products: [
    { name: 'Shopify admin', gaps: ['refund reason codes'] },
    { name: 'Stripe dashboard', gaps: ['partial refund by amount', 'dispute handling'] },
  ] },
  'evidence-answer': {
    'f-env': { answerable: true, choice: 'A', evidence: ['https://example.com/e/deploy deploys staging first'] },
    'f-exists': { answerable: true, choice: 'A', evidence: ['https://example.com/e/rg returned 0 hits', 'merged PR search "refund": none'] },
    'f-adopt': { answerable: true, choice: 'B', evidence: ['https://example.com/e/pkg stripe already a dependency'] },
    'f-deps': { answerable: true, choice: 'A', evidence: ['https://example.com/e/client returns a typed unavailable error'] },
  },
};

export const model = () => new FakeModel(SCRIPT);

export async function completeSpec({ mode = 'human' } = {}) {
  let s = startSpec({ idea: IDEA, answerMode: mode });
  const set = (id, text, opts) => { s = applyAnswer(s, id, text, opts); };
  set('fullScope', 'D: Staff refund whole or partial orders from the shop admin; the customer is emailed a receipt; finance gets a report; every refund is audited and can be reconciled against the payment provider, with reason codes and a fraud flag on repeat refunds.');
  set('v1slice', 'D: Whole-order refunds through the payment provider with an audit row, the receipt email and a manager approval step above the limit; partial refunds, reports and fraud flags are the rest of the final form.');
  set('goal', 'D: Stop staff leaving the admin to refund orders by hand in the payment dashboard, which loses the audit trail and takes minutes per order.');
  set('behavior', 'D: When a staff member presses Refund on a paid order, the system refunds the order through the payment provider, writes an audit row and emails the customer.');
  set('who', 'D: Support staff press the button; the shop manager approves refunds above two hundred dollars; finance reads the audit rows.');
  set('f-done', 'A');
  for (const [id, v] of [['f-env', 'A'], ['f-exists', 'A'], ['f-adopt', 'B'], ['f-deps', 'A']]) set(id, v, { by: 'agent', evidence: SCRIPT['evidence-answer'][id].evidence });
  set('f-money', 'C');
  set('money-detail', 'D: Refunds up to the original charge only, a manager approves anything above two hundred dollars, and a kill switch environment variable disables the endpoint.');
  set('f-eyes', 'C');
  set('f-failure', 'B');
  set('f-data', 'B');
  set('data-detail', 'D: The order id, the customer email and the refund amount; stored in the existing database for seven years; readable by finance and support only.');
  set('errors', 'D: When the payment provider rejects the refund, the system keeps the order paid, records the failure and shows the staff member the provider message.');
  for (const q of probeQuestions(s)) set(q.id, 'R');
  s = await runAmbition(s, model());
  for (let n = 1; n <= 5; n++) s = decideItem(s, 'ambition', n, n <= 3 ? 'accepted' : 'rejected', 'decided with the owner');
  s = await runCompare(s, model());
  for (let n = 1; n <= 3; n++) s = decideItem(s, 'compare', n, 'rejected', 'covered by the audit report in the final form');
  return s;
}
