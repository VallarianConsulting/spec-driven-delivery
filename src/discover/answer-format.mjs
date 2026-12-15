// Discovery v2, B1 — the question format: exactly three concrete options, one
// marked Recommended with a one-line reason, plus a Custom (D) answer that takes
// free text and combinations. A custom answer parses into the same structure as
// an option: { kind, keys, text, raw }.

const KEYS = ['A', 'B', 'C'];

// Returns a list of problems; empty means the question is well formed.
export function validateQuestionShape(q) {
  const problems = [];
  const opts = q.options || [];
  if (opts.length !== 3) problems.push(`${q.id}: needs exactly 3 options, has ${opts.length}`);
  KEYS.forEach((k, i) => {
    if (!opts[i] || opts[i].key !== k || !String(opts[i].text || '').trim()) problems.push(`${q.id}: option ${k} missing or empty`);
  });
  if (!KEYS.includes(q.recommended)) problems.push(`${q.id}: exactly one option must be Recommended`);
  if (!String(q.reason || '').trim()) problems.push(`${q.id}: Recommended needs a one-line reason`);
  return problems;
}

// `noModel` (true or false) says whether a model is configured; a question that fell back to the
// generic options is labelled so the person knows the choices are not tailored to the idea (FR-684).
export function renderQuestion(q, { noModel } = {}) {
  const L = [`[${q.id}] ${q.prompt}`];
  if (q.generic && noModel === true) L.push('  (generic options: no model configured)');
  else if (q.generic && noModel === false) L.push('  (generic options: the model gave no usable options)');
  for (const o of q.options) {
    const rec = o.key === q.recommended
      ? `\n     Recommended because ${String(q.reason).replace(/^because\s+/i, '').replace(/\.$/, '')}.`
      : '';
    L.push(`  ${o.key}) ${o.text}${rec}`);
  }
  L.push('  D) Custom: free text, or a combination such as "A+C" or "D: all of the above"');
  return L.join('\n');
}

const textOf = (q, keys) => keys.map((k) => q.options.find((o) => o.key === k).text).join(' AND ');
const COMBO = /^(?:D\s*:\s*)?([A-C](?:\s*(?:\+|,|&|\/|and)\s*[A-C])+)\s*\.?$/i;

export function parseAnswer(q, input) {
  const raw = String(input ?? '').trim();
  if (!raw) throw new Error('empty answer: give an option letter, a combination, or free text');
  const build = (kind, keys, text) => ({ kind, keys, text, raw });
  if (/^(r|rec|recommended)$/i.test(raw)) return build('option', [q.recommended], textOf(q, [q.recommended]));
  const single = raw.match(/^\(?([A-C])\)?\.?$/i);
  if (single) return build('option', [single[1].toUpperCase()], textOf(q, [single[1].toUpperCase()]));
  if (/^(?:D\s*:\s*)?all of the above\.?$/i.test(raw)) return build('combo', [...KEYS], textOf(q, KEYS));
  const combo = raw.match(COMBO);
  if (combo) {
    const keys = [...new Set(combo[1].toUpperCase().match(/[A-C]/g))];
    return build('combo', keys, textOf(q, keys));
  }
  const noted = raw.match(/^([A-C]):\s+(\S[\s\S]*)$/i);
  if (noted) {
    const k = noted[1].toUpperCase();
    return build('option', [k], `${textOf(q, [k])}. ${noted[2].trim()}`);
  }
  const custom = raw.match(/^D:\s+(\S[\s\S]*)$/i);
  return build('custom', [], custom ? custom[1].trim() : raw);
}
