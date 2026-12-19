// T-2080 (FR-2040): a spec has a scope type. A ONE-OFF is a task done once (a launch, a migration, a cutover); an ONGOING
// spec is a system that keeps running. The checklist scales with it: a one-off is not asked how to operate the thing
// day to day (a schedule, who is on call, who runs it), and keeps rollback, cutover and verification.
// The type is asked once, early, as its own question with a recommended answer; the idea's words only pick the recommendation
// (a plain keyword rule, never a model call). Until it is answered the spec is ongoing, which is the full checklist.

export const SCOPES = ['one-off', 'ongoing'];
export const SCOPE_ID = 'f-scope';

// Words that say "done once". A guess for the recommended answer only; the person's answer decides.
const ONE_OFF_WORDS = /\b(go[\s-]?live|launch(?:es|ed|ing)?|cut[\s-]?over|migrat(?:e|es|ed|ing|ion)|one[\s-]?(?:time|off)|decommission|backfill|switch(?:ing)? over|roll[\s-]?out)\b/i;
export const guessScope = (idea) => (ONE_OFF_WORDS.test(String(idea || '')) ? 'one-off' : 'ongoing');

export function scopeQuestion(state) {
  const oneOff = guessScope(state && state.idea) === 'one-off';
  return {
    id: SCOPE_ID, owner: 'human', group: 'forced', required: true,
    prompt: 'Is this a one-off task done once (a launch, a migration, a cutover) or an ongoing system that keeps running?',
    options: [
      { key: 'A', text: 'One-off: it is done once and then it is finished, so nobody has to operate it day to day' },
      { key: 'B', text: 'Ongoing: it keeps running, so someone has to operate, watch and fix it day to day' },
    ],
    recommended: oneOff ? 'A' : 'B',
    reason: oneOff ? 'the idea reads like something done once, so the running-system questions (schedule, on-call, who runs it) would be noise' : 'the idea reads like a system that keeps running, so it needs the operate-it questions',
  };
}

/** 'one-off' only when the scope question was answered that way; every other state is 'ongoing' (the full checklist). */
export function scopeOf(state) {
  if (!state || !state.answers || !(SCOPE_ID in state.answers)) return 'ongoing';
  const keys = (state.meta && state.meta[SCOPE_ID] && state.meta[SCOPE_ID].keys) || [];
  if (keys.includes('A')) return 'one-off';
  if (keys.includes('B')) return 'ongoing';
  return /\bone[\s-]?(?:off|time)\b|\bdone once\b|\bonce only\b/i.test(String(state.answers[SCOPE_ID])) ? 'one-off' : 'ongoing';
}
export const isOneOff = (state) => scopeOf(state) === 'one-off';
