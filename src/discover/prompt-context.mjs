// Interview prompts stay a bounded size however long the interview runs (T-1901).
//
// Every interview turn makes 3 model calls (arch-draft, next-question, review-suggest) and each used to send
// ALL answers and ALL asked questions so far, so the prompt grew a little on every turn. The written spec
// (spec.md, which already holds every answer) is the long memory; the prompt only needs the recent turns in
// full and a one-line gist of the older ones. The engine itself never sees the gist: repeat detection, coverage
// and the state keep the full text. Short interviews (at most RECENT_ANSWERS answers) are sent exactly as before.
export const RECENT_ANSWERS = 10; // newest answers sent whole
export const GIST_ANSWERS = 20;   // the answers before those: sent as a gist
export const GIST_CHARS = 140;    // a gist is the first this many characters
export const RECENT_ASKED = 6;    // newest asked-questions sent with their question text and answer gist
export const GIST_ASKED = 14;     // the questions before those: a short question and answer
export const ASKED_GIST_CHARS = 80;
export const EARLIER_KEY = "earlier_answers_see_written_spec"; // how many older answers the prompt leaves to the spec
export const CHAT_CHARS = 600;    // one chat message in a prompt (a message may be 4000 characters in the state)

const cut = (s, n) => { const t = String(s ?? ''); return t.length > n ? `${t.slice(0, n - 1).trimEnd()}…` : t; };

/** state.answers for a prompt: the newest RECENT_ANSWERS whole, the GIST_ANSWERS before them as a gist, and for
 *  anything older only a count (the written spec holds those). Same object when nothing is old. */
export function answersForPrompt(answers = {}, { recent = RECENT_ANSWERS, gists = GIST_ANSWERS, gist = GIST_CHARS } = {}) {
  const keys = Object.keys(answers);
  if (keys.length <= recent) return answers;
  const out = {};
  const dropped = Math.max(0, keys.length - recent - gists);
  if (dropped) out[EARLIER_KEY] = dropped;
  keys.slice(dropped).forEach((k, i, rest) => { out[k] = i >= rest.length - recent ? answers[k] : cut(answers[k], gist); });
  return out;
}

/** askedSoFar() for a prompt: the newest RECENT_ASKED whole, the GIST_ASKED before them short, older ones left out
 *  (the engine's own repeat check still reads every one). */
export function askedForPrompt(asked = [], { recent = RECENT_ASKED, gists = GIST_ASKED, gist = ASKED_GIST_CHARS } = {}) {
  if (asked.length <= recent) return asked;
  return asked.slice(-(recent + gists)).map((a, i) => (i >= Math.min(asked.length, recent + gists) - recent ? a : { id: a.id, question: cut(a.question, gist), answer: a.answer === null ? null : cut(a.answer, gist) }));
}

/** The recent chat for a prompt, each message cut to CHAT_CHARS. */
export function chatForPrompt(chat = []) {
  return chat.map((c) => ({ ...c, text: cut(c.text, CHAT_CHARS) }));
}
