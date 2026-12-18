// Spec 015 FR-1401: the level a new screen is suggested to have. The spec model reads what the screen is for and
// names one of the three levels with a one-line reason; a plain rule gives the same answer when it cannot, so the
// recommended option never depends on the model being up. A suggestion answers nothing: the person's answer wins.
import { metered, BudgetError } from './v2.mjs';
import { LEVELS, boxKind } from './shapes.mjs';

const IMMERSIVE = /\b(3d|three[- ]?d|three\.js|scene|game|physics|particles?|immersive|webgl|virtual|simulation|configurator)\b/i;
const CLEAN = /\b(admin|staff|back[- ]?office|internal|table|spreadsheet|settings|console|backend)\b/i;
const CUSTOMER = /\b(customers?|shoppers?|visitors?|buyers?|public|landing|home ?page|storefront|portal|clients?)\b/i;

const REASONS = {
  immersive: 'the idea calls for 3D, a scene, a game or a physics feel, which is what Immersive is for',
  clean: 'a staff table is read, not shown off, so a tidy app is enough',
  graphical: 'a screen people outside the team see should feel alive',
};

// The rule: { level, reason, by: 'rule' } for the screen's name and what the idea says it is for.
export function suggestLevel({ idea = '', label = '', why = '' } = {}) {
  const here = `${label} ${why}`;
  let level = 'graphical';
  if (IMMERSIVE.test(here)) level = 'immersive';
  else if (CLEAN.test(here)) level = 'clean';
  else if (IMMERSIVE.test(idea)) level = 'immersive';
  else if (CLEAN.test(idea) && !CUSTOMER.test(here)) level = 'clean';
  return { level, reason: REASONS[level], by: 'rule' };
}

const oneLine = (t) => String(t).replace(/[\u0000-\u001f\u007f-\u009f​-‏‪-‮⁦-⁩<>]+/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 300);

// A model reply is good only when it names one of the three levels and gives a reason.
export function validateLevelReply(r) {
  if (!r || typeof r !== 'object' || typeof r.level !== 'string' || typeof r.reason !== 'string') return null;
  const want = r.level.trim().toLowerCase();
  const level = LEVELS.find((l) => l.id === want || l.label.toLowerCase() === want);
  const reason = oneLine(r.reason);
  return level && reason ? { level: level.id, reason } : null;
}

// The suggestion shown for one box: the model's when it gave one, else the rule's when the rule has a view.
export function suggestionFor(state, id) {
  const s = state.levelSuggest?.[id];
  if (s && LEVELS.some((l) => l.id === s.level)) return s.by === 'rule' && s.level === 'graphical' ? null : s;
  const b = state.shapes?.boxes?.[id];
  const r = suggestLevel({ idea: state.idea, label: b?.label, why: b?.why });
  return r.level === 'graphical' ? null : r;
}

// Asks the spec model once for every new screen that has no suggestion yet. A reply that is not good is replaced by
// the rule's, recorded as such, so the model is not asked again and again. Never throws for a model problem.
export async function ensureLevelSuggestions(state, model, budget) {
  if (!model) return { state };
  let cur = state;
  for (const [id, b] of Object.entries(state.shapes?.boxes || {})) {
    if (boxKind(cur, id) !== 'screen' || !b.new || cur.levelSuggest?.[id]) continue;
    const input = { idea: cur.idea, screen: { id, label: b.label, why: b.why || null }, levels: LEVELS.map(({ id: lid, label, stack }) => ({ id: lid, label, stack })) };
    let m;
    try { m = await metered(cur, model, 'level-suggest', input, budget); } catch (e) {
      if (e instanceof BudgetError) return { state: cur };
      throw e;
    }
    const v = m.err ? null : validateLevelReply(m.result);
    const pick = v ? { ...v, by: 'model' } : suggestLevel({ idea: cur.idea, label: b.label, why: b.why });
    cur = { ...m.state, levelSuggest: { ...(m.state.levelSuggest || {}), [id]: pick } };
  }
  return { state: cur };
}
