// T-1902 (FR-751): the ONE price function. What a model charges per million tokens follows where it runs, by the same
// own-host test the call cap and the cost tile use (isOwnHost via whereOf in src/dashboard/cost.mjs; effectiveCalls in calls.mjs).
//   - a price written in the settings (on the role, the model block or the top level) wins;
//   - else a model on our own hosts charges 0, so max_cost_usd never stops it (the call cap governs it);
//   - else a paid API (or an unknown address) keeps the built-in price.
import { whereOf } from '../dashboard/cost.mjs';
import { ROLES } from './roles.mjs';
import { blockOf } from './calls.mjs';

/** { in, out, source: 'file' | 'self-hosted' | 'default', where } for one model block. */
export function priceOf(block, config = {}, dflt = { in: 3, out: 15 }) {
  const w = whereOf(block);
  const own = w.kind === 'self-hosted';
  const ein = block.price_in_per_mtok ?? config.price_in_per_mtok;
  const eout = block.price_out_per_mtok ?? config.price_out_per_mtok;
  const explicit = ein !== undefined && ein !== null || eout !== undefined && eout !== null;
  return { in: ein ?? (own ? 0 : dflt.in), out: eout ?? (own ? 0 : dflt.out), source: explicit ? 'file' : own ? 'self-hosted' : 'default', where: w.where };
}

/** The shared price (the `model` block, for a call no role owns). */
export const sharedPricing = (config, dflt, env = process.env) => priceOf(blockOf(config, null, env), config, dflt);

/** What each role charges (FR-907): priceOf for the block that role will really call. */
export function rolePricing(config, dflt, env = process.env) {
  const out = {};
  for (const role of ROLES) { const p = priceOf(blockOf(config, role, env), config, dflt); out[role] = { in: p.in, out: p.out }; }
  return out;
}

/** The price of one setting row for `spec config check`: { value, source } when the price follows the host, else null. */
export function priceRow(config, path, env = process.env) {
  const m = /^(?:roles\.([a-z]+)\.|model\.)?price_(in|out)_per_mtok$/.exec(path);
  if (!m) return null;
  const p = priceOf(blockOf(config, m[1] || null, env), config);
  return p.source === 'self-hosted' ? { value: p[m[2]], source: `self-hosted (${p.where})` } : null;
}

/** A short reason the spend reads $0, for the run report; null when no model in use is self-hosted. */
export function priceNote(config, dflt, env = process.env) {
  const roles = config.roles && Object.keys(config.roles).length ? ROLES : [null];
  const parts = roles.map((r) => { const p = priceOf(blockOf(config, r, env), config, dflt); return p.source === 'self-hosted' ? `${r ? `${r}: ` : ''}self-hosted (${p.where}), no per-token price` : null; });
  return parts.some(Boolean) ? parts.filter(Boolean).join('; ') : null;
}
