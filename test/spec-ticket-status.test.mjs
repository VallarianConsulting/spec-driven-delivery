import { describe, it, expect } from 'vitest';
import { trackerClient } from '../src/discover/tickets.mjs';
import { summarize, createStatusCache, localTickets, createdIds } from '../src/discover/ticket-status.mjs';
import { loadState } from '../src/discover/store.mjs';
import { tmpRoot, makeSpec, withTrackerIds } from './helpers/close-fixture.mjs';

// Spec 008: ticket status from the tracker, cached, never blocking. Red first.
const L = (n) => Array.from({ length: n }, (_, i) => ({ id: `T-${i + 1}`, title: `Ticket ${i + 1}` }));
const S = (type, name = type) => ({ type, name });

describe('reading ticket states through the tracker connector (FR-786)', () => {
  // R: FR-786
  it('the Linear client asks for the created ids and maps each to a state', async () => {
    const seen = [];
    const fetchImpl = async (url, init) => {
      seen.push({ url, init });
      return { json: async () => ({ data: { issues: { nodes: [{ id: 'lin-1', state: { name: 'Done', type: 'completed' } }, { id: 'lin-2', state: { name: 'In Review', type: 'started' } }] } } }) };
    };
    const c = trackerClient({ kind: 'linear', team: 't' }, { env: { LINEAR_API_KEY: 'k' }, fetch: fetchImpl });
    const m = await c.states(['lin-1', 'lin-2']);
    expect(m.get('lin-1')).toEqual({ name: 'Done', type: 'completed' });
    expect(m.get('lin-2')).toEqual({ name: 'In Review', type: 'started' });
    expect(seen[0].url).toBe('https://api.linear.app/graphql');
    expect(seen[0].init.headers.authorization).toBe('k');
    expect(JSON.parse(seen[0].init.body).variables.ids).toEqual(['lin-1', 'lin-2']);
  });

  // R: FR-786
  it('a Linear error is thrown, not hidden', async () => {
    const c = trackerClient({ kind: 'linear', team: 't' }, { env: { LINEAR_API_KEY: 'k' }, fetch: async () => ({ json: async () => ({ errors: [{ message: 'nope' }] }) }) });
    await expect(c.states(['x'])).rejects.toThrow(/nope/);
  });

  // R: FR-786
  it('the local list and the created ids come from the spec folder', () => {
    const { dir } = makeSpec(tmpRoot(), { tasks: 3 });
    withTrackerIds(dir, 3);
    expect(localTickets(loadState(dir), dir).map((t) => t.id)).toEqual(['T-1', 'T-2', 'T-3']);
    expect(createdIds(dir)).toMatchObject({ 'T-1': 'lin-1', 'T-3': 'lin-3' });
  });
});

describe('what the close-out screen shows (FR-785, FR-786)', () => {
  // R: FR-785
  it('counts done of total and picks the three most relevant: in review, then building, then to do, then done', () => {
    const by = new Map([['T-1', S('completed', 'Done')], ['T-2', S('started', 'In Review')], ['T-3', S('started', 'In Progress')], ['T-4', S('unstarted', 'Todo')], ['T-5', S('completed', 'Done')], ['T-6', S('started', 'In Review')]]);
    const r = summarize(L(6), by);
    expect(r).toMatchObject({ total: 6, done: 2, known: true });
    expect(r.top.map((t) => [t.id, t.status])).toEqual([['T-2', 'review'], ['T-6', 'review'], ['T-3', 'building']]);
    expect(r.top.map((t) => t.label)).toEqual(['In review', 'In review', 'Building']);
    expect(r.items.find((t) => t.id === 'T-1')).toMatchObject({ status: 'done', label: 'Done' });
    expect(r.items.find((t) => t.id === 'T-4')).toMatchObject({ status: 'todo', label: 'To do' });
  });

  // R: FR-785
  it('with most things done, the top three still lead with what is open', () => {
    const by = new Map(L(5).map((t, i) => [t.id, i === 4 ? S('unstarted', 'Backlog') : S('completed', 'Done')]));
    expect(summarize(L(5), by).top.map((t) => t.id)).toEqual(['T-5', 'T-4', 'T-3']);
  });

  // R: FR-786
  it('with no tracker the local list is shown as "status unknown" and nothing counts as done', () => {
    const r = summarize(L(4), null);
    expect(r).toMatchObject({ total: 4, done: null, known: false });
    expect(r.top).toHaveLength(3);
    expect(r.items.every((t) => t.status === 'unknown' && t.label === 'Status unknown')).toBe(true);
  });

  // R: FR-786
  it('a ticket the tracker does not know is unknown, and a cancelled one leaves the total', () => {
    const by = new Map([['T-1', S('completed', 'Done')], ['T-2', S('canceled', 'Canceled')]]);
    const r = summarize(L(3), by);
    expect(r.items.find((t) => t.id === 'T-3').status).toBe('unknown');
    expect(r.items.find((t) => t.id === 'T-2').status).toBe('cancelled');
    expect(r).toMatchObject({ total: 2, done: 1 });
  });
});

