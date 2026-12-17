// Spec 007 B3: the stakes dial and the never-lock-out rule (FR-770..FR-773).
// The first question of every spec is "What is at stake?". The level sets what the security and outage
// review rounds may propose. The never-lock-out rule holds at every level and is enforced here in code,
// not only in a prompt: a proposal that could lock an operator out is refused unless the person asked for it.

import { assertOpen } from './lock.mjs';

export const STAKES = ['internal', 'customer', 'sensitive'];
export const STAKES_LABEL = { internal: 'internal', customer: 'customer-facing', sensitive: 'money, health or personal data' };

export const STAKES_QUESTION = {
  id: 'f-stakes', owner: 'human', group: 'forced', required: true,
  prompt: 'What is at stake if this goes wrong?',
  options: [
    { key: 'A', text: 'Internal: our own tool or team uses it' },
    { key: 'B', text: 'Customer-facing: outside users see it or rely on it' },
    { key: 'C', text: 'Money, health or personal data is involved' },
  ],
  recommended: 'A', reason: 'this sets how hard the security and outage reviews push, so a small internal tool is not buried in controls it does not need',
};

// What each level asks of the security and outage rounds. Handed to the model and shown to the person.
export const STAKES_RULES = {
  internal: 'Internal tool. Basic hygiene only: keys are referenced by vault name and never written into files; nothing unapproved is published; no private data in logs; nothing may make an operator unable to get back in. Do NOT propose mutual TLS, signed manifests, undeletable or immutable backups, or an audit trail. Outage questions stay small: only "what happens when it is down, and how do we get back in"; no RTO/RPO, SLA, high availability, multi-region or formal disaster-recovery questions.',
  customer: 'Customer-facing. Hygiene, plus: authentication, rate limits, backups with a restore test, and monitoring. Do NOT propose anything an operator could not undo.',
  sensitive: 'Money, health or personal data. Hygiene and customer-facing controls, plus: an audit trail, encryption at rest, least privilege, and data retention rules. Do NOT propose anything an operator could not undo.',
};
export const NEVER_LOCK_OUT = 'Never-lock-out rule, at every level: propose nothing that an operator with normal access cannot undo. That rules out undeletable data (Object Lock, WORM), irreversible key rotations, and deny-all firewalls on shared machines, unless the person asked for one.';

export const stakesOf = (state) => (STAKES.includes(state && state.stakes) ? state.stakes : null);
// A spec with no level set (older states) is treated as customer-facing: no internal-only dropping, never-lock-out still applies.
export const effectiveStakes = (state) => stakesOf(state) || 'customer';
export const stakesBrief = (state) => `${STAKES_RULES[effectiveStakes(state)]} ${NEVER_LOCK_OUT}`;

// Read a level out of an answer: the option keys first, then the words.
export function stakesFromAnswer(text, keys = []) {
  const k = (keys || [])[0];
  if (k === 'A') return 'internal';
  if (k === 'B') return 'customer';
  if (k === 'C') return 'sensitive';
  const t = String(text || '').toLowerCase();
  if (/\b(money|payment|pay|health|medical|personal|pii|card|bank|financ|private data|patient)\w*/.test(t)) return 'sensitive';
  if (/\b(customer|public|client|outside|user)s?\b/.test(t)) return 'customer';
  if (/\b(internal|our own|team|in-?house|just me)\b/.test(t)) return 'internal';
  return null;
}

