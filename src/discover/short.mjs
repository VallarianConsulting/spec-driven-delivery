// The one or two word name a graph box shows (FR-764). The model returns it as `short`; when it is missing or breaks the rules
// it is derived here from the label, so older graphs read short without a redraw.
export const SHORT_MAX_WORDS = 2;
export const SHORT_MAX_CHARS = 16;

const FILLER = new Set(['the', 'a', 'an', 'of', 'for', 'and', 'to', 'that', 'service', 'services', 'host', 'server', 'step', 'layer']);
const words = (s) => String(s).trim().split(/\s+/).filter(Boolean);
const cap = (w) => w.replace(/(^|-)([a-z])/g, (_, p, c) => p + c.toUpperCase());

// Title Case, at most 2 words, at most 16 characters.
export function validShort(s) {
  if (typeof s !== 'string') return false;
  const w = words(s);
  return w.length >= 1 && w.length <= SHORT_MAX_WORDS && s.trim().length <= SHORT_MAX_CHARS && w.every((x) => !/^\p{Ll}/u.test(x));
}

export function deriveShort(label) {
  const clean = String(label || '').replace(/\([^)]*\)/g, ' ').replace(/[^\p{L}\p{N}.\- ]+/gu, ' ');
  let w = words(clean);
  const kept = w.filter((x) => !FILLER.has(x.toLowerCase()));
  w = kept.length ? kept : w;
  w = w.slice(-SHORT_MAX_WORDS).map(cap);
  let out = w.join(' ');
  if (out.length > SHORT_MAX_CHARS && w.length > 1) out = w[w.length - 1];
  if (out.length > SHORT_MAX_CHARS) out = out.slice(0, SHORT_MAX_CHARS);
  return out || 'Box';
}

export const shortOf = (c) => (validShort(c?.short) ? c.short.trim() : deriveShort(c?.label));
