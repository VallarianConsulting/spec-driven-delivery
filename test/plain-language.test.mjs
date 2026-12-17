import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { mkdtempSync, rmSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { main } from '../src/discover/spec-cli.mjs';
import { FakeModel, SYSTEM_PROMPTS } from '../src/discover/model.mjs';
import { startSpec, applyAnswer, renderV2, approvalBlockers } from '../src/discover/v2.mjs';
import { deriveRequirements } from '../src/discover/engine.mjs';
import { buildTickets } from '../src/discover/tickets.mjs';
import { runReview } from '../src/discover/reviews.mjs';
import { verbatimRun, plainProblems, isSentence, squash, decideCut, cutBlockers, garbleOf } from '../src/discover/plain.mjs';
import { writeRequirementSentences, runProportionality } from '../src/discover/plain-model.mjs';

// Spec 007 B4: plain language. The idea is the demo-builder idea from vallaryn-products demo-builder/spec/spec.md.
const IDEA = readFileSync(new URL('./fixtures/demo-builder-idea.txt', import.meta.url), 'utf8').trim();
const words = (s) => s.split(/\s+/).length;

// Answers that paste the idea, the way the old tool did.
function pasted() {
  let s = startSpec({ idea: IDEA, askStakes: true });
  s = applyAnswer(s, 'f-stakes', 'A', { by: 'human' });
  s = applyAnswer(s, 'goal', `D: ${IDEA}`, { by: 'human' });
  s = applyAnswer(s, 'behavior', `D: When a product ships, ${IDEA}`, { by: 'human' });
  s = applyAnswer(s, 'errors', `D: ${IDEA.split(', ').slice(0, 4).join(', ')} and then ${IDEA.split(', ').slice(1, 5).join(', ')}`, { by: 'human' });
  return s;
}
const runOf = (text) => verbatimRun(text, IDEA);

describe('one plain sentence per requirement (FR-773)', () => {
  // R: FR-773
  it('every requirement is "When X, the system does Y, so that Z", rewritten from the answers', () => {
    const frs = deriveRequirements(pasted());
    expect(frs.length).toBeGreaterThan(0);
    // VAL-1463: a requirement that CANNOT be composed into the shape is a question,
    // and that is a legitimate outcome — deriveRequirements has always provided for
    // it ("_(needs one plain sentence: answer the follow-up question for FR-x)_").
    // This test asserted the SHAPE for every requirement and was passing on a
    // garbled line: "the system an automated demo builder for content..." satisfies
    // the regex because the regex only checks that "the system" appears. Shape is
    // necessary, not sufficient.
    for (const f of frs) {
      expect(isSentence(f.ears) || /needs one plain sentence/.test(f.ears), f.ears).toBe(true);
    }
  });

  // R: FR-773
  it('a model-written sentence is used when it is plain and in form; one that is not falls back', async () => {
    const good = 'When a product ships a visible change, the system records a new demo, so that the video matches what customers see.';
    const m = new FakeModel({ 'requirement-sentence': () => ({ requirements: [{ id: 'FR-001', sentence: good }, { id: 'FR-002', sentence: 'The system should be robust.' }] }) });
    const r = await writeRequirementSentences(pasted(), m);
    const frs = deriveRequirements(r.state);
    expect(frs.find((f) => f.id === 'FR-001').ears).toBe(good);
    // VAL-1463: same correction. The fallback may legitimately be a question;
    // what it must NOT be is the model's word "robust", which is the actual point
    // of this assertion.
    const fr2 = frs.find((f) => f.id === 'FR-002').ears;
    expect(isSentence(fr2) || /needs one plain sentence/.test(fr2)).toBe(true);
    expect(fr2).not.toMatch(/robust/);
    expect(SYSTEM_PROMPTS['requirement-sentence']).toMatch(/When X, the system does Y, so that Z/);
  });
});

describe('no 12-word run from the raw idea (FR-774)', () => {
  // R: FR-774
  it('the guard finds a run of 12 or more words and ignores shorter overlap', () => {
    expect(IDEA.split(' ').length).toBeGreaterThan(40);
    expect(verbatimRun(`so, ${IDEA.split(' ').slice(3, 15).join(' ')}!`, IDEA)).toBeTruthy();
    expect(verbatimRun(IDEA.split(' ').slice(3, 14).join(' '), IDEA)).toBeNull(); // 11 words
    expect(plainProblems(IDEA, IDEA)[0]).toMatch(/words in a row/);
  });

  // R: FR-774
  it('on the demo-builder idea replayed as a fixture, no generated requirement has a verbatim run of 12 words', async () => {
    const s = pasted();
    expect(runOf(s.answers.behavior)).toBeTruthy(); // the raw answer does copy the idea
    for (const f of deriveRequirements(s)) expect(runOf(f.ears), f.ears).toBeNull();
    // and a model that pastes the idea into its sentence is refused
    const m = new FakeModel({ 'requirement-sentence': () => ({ requirements: [{ id: 'FR-001', sentence: `When asked, the system ${IDEA.split(' ').slice(0, 20).join(' ')}, so that it is done.` }] }) });
    const r = await writeRequirementSentences(s, m);
    for (const f of deriveRequirements(r.state)) expect(runOf(f.ears), f.ears).toBeNull();
    expect(renderV2(r.state)).toBeTruthy();
    const spec = renderV2(r.state).split('## Requirements')[1].split('\n## ')[0];
    expect(runOf(spec)).toBeNull();
  });

  // R: FR-774
  it('no ticket or epic text has a verbatim run of 12 words, even when the plan and cards copy the idea', () => {
    const root = mkdtempSync(join(tmpdir(), 'pl-'));
    try {
      const s = { ...pasted(), cards: { byId: { web: { does: IDEA, inputs: [IDEA.split(', ')[1]], outputs: [] } } } };
      const plan = { components: [{ id: 'web', name: IDEA.split(', ').slice(0, 3).join(', '), tool: 'node' }], connections: [], buildOrder: ['web'],
        tasks: [{ id: 'T-001', title: IDEA, fr: ['FR-001'], component: 'web', test: IDEA }] };
      writeFileSync(join(root, 'plan.json'), JSON.stringify(plan));
      const set = buildTickets(s, root);
      for (const t of [set.epic, ...set.tickets]) expect(runOf(`${t.title}\n${t.body}`), t.id).toBeNull();
    } finally { rmSync(root, { recursive: true, force: true }); }
  });

  // R: FR-774
  it('squash cuts a long copied run down and leaves short text alone', () => {
    const copied = `Note: ${IDEA} Done.`;
    expect(runOf(squash(copied, IDEA))).toBeNull();
    expect(words(squash(copied, IDEA))).toBeLessThan(words(copied));
    expect(squash('A short note about the video.', IDEA)).toBe('A short note about the video.');
  });
});

describe('tickets and review changes read plainly (FR-775)', () => {
  // R: FR-775
  it('every ticket opens with one plain what-and-why sentence before the box and the done-when line', () => {
    const root = mkdtempSync(join(tmpdir(), 'pl-'));
    try {
      const s = pasted();
      writeFileSync(join(root, 'plan.json'), JSON.stringify({ components: [{ id: 'api', name: 'jobs api', tool: 'node' }], connections: [], buildOrder: ['api'],
        tasks: [{ id: 'T-001', title: 'Build the jobs api', fr: ['FR-001'], component: 'api', test: 'POST a bad job -> 422' },
          { id: 'T-002', title: 'Add the review page', fr: ['FR-001'], component: 'api', test: 'GET -> 401', summary: 'When a person opens the page, the system shows the video, so that they can approve it.' }] }));
      const { tickets } = buildTickets(s, root);
      for (const t of tickets) {
        const first = t.body.split('\n')[0];
        expect(first, t.id).toMatch(/\bso that\b/);
        // VAL-1464 follow-up: "so that" appearing is a SHAPE check. A ticket
        // opening of "so that make the daily report actionable" satisfies it and
        // reads as an imperative where a clause belongs.
        expect(garbleOf(first), `${t.id}: ${first}`).toBeNull();
        expect(t.body.indexOf(first)).toBeLessThan(t.body.indexOf('Box:'));
        expect(t.body.indexOf('Box:')).toBeLessThan(t.body.indexOf('Done when'));
      }
      expect(tickets[1].body.split('\n')[0]).toBe('When a person opens the page, the system shows the video, so that they can approve it.');
      expect(SYSTEM_PROMPTS.plan).toMatch(/summary/);
    } finally { rmSync(root, { recursive: true, force: true }); }
  });

  // R: FR-775
  it('every question a review round opens carries a one-line reason', async () => {
    let s = applyAnswer(startSpec({ idea: 'a booking site', askStakes: true }), 'f-stakes', 'B', { by: 'human' });
    const m = new FakeModel({ review: () => ({ findings: [
      { piece: 'web', decision: 'add-question', answer: 'x', question: 'Who may cancel a booking?', reason: 'Anyone could cancel someone else\'s booking.' },
      { piece: 'web', decision: 'add-question', answer: 'Two people could book the same slot.', question: 'What happens on a double booking?' },
    ] }) });
    s = (await runReview(s, 'outage', { model: m })).state;
    const qs = s.pendingFollowUps.filter((f) => f.id.startsWith('rv-q'));
    expect(qs[0].prompt).toMatch(/Why we ask: Anyone could cancel/);
    expect(qs[1].why).toBe('Two people could book the same slot.');
    expect(qs.every((q) => !/\n/.test(q.why) && q.why.length <= 200)).toBe(true);
    expect(s.reviews.run[0].reasons['rv-q1']).toMatch(/Anyone could cancel/);
  });
});

describe('what we cut and why, and the proportionality pass (FR-776)', () => {
  const CUTS = { cuts: [{ what: 'Drop the second database; a file is enough.', why: 'One person uses this.' }, { what: 'Skip the tunnel lockdown.', why: 'It is a lab tool.' }] };

  // R: FR-776
  it('the spec ends with "What we cut and why", listing accepted cuts, kept-out proposals and rejected offers', async () => {
    let s = applyAnswer(startSpec({ idea: 'a lab tool', askStakes: true }), 'f-stakes', 'A', { by: 'human' });
    expect(renderV2(s).trimEnd().split('\n').slice(-2).join('\n')).toMatch(/What we cut and why\n- Nothing cut\./);
    s = (await runProportionality(s, new FakeModel({ proportionality: () => CUTS }), undefined, { stakes: 'internal' })).state;
    s = decideCut(decideCut(s, 'cut-1', 'accept'), 'cut-2', 'reject');
    s = (await runReview(s, 'security', { model: new FakeModel({ review: () => ({ findings: [{ piece: 'a', decision: 'add-question', answer: 'x', question: 'Turn on Object Lock for backups?' }] }) }) })).state;
    const md = renderV2(s);
    const tail = md.slice(md.lastIndexOf('## What we cut and why'));
    expect(md.trimEnd().endsWith(tail.trimEnd())).toBe(true);
    expect(tail).toMatch(/Cut: Drop the second database.*Why: One person uses this/);
    expect(tail).toMatch(/Kept out: Turn on Object Lock/);
    expect(tail).toMatch(/Kept on purpose.*Skip the tunnel lockdown/);
  });

  // R: FR-776
  it('an undecided cut blocks approval until the person accepts or rejects it', async () => {
    let s = applyAnswer(startSpec({ idea: 'a lab tool', askStakes: true }), 'f-stakes', 'A', { by: 'human' });
    s = (await runProportionality(s, new FakeModel({ proportionality: () => CUTS }), undefined, { stakes: 'internal' })).state;
    expect(cutBlockers(s)).toHaveLength(2);
    expect(approvalBlockers(s).filter((b) => /cut cut-/.test(b))).toHaveLength(2);
    s = decideCut(decideCut(s, 'cut-1', 'reject'), 'cut-2', 'reject');
    expect(approvalBlockers(s).filter((b) => /cut cut-/.test(b))).toHaveLength(0);
    expect(() => decideCut(s, 'cut-9', 'accept')).toThrow(/no cut/);
    expect(SYSTEM_PROMPTS.proportionality).toMatch(/out of proportion/);
  });

  let root;
  beforeEach(() => { root = mkdtempSync(join(tmpdir(), 'cut-')); });
  afterEach(() => { rmSync(root, { recursive: true, force: true }); });

  // R: FR-776
  it('spec cuts lists the offers and records accept or reject', async () => {
    const out = [];
    const run = async (args) => { out.length = 0; const code = await main(['--root', root, ...args], { cwd: root, env: {}, model: new FakeModel({ proportionality: () => CUTS, 'requirement-sentence': () => ({ requirements: [] }) }), out: (x) => out.push(x), err: (x) => out.push(x) }); return { code, text: out.join('\n') }; };
    await run(['start', 'a lab tool', '--stakes', 'internal']);
    const r = await run(['cuts', 'run']);
    expect(r.text).toMatch(/cut-1 \[open\] Drop the second database/);
    expect(r.text).toMatch(/spec cuts <id> accept\|reject/);
    expect((await run(['cuts', 'cut-1', 'accept'])).text).toMatch(/cut-1 \[accept\]/);
    const d = join(root, 'specs', readdirSync(join(root, 'specs'))[0]);
    expect(JSON.parse(readFileSync(join(d, 'state.json'), 'utf8')).proportionality.cuts[0].decision).toBe('accept');
  });
});
