import { describe, it, expect } from 'vitest';
import { draftPlan } from '../src/discover/plan.mjs';
import { runStack } from '../src/discover/stack.mjs';
import { FakeModel } from '../src/discover/model.mjs';
import { startSpec, findQuestion, ensureOptions, validateOptionsReply } from '../src/discover/v2.mjs';
import { verbatimRun } from '../src/discover/plain.mjs';
import { planModel, approvedSpec } from './fixtures/v2-plan.mjs';

const QS = ['security', 'price', 'lockin', 'down', 'final-form'];
const RTO = 'What are the RTO/RPO targets for the review and approval path?';
const LOCK = 'Turn on S3 Object Lock in compliance mode for all backups.';
// The model asks the RTO/RPO question on "down" and proposes Object Lock as a growth on "final-form".
const proposer = () => planModel({ challenge: () => ({ answers: QS.map((q) => (q === 'down'
  ? { q, answer: 'unknown', decision: 'add-question', question: RTO, reason: 'outage' }
  : q === 'final-form' ? { q, answer: 'later', decision: 'grow-final-form', growth: LOCK, reason: 'safer' }
  : { q, answer: 'fine', decision: 'accept' })) }) });

const stackFor = async (stakes) => {
  const m = proposer();
  const { state } = await draftPlan({ ...(await approvedSpec()), stakes }, m);
  return (await runStack(state, m, { maxRounds: 1 })).state;
};

describe('the stack challenge reads the stakes level (FR-771, FR-772)', () => {
  // R: FR-771
  it('on an internal spec an RTO/RPO question and an Object Lock proposal are both dropped and recorded as cuts', async () => {
    const st = await stackFor('internal');
    const prompts = st.pendingFollowUps.filter((f) => /^stack-/.test(f.id)).map((f) => f.prompt).join('\n');
    expect(prompts).not.toMatch(/RTO|RPO/);
    expect(prompts).not.toMatch(/Object Lock/);
    expect(st.stack.questions).toEqual([]);
    expect(st.stack.growth).toEqual([]);
    const cuts = (st.autoCuts || []).map((c) => c.what).join('\n');
    expect(cuts).toMatch(/RTO/);
    expect(cuts).toMatch(/Object Lock/);
  });

  // R: FR-771
  it('on a customer-facing spec the outage question stays, but Object Lock is still refused', async () => {
    const st = await stackFor('customer');
    expect(st.pendingFollowUps.some((f) => /^stack-/.test(f.id) && /RTO\/RPO/.test(f.prompt))).toBe(true);
    expect(st.pendingFollowUps.some((f) => /^stack-/.test(f.id) && /Object Lock/.test(f.prompt))).toBe(false);
  });

  // R: FR-771
  it('an internal spec whose person asked for an SLA may keep the question', async () => {
    const m = proposer();
    const base = await approvedSpec();
    const { state } = await draftPlan({ ...base, stakes: 'internal', idea: `${base.idea} with an RTO/RPO target` }, m);
    const st = (await runStack(state, m, { maxRounds: 1 })).state;
    expect(st.pendingFollowUps.some((f) => /^stack-/.test(f.id) && /RTO\/RPO/.test(f.prompt))).toBe(true);
  });
});

describe('question options never paste the raw idea (FR-774)', () => {
  const idea = 'Build an internal tool where reviewers open a submitted demo, compare it against the approved brief, leave comments on each section, and approve or send it back with a reason';
  const pasted = { options: [`Do this: ${idea}`, 'Narrower', 'Broader'], recommended: 'A', reason: 'fits' };
  const good = { options: ['Open each demo in a review pane', 'Comment per section', 'Approve with a reason'], recommended: 'B', reason: 'reviewers think per section' };

  // R: FR-774
  it('a reply that quotes 12 words of the idea is not usable', () => {
    expect(validateOptionsReply(pasted, idea)).toBeNull();
    expect(validateOptionsReply(good, idea)).not.toBeNull();
  });

  // R: FR-774
  it('with no usable options the model is asked once more, the fallback quotes nothing, and both calls are counted', async () => {
    const model = new FakeModel({ options: () => ({}) }, { usage: { input_tokens: 10, output_tokens: 10 } });
    const { state } = await ensureOptions(startSpec({ idea }), model, {}, 'goal');
    expect(model.calls.filter((c) => c.task === 'options').length).toBe(2);
    expect(state.usage.calls).toBe(2);
    const q = findQuestion(state, 'goal');
    expect(q.generic).toBe(true);
    for (const o of q.options) expect(verbatimRun(o.text, idea), o.text).toBeNull();
    expect(q.options[0].text).toBe('Keep it as the idea describes');
  });

  // R: FR-774
  it('a good second reply is used after a bad first one', async () => {
    let n = 0;
    const model = new FakeModel({ options: () => (n++ === 0 ? pasted : good) });
    const { state } = await ensureOptions(startSpec({ idea }), model, {}, 'goal');
    expect(findQuestion(state, 'goal').options.map((o) => o.text)).toEqual(good.options);
  });

  // R: FR-774
  it('the retry stops at the call cap', async () => {
    const model = new FakeModel({ options: () => ({}) });
    await ensureOptions(startSpec({ idea }), model, { maxCalls: 1 }, 'goal');
    expect(model.calls.filter((c) => c.task === 'options').length).toBe(1);
  });
});