describe('the cache never blocks (FR-786)', () => {
  const clock = () => { let t = 1000; return { now: () => t, tick: (ms) => { t += ms; } }; };

  // R: FR-786
  it('answers at once with nothing and "pending", then serves the result for the ttl', async () => {
    const c = clock(); let calls = 0; let release;
    const loader = () => { calls += 1; return new Promise((ok) => { release = () => ok(new Map([['a', 1]])); }); };
    const cache = createStatusCache({ ttlMs: 300000, timeoutMs: 5000, now: c.now });
    expect(cache.get('k', loader)).toMatchObject({ value: null, pending: true });
    expect(cache.get('k', loader)).toMatchObject({ pending: true });
    expect(calls).toBe(1); // one refresh at a time
    release(); await cache.idle('k');
    expect(cache.get('k', loader)).toEqual({ value: new Map([['a', 1]]), pending: false });
    c.tick(299000);
    expect(cache.get('k', loader)).toMatchObject({ pending: false });
    expect(calls).toBe(1);
  });

  // R: FR-786
  it('after five minutes it serves the old value while it refreshes in the background', async () => {
    const c = clock(); let n = 0;
    const loader = async () => new Map([['v', ++n]]);
    const cache = createStatusCache({ ttlMs: 300000, timeoutMs: 5000, now: c.now });
    cache.get('k', loader); await cache.idle('k');
    c.tick(301000);
    const r = cache.get('k', loader);
    expect(r.value.get('v')).toBe(1);
    expect(r.pending).toBe(true);
    await cache.idle('k');
    expect(cache.get('k', loader).value.get('v')).toBe(2);
  });

  // R: FR-786
  it('a loader that never answers is dropped at the time limit and never throws to the caller', async () => {
    const cache = createStatusCache({ ttlMs: 300000, timeoutMs: 40 });
    const t0 = Date.now();
    expect(cache.get('k', () => new Promise(() => {}))).toMatchObject({ value: null, pending: true });
    expect(Date.now() - t0).toBeLessThan(20);
    await cache.idle('k');
    expect(cache.get('k', () => new Promise(() => {}))).toMatchObject({ value: null });
  });

  // R: FR-786
  it('a loader that fails leaves the value empty and is not retried straight away', async () => {
    const c = clock(); let calls = 0;
    const cache = createStatusCache({ ttlMs: 300000, timeoutMs: 1000, now: c.now });
    const bad = async () => { calls += 1; throw new Error('boom'); };
    cache.get('k', bad); await cache.idle('k');
    expect(cache.get('k', bad)).toMatchObject({ value: null, pending: false });
    expect(calls).toBe(1);
    c.tick(61000);
    cache.get('k', bad); await cache.idle('k');
    expect(calls).toBe(2);
  });
});
