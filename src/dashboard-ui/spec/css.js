// The page's inline styles are written as the CSS text they always were (so the look is the look it was), and become style objects here.
const cache = new Map();
const camel = (k) => (k.startsWith('--') ? k : k.replace(/-([a-z])/g, (_, c) => c.toUpperCase()));
export function s(text) {
  let o = cache.get(text);
  if (o) return o;
  o = {};
  for (const part of String(text).split(';')) {
    const i = part.indexOf(':');
    if (i < 0) continue;
    const k = part.slice(0, i).trim();
    const v = part.slice(i + 1).trim();
    if (k) o[camel(k)] = v;
  }
  cache.set(text, o);
  return o;
}
export const MONO = "'JetBrains Mono', monospace";
