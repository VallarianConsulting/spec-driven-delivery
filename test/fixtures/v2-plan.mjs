// A valid model plan for the refund-button scenario, and a challenge script
// factory. Used by the stage 2 tests (spec 006, FR-620..FR-633).
import { FakeModel } from '../../src/discover/model.mjs';
import { SCRIPT, completeSpec } from './v2-scenario.mjs';
import { approve } from '../../src/discover/v2.mjs';

export const PLAN = {
  components: [
    { id: 'admin-ui', name: 'Admin refund button', tool: 'React admin panel (existing)', reason: 'the shop admin is already React', alternatives: ['Server-rendered form', 'Retool'], monthlyCostUsd: 0, costBasis: 'existing hosting' },
    { id: 'refund-api', name: 'Refund service', tool: 'Node service on the existing app server', reason: 'keeps the audit write and the provider call in one transaction boundary', alternatives: ['AWS Lambda', 'A Stripe-hosted flow'], monthlyCostUsd: 12, costBasis: 'one small container' },
    { id: 'payments', name: 'Payment provider', tool: 'Stripe Refunds API', reason: 'stripe is already a dependency', alternatives: ['Adyen', 'PayPal'], monthlyCostUsd: 25, costBasis: 'per-refund fees at 500 refunds a month' },
    { id: 'mailer', name: 'Receipt email', tool: 'Postmark', reason: 'transactional email with delivery logs', alternatives: ['SES', 'SendGrid'], monthlyCostUsd: 15, costBasis: '10k emails plan' },
  ],
  connections: [
    { from: 'admin-ui', to: 'refund-api', label: 'POST /refund' },
    { from: 'refund-api', to: 'payments', label: 'refund' },
    { from: 'refund-api', to: 'mailer', label: 'receipt' },
  ],
  assumptions: ['500 refunds a month', 'prices as of 2026-12', 'existing hosting absorbs the UI'],
  buildOrder: ['payments', 'refund-api', 'mailer', 'admin-ui'],
  tasks: [
    { id: 'T-001', title: 'Refund endpoint with audit row', fr: ['FR-001'], component: 'refund-api', test: 'POST /refund on a paid order writes an audit row and calls the provider once' },
    { id: 'T-002', title: 'Provider rejection handling', fr: ['FR-002'], component: 'payments', test: 'a provider rejection keeps the order paid and records the failure' },
    { id: 'T-003', title: 'Receipt email', fr: ['FR-001'], component: 'mailer', test: 'a successful refund sends exactly one receipt' },
  ],
};
export const clone = (o) => JSON.parse(JSON.stringify(o));

export const ALL_ACCEPT = (comp) => ({ answers: ['security', 'price', 'lockin', 'down', 'final-form'].map((q) => ({ q, answer: `${comp} is acceptable on ${q}`, decision: 'accept' })) });

// challenge(input) -> {answers:[...]}. `rules` maps `${componentId}@${round}` to
// a function returning overrides for the answer list; default is all-accept.
export function challengeScript(overrides = {}) {
  return (input) => {
    const key = `${input.component.id}@${input.round}`;
    const base = ALL_ACCEPT(input.component.id);
    const ov = overrides[key];
    return ov ? ov(base, input) : base;
  };
}

export function planModel({ plan = PLAN, challenge = challengeScript(), usage = null } = {}) {
  return new FakeModel({ ...SCRIPT, plan, 'stack-challenge': challenge }, { usage });
}

export async function approvedSpec() {
  const s = await completeSpec();
  const r = approve(s, 'Eric');
  if (!r.approved) throw new Error(`fixture spec did not approve: ${r.blockers.join('; ')}`);
  return r.state;
}
