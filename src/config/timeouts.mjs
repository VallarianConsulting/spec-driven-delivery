// Finding 7a (FR-2070): ONE function decides how long a model call to a task may take.
//   1. An explicit `timeout_ms` in the settings wins for every task it names: a number is every task, an object is per task
//      (a role block lays its own timeout_ms over the model block, so a role value wins for that role).
//   2. Otherwise the task's own default (TASK_TIMEOUT_MS; DEFAULT_TIMEOUT_MS for a task not listed), which a paid API keeps.
//   3. Otherwise, on a model of our own (the same own-host test the call cap and the $0 price use: whereOf / isOwnHost in
//      src/dashboard/cost.mjs), at least SELF_HOSTED_MIN_MS. Measured on the self-hosted cluster through the two-slot gate,
//      next-question p95 was 77 s, arch-draft p95 85 s and max 165 s: a 90 s or 120 s default cuts calls that would have
//      answered; 240 s clears the slowest call seen by 45%. A task that already waits longer keeps that (plan 300 s).
// A timeout is never retried (T-1902, FR-751); that rule lives in model.mjs and is not touched here.
import { whereOf } from '../dashboard/cost.mjs';

export const DEFAULT_TIMEOUT_MS = 90000;
export const TASK_TIMEOUT_MS = { plan: 300000, 'stack-challenge': 180000, 'arch-draft': 240000, 'kind-classify': 120000, 'card-draft': 300000, 'chat-turn': 120000, 'next-question': 120000, 'review-suggest': 120000, review: 180000 };
export const SELF_HOSTED_MIN_MS = 240000;

export const showSeconds = (ms) => `${+(ms / 1000).toFixed(2)}s`;

/** { ms, source }: the timeout of one task, given the block's timeout_ms (a number, an object or nothing) and where the model runs (whereOf). */
export function decideTimeout(task, explicit, where = null) {
  if (typeof explicit === 'number' && explicit > 0) return { ms: explicit, source: 'file (timeout_ms)' };
  const own = explicit && typeof explicit === 'object' ? Number(explicit[task]) : 0;
  if (own > 0) return { ms: own, source: `file (timeout_ms.${task})` };
  const paid = TASK_TIMEOUT_MS[task] || DEFAULT_TIMEOUT_MS;
  if (where && where.kind === 'self-hosted') {
    return { ms: Math.max(paid, SELF_HOSTED_MIN_MS), source: `default: self-hosted (${where.where}), at least ${showSeconds(SELF_HOSTED_MIN_MS)}` };
  }
  return { ms: paid, source: `default: paid API (${where && where.where ? where.where : 'no model address set'})` };
}

/** The same decision for a model block as the settings hold it (SPEC_BASE_URL already laid over it). */
export const taskTimeout = (task, block = {}) => decideTimeout(task, block.timeout_ms, whereOf(block));
