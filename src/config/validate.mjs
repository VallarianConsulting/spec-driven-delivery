// Spec 009 FR-902, FR-904: validate a whole parsed spec.config.json against the one definition (definition.mjs).
// ALL problems are collected, never thrown one at a time. Each names the key path, what was found, and what is
// allowed; an unknown key suggests the closest known key; a secret is refused and its value is NEVER put in a message.
import { DEFINITION, allowedOf } from './definition.mjs';

const SECRET_NAME_RE = /(api_?key|token|secret|password)/i;
// A name that only POINTS at a secret is not one: api_key_env names a variable, max_tokens counts tokens.
const SECRET_NAME_OK_RE = /(_env|env|tokens)$/i;
const TOKEN_SHAPES = [
  /^(sk|pk|rk)[-_][A-Za-z0-9_-]{16,}/, /^(ghp|gho|ghu|ghs|ghr)_[A-Za-z0-9]{20,}/, /^github_pat_/, /^lin_(api|oauth)_[A-Za-z0-9]{16,}/,
  /^xox[abprs]-/, /^AKIA[0-9A-Z]{16}$/, /^eyJ[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]*$/, /^Bearer\s+\S{16,}/i,
  /^[a-z][a-z0-9+.-]*:\/\/[^/\s:@]+:[^/\s@]+@/, // a password inside an address
];
export const looksLikeToken = (v) => {
  if (typeof v !== 'string') return false;
  if (TOKEN_SHAPES.some((re) => re.test(v))) return true;
  return /^[A-Za-z0-9_=-]{40,}$/.test(v) && /[A-Za-z]/.test(v) && /\d/.test(v);
};
export const isSecretName = (name) => SECRET_NAME_RE.test(name) && !SECRET_NAME_OK_RE.test(name);

