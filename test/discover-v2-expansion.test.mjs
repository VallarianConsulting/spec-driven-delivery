import { describe, it, expect } from 'vitest';
import {
  startSpec, applyAnswer, approvalBlockers, renderV2, runAmbition, addAmbition, runCompare, decideItem,
  thinFindings, allowThin, bodyWords, MIN_WORDS, setTier,
} from '../src/discover/v2.mjs';
import { FakeModel } from '../src/discover/model.mjs';

const idea = 'Tidy the notes for the build script in our small repo please';
const blockers = (s) => approvalBlockers(s).join('\n');

describe('final form first (FR-608)', () => {
  // R: FR-608
  it('approval needs the final form and an explicitly named v1 slice', () => {
    let s = startSpec({ idea });
    expect(blockers(s)).toMatch(/unanswered: fullScope/);
    expect(blockers(s)).toMatch(/unanswered: v1slice/);
    s = applyAnswer(s, 'fullScope', 'D: a notes system that every script in the org reads from, searchable, with ownership');
    s = applyAnswer(s, 'v1slice', 'D: the build script notes only, the org-wide search and ownership are the rest of the final form');
    expect(blockers(s)).not.toMatch(/fullScope|v1slice/);
  });

  // R: FR-608
  it('the live spec states the final form before the v1 slice and before everything else', () => {
    let s = startSpec({ idea });
    s = applyAnswer(s, 'goal', 'D: keep the notes honest');
    s = applyAnswer(s, 'fullScope', 'D: an org-wide notes system with search');
    s = applyAnswer(s, 'v1slice', 'D: just the build script notes');
    const md = renderV2(s);
    const at = (h) => md.indexOf(h);
    expect(at('## Final form')).toBeGreaterThan(-1);
    expect(at('## Final form')).toBeLessThan(at('## v1 slice'));
    expect(at('## v1 slice')).toBeLessThan(at('## Goal'));
    expect(md).not.toMatch(/## Full scope/);
  });
});

const five = ['Org-wide search', 'Ownership tags', 'Staleness alerts', 'Edit history', 'Slack digest'];
const ambScript = { ambition: { proposals: five } };

describe('ambition pass (FR-609)', () => {
  // R: FR-609
  it('records five proposals and refuses approval until each is accepted or rejected with a reason', async () => {
    let s = await runAmbition(startSpec({ idea }), new FakeModel(ambScript));
    expect(s.ambition.status).toBe('recorded');
    expect(s.ambition.items).toHaveLength(5);
    expect(blockers(s)).toMatch(/ambition proposal #1 undecided/);
    for (let n = 1; n <= 4; n++) s = decideItem(s, 'ambition', n, 'accepted', 'worth the extra week');
    expect(blockers(s)).toMatch(/ambition proposal #5 undecided/);
    expect(blockers(s)).not.toMatch(/ambition proposal #4/);
    s = decideItem(s, 'ambition', 5, 'rejected', 'we have no Slack in this team');
    expect(blockers(s)).not.toMatch(/ambition/);
    expect(renderV2(s)).toMatch(/Slack digest[^\n]*rejected[^\n]*no Slack/);
  });

  // R: FR-609
  it('a decision without a reason, or an unknown decision, is refused', async () => {
    const s = await runAmbition(startSpec({ idea }), new FakeModel(ambScript));
    expect(() => decideItem(s, 'ambition', 1, 'accepted', '')).toThrow(/reason/);
    expect(() => decideItem(s, 'ambition', 1, 'maybe', 'x')).toThrow(/accepted or rejected/);
    expect(() => decideItem(s, 'ambition', 9, 'accepted', 'x')).toThrow(/no such/i);
  });

  // R: FR-609
  it('with no model it records "skipped: no model configured" loudly and does NOT pass the gate', async () => {
    const s = await runAmbition(startSpec({ idea }), null);
    expect(s.ambition.status).toBe('skipped');
    expect(s.ambition.note).toBe('skipped: no model configured');
    expect(blockers(s)).toMatch(/ambition pass skipped: no model configured/);
    expect(s.log.some((l) => l.ev === 'ambition-skipped')).toBe(true);
  });

  // R: FR-609
  it('a model that returns fewer than five is refused as incomplete; a human can supply proposals instead', async () => {
    let s = await runAmbition(startSpec({ idea }), new FakeModel({ ambition: { proposals: ['only one'] } }));
    expect(blockers(s)).toMatch(/ambition pass needs 5 proposals, has 1/);
    s = startSpec({ idea });
    for (const t of five) s = addAmbition(s, t);
    expect(s.ambition.items).toHaveLength(5);
    expect(s.ambition.source).toBe('human');
  });

  // R: FR-609
  it('never run is a blocker', () => {
    expect(blockers(startSpec({ idea }))).toMatch(/ambition pass not run/);
  });
});

describe('what-about probes (FR-610)', () => {
  const withBehavior = () => applyAnswer(startSpec({ idea }), 'behavior', 'D: When the build script changes, the system updates its notes and tells the owner.');

  // R: FR-610
  it('generates the ten probes for each requirement and blocks approval until answered', () => {
    let s = withBehavior();
    const dims = ['failure', 'undo', 'scale', 'many-users', 'phone', 'cost', 'security', 'observability', 'onboarding', 'demo'];
    for (const d of dims) expect(blockers(s), d).toContain(`unanswered: probe:FR-001:${d}`);
    s = applyAnswer(s, 'probe:FR-001:failure', 'B');
    expect(blockers(s)).not.toContain('probe:FR-001:failure');
    expect(blockers(s)).toContain('probe:FR-001:undo');
  });

  // R: FR-610
  it('a new requirement brings its own probes', () => {
    let s = withBehavior();
    s = applyAnswer(s, 'errors', 'D: When the update fails, the system emails the owner and keeps the old notes.');
    expect(blockers(s)).toContain('probe:FR-002:failure');
  });

  // R: FR-610
  it('a probe answer must be substantive: "n/a" alone is refused', () => {
    const s = withBehavior();
    expect(() => applyAnswer(s, 'probe:FR-001:phone', 'D: n/a')).toThrow(/substantive/i);
    expect(() => applyAnswer(s, 'probe:FR-001:phone', 'D: not applicable because the script runs only in CI, never on a phone')).not.toThrow();
  });
});

const cmpScript = { compare: { products: [
  { name: 'Backstage', gaps: ['ownership catalog'] },
  { name: 'Notion', gaps: ['page history', 'full-text search'] },
] } };

describe('compare to the best (FR-611)', () => {
  // R: FR-611
  it('records 2-3 products and their gaps; every gap needs a decision with a reason', async () => {
    let s = await runCompare(startSpec({ idea }), new FakeModel(cmpScript));
    expect(s.compare.status).toBe('recorded');
    expect(s.compare.items).toHaveLength(3);
    expect(blockers(s)).toMatch(/compare gap #1 undecided/);
    s = decideItem(s, 'compare', 1, 'accepted', 'ownership is the real need');
    s = decideItem(s, 'compare', 2, 'rejected', 'git log is our history');
    s = decideItem(s, 'compare', 3, 'rejected', 'repo grep is search enough');
    expect(blockers(s)).not.toMatch(/compare/);
    expect(renderV2(s)).toMatch(/Backstage[^\n]*ownership catalog[^\n]*accepted/);
  });

  // R: FR-611
  it('refuses one product, or four, as not naming "the best 2-3"', async () => {
    const one = await runCompare(startSpec({ idea }), new FakeModel({ compare: { products: [{ name: 'A', gaps: ['x'] }] } }));
    expect(blockers(one)).toMatch(/compare needs 2 or 3 products, has 1/);
    const four = await runCompare(startSpec({ idea }), new FakeModel({ compare: { products: ['A', 'B', 'C', 'D'].map((n) => ({ name: n, gaps: ['x'] })) } }));
    expect(blockers(four)).toMatch(/compare needs 2 or 3 products, has 4/);
  });

  // R: FR-611
  it('with no model it records the skip loudly and does NOT pass', async () => {
    const s = await runCompare(startSpec({ idea }), null);
    expect(s.compare.status).toBe('skipped');
    expect(blockers(s)).toMatch(/compare-to-best skipped: no model configured/);
  });

  // R: FR-611
  it('never run is a blocker', () => {
    expect(blockers(startSpec({ idea }))).toMatch(/compare-to-best not run/);
  });
});

describe('thin-spec gate (FR-612)', () => {
  // R: FR-612
  it('finds basic / v1 / later / MVP / TODO in the answers, outside the named v1 slice', () => {
    let s = startSpec({ idea });
    s = applyAnswer(s, 'goal', 'D: a basic notes page, MVP first, handle search later, TODO the owner field');
    s = applyAnswer(s, 'v1slice', 'D: the v1 slice is the build script notes only');
    const terms = thinFindings(s).map((f) => f.term).sort();
    expect(terms).toEqual(['basic', 'later', 'mvp', 'todo']);
    expect(thinFindings(s).find((f) => f.term === 'later').where).toContain('goal');
  });

  // R: FR-612
  it('"v1" in another answer needs a reason and a follow-up ticket; the v1 slice itself is exempt', () => {
    let s = startSpec({ idea });
    s = applyAnswer(s, 'v1slice', 'D: the v1 slice is the build script notes only');
    expect(thinFindings(s)).toEqual([]);
    s = applyAnswer(s, 'goal', 'D: ship v1 of the notes');
    expect(blockers(s)).toMatch(/thin word "v1" in goal needs a written reason and a follow-up ticket/);
    expect(() => allowThin(s, 'v1', 'because the owner asked', '')).toThrow(/ticket/);
    expect(() => allowThin(s, 'v1', '', 'T-9')).toThrow(/reason/);
    s = allowThin(s, 'v1', 'the org-wide rollout is staged by the owner', 'T-910', 'goal');
    expect(blockers(s)).not.toMatch(/thin word/);
  });

  // R: FR-612
  it('does not flag words that merely contain a thin word ("laterally", "basically" is not "basic")', () => {
    let s = startSpec({ idea });
    s = applyAnswer(s, 'goal', 'D: laterally move the notes beside the code');
    expect(thinFindings(s)).toEqual([]);
  });

  // R: FR-612
  it('refuses a spec below the minimum depth of its tier', () => {
    expect(MIN_WORDS).toMatchObject({ none: 5, paragraph: 40, full: 250 });
    let s = startSpec({ idea: 'Add a refund button to the shop admin so staff can refund an order' });
    s = applyAnswer(s, 'goal', 'D: staff can refund orders');
    expect(bodyWords(s)).toBeLessThan(MIN_WORDS.full);
    expect(blockers(s)).toMatch(/spec body is \d+ words; tier full needs at least 250/);
    s = setTier(s, 'paragraph', 'owner says the refund API exists already');
    expect(blockers(s)).toMatch(/tier paragraph needs at least 40/);
  });

  // R: FR-612
  it('the question options themselves never contain a thin word', async () => {
    const { v2Questions } = await import('../src/discover/v2.mjs');
    const re = /\b(basic|v1|later|mvp|todo)\b/i;
    for (const q of v2Questions(applyAnswer(startSpec({ idea: 'Add a notes page' }), 'behavior', 'D: When x happens, the system does y.'))) {
      for (const o of q.options) expect(o.text, `${q.id}/${o.key}`).not.toMatch(re);
    }
  });
});