const RULES = [
  { rule: 'undeletable', why: 'it makes data impossible to delete, so nobody could clean up or recover from a mistake',
    re: /\b(object[\s-]*lock|undeletable|non-?deletable|cannot be (deleted|removed|changed)|can(?:no|')t be (deleted|removed)|immutable[^.\n]{0,30}\b(backup|bucket|storage|snapshot|volume)s?\b|\b(backup|bucket|storage|snapshot|volume)s?\b[^.\n]{0,30}\bimmutable|(nobody|no one|no[- ]one) (can|could) (ever )?(delete|remove)|worm\b|write[\s-]once[\s-]read[\s-]many|compliance[\s-]mode retention)/i },
  { rule: 'irreversible-key-rotation', why: 'rotating a key with no way back could lock the operator out of their own systems',
    re: /(irreversible\w*[^.\n]{0,50}\b(key|rotation|credential)|\b(key|credential)s?\b[^.\n]{0,50}(rotat\w*|revok\w*)[^.\n]{0,60}(irreversib\w*|cannot be (undone|rolled back)|no (way|path) (back|to roll\s?back))|(destroy|delete|purge|revoke)\w*\s+(the\s+)?(old|previous|existing)\s+(keys?|credentials?)[^.\n]{0,30}(immediately|at once|right away))/i },
  { rule: 'deny-all-firewall', why: 'a deny-all firewall on a shared machine can cut the operator off from it',
    re: /((deny[\s-]all|default[\s-]deny(\s+all)?|block all (inbound|incoming)|drop all (inbound|incoming)|close all ports)[^.\n]{0,60}(firewall|iptables|ufw|nftables|security group|host|machine|server)|(firewall|iptables|ufw|nftables|security group)[^.\n]{0,60}(deny[\s-]all|default[\s-]deny(\s+all)?|block all (inbound|incoming)|drop all (inbound|incoming)|close all ports))/i },
];
// FR-771: an internal tool is not asked bank-grade outage questions. Dropped (not made optional) unless the person asked.
const INTERNAL_OUTAGE_OVERKILL = /\b(?:(rto|rpo|recovery (time|point) (objective|target)s?|slas?|service[\s-]level (agreement|objective)s?|slos?|high[\s-]availability|ha (cluster|setup|deployment)|multi[\s-]?(region|az|zone|site)|active[\s-](active|passive)|(formal |full )?disaster[\s-]recovery|failover (region|site|cluster)|\bdr (plan|site|drill|runbook)|degraded[\s-]mode (replay|operation)|five nines)\b|99\.9+\s*%)/i;
const INTERNAL_OVERKILL = /\b(mutual[\s-]tls|m-?tls|signed (release )?manifests?|manifests?[^.\n]{0,40}\b(signed|signing|signature)|(signed|signing)[^.\n]{0,20}manifests?|manifest[\s-]sign\w*|sign(?:ing)? (the )?(release )?manifests?)\b/i;

// The text the person actually wrote: the idea and their own answers, never the review or stack follow-ups
// (those quote proposals, and answering "no" to one must not read as asking for it).
function personText(state) {
  const out = [String((state && state.idea) || '')];
  for (const [id, t] of Object.entries((state && state.answers) || {})) {
    if (/^(rv-|stack-)/.test(id)) continue;
    const by = state.meta && state.meta[id] && state.meta[id].by;
    if (by === 'agent') continue;
    out.push(String(t));
  }
  return out.join('\n');
}

// -> { verdict: 'ok' | 'refuse' | 'optional', rule?, why? }
export function screenProposal(state, ...texts) {
  const text = texts.filter((x) => typeof x === 'string').join('\n');
  if (!text.trim()) return { verdict: 'ok' };
  const asked = personText(state);
  for (const r of RULES) {
    if (r.re.test(text) && !r.re.test(asked)) return { verdict: 'refuse', rule: r.rule, why: `Refused: ${r.why}. Nobody asked for it, and a review round may not add anything an operator cannot undo.` };
  }
  if (effectiveStakes(state) === 'internal' && INTERNAL_OUTAGE_OVERKILL.test(text) && !INTERNAL_OUTAGE_OVERKILL.test(asked)) {
    return { verdict: 'refuse', rule: 'internal-outage-overkill', why: 'Dropped: recovery targets, SLAs and multi-region setups are more than a tool only our own team uses needs. The question that stays is what happens when it is down and how we get back in.' };
  }
  if (effectiveStakes(state) === 'internal' && INTERNAL_OVERKILL.test(text) && !INTERNAL_OVERKILL.test(asked)) {
    return { verdict: 'optional', rule: 'internal-overkill', why: 'Optional only: mutual TLS and signed manifests are more than a tool only our own team uses needs.' };
  }
  return { verdict: 'ok' };
}

// Record something a review round proposed and the code kept out. These feed "What we cut and why".
export function recordCut(state, { source, what, why, kind = 'refused' }) {
  const cuts = [...(state.autoCuts || [])];
  const w = String(what || '').trim().replace(/\s+/g, ' ').slice(0, 240);
  if (!w || cuts.some((c) => c.what === w && c.source === source)) return state;
  cuts.push({ source, kind, what: w, why });
  return { ...state, autoCuts: cuts, log: [...(state.log || []), { ev: kind === 'optional' ? 'proposal-made-optional' : 'proposal-refused', source, what: w }] };
}

// Change the level. A change withdraws approval and re-runs the review rounds (the kinds run so far are queued).
export function setStakes(state, level, by = 'human') {
  assertOpen(state, 'change its stakes');
  if (!STAKES.includes(level)) throw new Error(`stakes must be one of ${STAKES.join(', ')} (got "${level}")`);
  const prev = stakesOf(state);
  if (prev === level) return state;
  const rv = state.reviews || { suggested: [], run: [], graphAt: null };
  const rerun = [...new Set([...(rv.rerun || []), ...rv.run.map((r) => r.kind)])];
  let next = { ...state, stakes: level, log: [...(state.log || []), { ev: 'stakes-changed', from: prev, to: level, by }] };
  if (prev) {
    next = { ...next, reviews: { ...rv, run: [], rerun, graphAt: null }, autoCuts: [], proportionality: null };
    if (next.stack && next.stack.rounds && next.stack.rounds.length) next = { ...next, stack: { ...next.stack, confirmNeeded: true } };
    if (next.approved) next = { ...next, approved: false, approvedBy: null, approvedOn: null, log: [...next.log, { ev: 'approval-withdrawn', why: `stakes changed to ${level}` }] };
  }
  return next;
}