function distance(a, b) {
  const d = Array.from({ length: a.length + 1 }, (_, i) => [i, ...Array(b.length).fill(0)]);
  for (let j = 1; j <= b.length; j++) d[0][j] = j;
  for (let i = 1; i <= a.length; i++) for (let j = 1; j <= b.length; j++) d[i][j] = Math.min(d[i - 1][j] + 1, d[i][j - 1] + 1, d[i - 1][j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
  return d[a.length][b.length];
}
export function closestKey(name, known) {
  let best = null;
  for (const k of known) { const dist = distance(String(name).toLowerCase(), k.toLowerCase()); if (dist <= 2 && (!best || dist < best.dist)) best = { k, dist }; }
  return best ? best.k : null;
}

const typeName = (v) => (v === null ? 'null' : Array.isArray(v) ? 'a list' : typeof v === 'object' ? 'an object' : typeof v === 'string' ? 'text' : typeof v === 'boolean' ? 'a boolean' : 'a number');
// What was found, shown only when it cannot be a secret. An env-variable slot that holds something that does not
// look like a variable NAME is the likeliest place for a pasted key, so it is not shown.
function shown(v, node) {
  if (looksLikeToken(v)) return '(not shown: it looks like a secret)';
  if (typeof v === 'string' && node && node.pattern === '^SPEC_[A-Z0-9_]+$' && !/^[A-Za-z0-9_]{1,40}$/.test(v)) return '(not shown)';
  const t = JSON.stringify(v);
  return t && t.length > 60 ? `${t.slice(0, 57)}...` : t;
}

export function validateConfig(raw) {
  const problems = [];
  const add = (path, found, allowed, extra = {}) => problems.push({ path, found, allowed, ...extra });
  if (raw === null || typeof raw !== 'object' || Array.isArray(raw)) {
    add('(the whole file)', typeName(raw), 'an object with the keys listed in docs/SETTINGS.md');
    return problems;
  }
  const secretValue = (path, v) => add(path, 'a secret-looking value (not shown)', 'the name of an environment variable (it must start with SPEC_)', { secret: true });

  const walk = (node, value, path) => {
    if (node.type === 'either') {
      const tries = node.anyOf.map((alt) => { const keep = problems.length; walk(alt, value, path); return problems.splice(keep); });
      if (tries.some((t) => t.length === 0)) return undefined;
      // report the alternative that fits the shape best: the one of the same kind as the value
      const kind = (x) => (x === null ? 'null' : Array.isArray(x) ? 'array' : typeof x === 'object' ? 'object' : 'scalar');
      const idx = node.anyOf.findIndex((a) => kind(value) === (a.type === 'object' ? 'object' : a.type === 'array' ? 'array' : 'scalar'));
      if (idx >= 0 && tries[idx].some((p) => p.secret)) { problems.push(...tries[idx]); return undefined; }
      return add(path, shown(value, node), allowedOf(node));
    }
    if (node.type === 'string') {
      if (typeof value !== 'string') return add(path, typeName(value), allowedOf(node));
      if (looksLikeToken(value)) return secretValue(path, value);
      if (node.enum && !node.enum.includes(value)) return add(path, shown(value, node), allowedOf(node));
      if (node.pattern && !new RegExp(node.pattern).test(value)) return add(path, shown(value, node), allowedOf(node));
      return undefined;
    }
    if (node.type === 'integer' || node.type === 'number') {
      if (typeof value !== 'number' || !Number.isFinite(value) || (node.type === 'integer' && !Number.isInteger(value))) return add(path, shown(value, node), allowedOf(node));
      if (node.min !== undefined && value < node.min) return add(path, shown(value, node), allowedOf(node));
      if (node.max !== undefined && value > node.max) return add(path, shown(value, node), allowedOf(node));
      return undefined;
    }
    if (node.type === 'boolean') { if (typeof value !== 'boolean') add(path, shown(value, node), allowedOf(node)); return undefined; }
    if (node.type === 'array') {
      if (!Array.isArray(value)) return add(path, typeName(value), allowedOf(node));
      value.forEach((item, i) => walk(node.items, item, `${path}[${i}]`));
      return undefined;
    }
    // object
    if (value === null || typeof value !== 'object' || Array.isArray(value)) return add(path, typeName(value), allowedOf(node));
    const known = Object.keys(node.props || {});
    for (const [k, v] of Object.entries(value)) {
      if (v === undefined) continue; // JSON cannot carry undefined: a key set to it in memory is a key that is not there
      const child = path ? `${path}.${k}` : k;
      const sub = node.props && node.props[k];
      if (sub) { walk(sub, v, child); continue; }
      if (isSecretName(k)) { add(child, 'a key that holds a secret (its value is not shown)', 'an environment variable name in a key that ends _env (it must start with SPEC_)', { secret: true }); continue; }
      if (node.open) {
        if (looksLikeToken(v)) { secretValue(child, v); continue; }
        if (node.values) walk(node.values, v, child);
        continue;
      }
      const hint = closestKey(k, known);
      add(child, 'an unknown key', known.length ? `one of ${known.join(', ')}` : 'no keys', { hint });
    }
    if (path.endsWith('extra_body')) for (const k of ['model', 'messages', 'max_tokens']) if (k in value) add(`${path}.${k}`, 'a key the tool sets itself', 'leave it out');
    return undefined;
  };
  walk(DEFINITION, raw, '');
  return problems;
}

/** One message for all problems (FR-902). */
export function formatProblems(problems, file = 'spec.config.json') {
  const lines = problems.map((p) => {
    const hint = p.hint ? ` Did you mean "${p.hint}"?` : '';
    return `  - ${p.path}: found ${p.found}; allowed: ${p.allowed}.${hint}${p.secret ? ' Put the secret in an environment variable and name that variable here.' : ''}`;
  });
  return `${file} has ${problems.length} problem${problems.length === 1 ? '' : 's'}:\n${lines.join('\n')}\nSee docs/SETTINGS.md for every key, or run \`spec config check\`.`;
}
