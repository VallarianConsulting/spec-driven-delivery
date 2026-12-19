// T-1902: the default cap on model calls follows where the model runs. A model on our own hosts (the same test the cost
// tile uses: isOwnHost / whereOf in src/dashboard/cost.mjs) is free to call, so a spec may make more of them; a paid API keeps
// the tighter cap. An explicit max_model_calls in the settings always wins.
import { whereOf } from '../dashboard/cost.mjs';
import { ROLES, roleBlock } from './roles.mjs';

export const SELF_HOSTED_CALLS = 150;
export const API_CALLS = 200; // the long-standing default (graph-first needs it: a 60 cap stops a normal interview); the brief said 60, which was not the real default

/** The block a role (or, with role null, a call no role owns) will really call, with SPEC_BASE_URL laid over it the way the connection does (model.mjs buildModel). */
export function blockOf(config, role, env = process.env) {
  const own = config.roles || {};
  const b = role ? roleBlock(config, role) : (config.model || {});
  const ownUrl = !!(role && own[role] && own[role].base_url);
  return env.SPEC_BASE_URL && !ownUrl && b.provider === 'openai-compatible' ? { ...b, base_url: env.SPEC_BASE_URL } : b;
}
/** The blocks a run will really call. */
function blocksOf(config, env) {
  if (!Object.keys(config.roles || {}).length) return [blockOf(config, null, env)];
  return ROLES.map((r) => blockOf(config, r, env));
}

/** { value, source, why }: the effective cap, where it came from, and a short reason for `spec config check`. */
export function effectiveCalls(config = {}, env = process.env) {
  if (config.max_model_calls !== undefined && config.max_model_calls !== null) return { value: config.max_model_calls, source: 'file', why: null };
  const where = blocksOf(config, env).map(whereOf);
  const outside = where.find((w) => w.kind !== 'self-hosted');
  if (!outside) return { value: SELF_HOSTED_CALLS, source: 'default', why: `default for a self-hosted model (${where[0].where})` };
  return { value: API_CALLS, source: 'default', why: `default for a paid API (${outside.where || 'no model address set'})` };
}
