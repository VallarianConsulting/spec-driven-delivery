// Spec 019 (the tile home): what a spec's model use really cost, for the model this instance is CONNECTED to.
//
//   - A model on our own hosts (a base_url that names this machine, a private address, a .local name or a bare host such as `mithra`) costs $0 in tokens.
//     Electricity has no measured number, so it is reported as "not measured" and never given a rate.
//   - A paid API is priced from the per-token prices written in the settings (price_in_per_mtok / price_out_per_mtok, on the role, the model block or the
//     top level of spec.config.json). Those are the numbers the operator took from the provider's price page (for Anthropic: https://www.anthropic.com/pricing,
//     for OpenRouter: the model's page on https://openrouter.ai/models). This module holds no price table of its own, because a copied price goes stale
//     and a stale price is a made-up number.
//   - A paid API with no price in the settings has no dollar figure at all: `usd` is null and the tile says "not measured".
import { ROLES, roleBlock } from '../config/roles.mjs';

const ANTHROPIC_DEFAULT = 'claude-fable-5-2'; // the model the anthropic provider uses with no name (spec.config.schema.json, model.name)
const round6 = (n) => Math.round(n * 1e6) / 1e6;
const num = (v) => (typeof v === 'number' && Number.isFinite(v) && v >= 0 ? v : null);

/** Is this host one of ours: this machine, a private address, a .local/.lan/.internal name, or a bare host name with no dot (mithra, ascent)? */
export function isOwnHost(host) {
  const h = String(host || '').toLowerCase().replace(/^\[|\]$/g, '');
  if (!h) return false;
  if (h === 'localhost' || h === '::1' || /^127\./.test(h) || /^10\./.test(h) || /^192\.168\./.test(h) || /^172\.(1[6-9]|2\d|3[01])\./.test(h)) return true;
  if (/\.(local|lan|internal|home\.arpa|ts\.net)$/.test(h)) return true;
  // Tailscale: the CGNAT range 100.64.0.0/10 (100.64.x through 100.127.x), not all of 100.x.
  const ts = /^100\.(\d{1,3})\.\d{1,3}\.\d{1,3}$/.exec(h);
  if (ts && +ts[1] >= 64 && +ts[1] <= 127) return true;
  return !h.includes('.') && !h.includes(':');
}

/** Where one model block runs and what it is called: { name, where, kind: 'self-hosted' | 'api' | 'unknown' }. */
export function whereOf(block) {
  if (!block || (!block.provider && !block.base_url && !block.name)) return { name: null, where: null, kind: 'unknown' };
  if (block.provider === 'anthropic') return { name: block.name || ANTHROPIC_DEFAULT, where: 'Anthropic API', kind: 'api' };
  let host = null;
  try { host = new URL(block.base_url).hostname; } catch { /* no usable address */ }
  if (!host) return { name: block.name || null, where: null, kind: 'unknown' };
  return { name: block.name || null, where: host, kind: isOwnHost(host) ? 'self-hosted' : 'api' };
}

const priceOf = (block, config) => {
  const pin = num(block.price_in_per_mtok ?? config.price_in_per_mtok);
  const pout = num(block.price_out_per_mtok ?? config.price_out_per_mtok);
  return pin !== null && pout !== null ? { in: pin, out: pout } : null;
};

/**
 * The cost of a spec's usage ({ calls, usd, inTok, outTok, byRole }) under a settings object.
 * Returns { kind, usd, tokensIn, tokensOut, calls, electricity, models: [{ name, where, kind, calls, tokensIn, tokensOut, usd }] }.
 * kind is 'self-hosted' (every model on our hosts), 'api' (at least one paid API, every price known) or 'unknown' (a price or a model is missing).
 */
export function costView(config = {}, usage = null) {
  const u = usage || {};
  const roles = Object.entries(u.byRole || {}).filter(([r]) => ROLES.includes(r));
  const parts = roles.length
    ? roles.map(([role, r]) => ({ block: roleBlock(config, role), calls: r.calls || 0, tin: r.inTok, tout: r.outTok }))
    : [{ block: config.model || {}, calls: u.calls || 0, tin: u.inTok, tout: u.outTok, whole: true }];
  const groups = new Map();
  for (const p of parts) {
    const w = whereOf(p.block);
    const key = `${w.name}\u0000${w.where}\u0000${w.kind}\u0000${JSON.stringify(priceOf(p.block, config))}`;
    const g = groups.get(key) || { ...w, price: priceOf(p.block, config), calls: 0, tokensIn: null, tokensOut: null, whole: false };
    g.calls += p.calls;
    if (Number.isFinite(p.tin) && Number.isFinite(p.tout)) { g.tokensIn = (g.tokensIn || 0) + p.tin; g.tokensOut = (g.tokensOut || 0) + p.tout; }
    g.whole = g.whole || !!p.whole;
    groups.set(key, g);
  }
  const models = [...groups.values()].filter((g) => g.name || g.where).map((g) => {
    let usd = null;
    if (g.kind === 'self-hosted') usd = 0;
    else if (g.kind === 'api' && g.price) {
      if (g.tokensIn !== null) usd = round6((g.tokensIn * g.price.in + g.tokensOut * g.price.out) / 1e6);
      else if (g.whole && Number.isFinite(u.usd) && !roles.length) usd = u.usd; // a state from before token counts were kept: its stored dollar figure was made at this price
    }
    return { name: g.name, where: g.where, kind: g.kind, calls: g.calls, tokensIn: g.tokensIn, tokensOut: g.tokensOut, usd };
  });
  const known = models.length > 0 && models.every((m) => m.usd !== null);
  const sum = (k) => (models.some((m) => m[k] !== null) ? models.reduce((s, m) => s + (m[k] || 0), 0) : null);
  return {
    kind: !known ? 'unknown' : models.every((m) => m.kind === 'self-hosted') ? 'self-hosted' : 'api',
    usd: known ? round6(models.reduce((s, m) => s + m.usd, 0)) : null,
    tokensIn: sum('tokensIn'), tokensOut: sum('tokensOut'), calls: Number.isFinite(u.calls) ? u.calls : models.reduce((s, m) => s + m.calls, 0),
    electricity: 'not measured',
    models,
  };
}
