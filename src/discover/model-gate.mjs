// T-1902: Speckter on a shared model server. Three small rules live here so every model path follows them:
//   1. A process-local, first-come-first-served limit on model calls in flight (model.max_concurrent, default 2).
//   2. A 429 from the model server is "wait your turn": back off with jitter (Retry-After first), about ten minutes at most.
//   3. A timed-out call is retried at most once, and only after its request is closed, after a jitter pause.
export const DEFAULT_MAX_CONCURRENT = 2;
export const RATE_LIMIT_BOUND_MS = 10 * 60 * 1000;

/** Runs at most `max` jobs at once; the rest wait in the order they asked. */
export class FifoLimiter {
  constructor(max = DEFAULT_MAX_CONCURRENT) { this.max = max; this.active = 0; this.queue = []; }
  setMax(n) { if (Number.isInteger(n) && n >= 1) { this.max = n; this.drain(); } }
  run(fn) { return new Promise((resolve, reject) => { this.queue.push({ fn, resolve, reject }); this.drain(); }); }
  drain() {
    while (this.active < this.max && this.queue.length) {
      const job = this.queue.shift();
      this.active++;
      let p;
      try { p = Promise.resolve(job.fn()); } catch (e) { p = Promise.reject(e); }
      p.then(job.resolve, job.reject).finally(() => { this.active--; this.drain(); });
    }
  }
}
export const processLimiter = new FifoLimiter(DEFAULT_MAX_CONCURRENT);

// Injectable so tests need no real waiting.
export const gate = {
  sleep: (ms) => new Promise((r) => setTimeout(r, ms)),
  random: Math.random,
  jitterMs: [500, 1500], // the pause between an abort and its one retry
  jitter() { const [lo, hi] = this.jitterMs; return Math.round(lo + (hi - lo) * this.random()); },
};

/** Retry-After as milliseconds: a number of seconds or an HTTP date; null when absent or unreadable. */
export function retryAfterMs(value, now = Date.now()) {
  if (value === null || value === undefined || value === '') return null;
  const s = String(value).trim();
  if (/^\d+(\.\d+)?$/.test(s)) return Math.round(Number(s) * 1000);
  const t = Date.parse(s);
  return Number.isFinite(t) ? Math.max(0, t - now) : null;
}

/** How long to wait after the nth 429 (n from 0): Retry-After when the server sent one, else 2 s doubling to 60 s, always with jitter. */
export function rateLimitDelay(n, retryAfter) {
  const ra = retryAfterMs(retryAfter);
  if (ra !== null) return ra + Math.round(gate.random() * 1000);
  const base = Math.min(60000, 2000 * 2 ** n);
  return Math.round(base * (0.5 + 0.5 * gate.random()));
}

export class BusyError extends Error {
  constructor() {
    super('the model server kept answering "too many requests" (HTTP 429) for 10 minutes: it is busy with other work. Try again later.');
    this.rateLimited = true;
  }
}

/** Runs `attempt` until it stops answering 429. The waits are not model calls: the caller counts one call however long it waited. */
export async function untilNotBusy(attempt, bound = RATE_LIMIT_BOUND_MS) {
  let waited = 0;
  for (let n = 0; ; n++) {
    try { return await attempt(); } catch (e) {
      if (!e || e.status !== 429) throw e;
      if (waited >= bound) throw new BusyError();
      const d = Math.min(rateLimitDelay(n, e.retryAfter), bound - waited);
      await gate.sleep(d);
      waited += d;
    }
  }
}
