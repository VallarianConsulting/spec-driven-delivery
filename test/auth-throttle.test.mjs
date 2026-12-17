import { describe, it, expect, afterEach } from 'vitest';
import { AccessList } from '../src/auth/access.mjs';
import { startAuth } from './helpers/auth-fixture.mjs';

const open = [];
const go = async (o = {}) => { const a = await startAuth(o); open.push(a); await new AccessList(a.dir, { now: () => a.clock.t }).allow('ada'); return a; };
afterEach(async () => { while (open.length) await open.pop().close(); });

describe('new codes are throttled for the whole dashboard (spec 013 FR-1274)', () => {
  // R: FR-1274
  it('allows five new codes a minute, then says to wait with HTTP 429 and Retry-After, and never fails silently', async () => {
    const a = await go();
    for (let i = 0; i < 5; i++) { expect((await a.start()).status, `code ${i + 1}`).toBe(200); a.clock.t += 1000; }
    const sixth = await a.start();
    expect(sixth.status).toBe(429);
    expect(sixth.json().status).toBe('wait');
    expect(sixth.json().message).toMatch(/wait/i);
    expect(sixth.json().retryAfter).toBeGreaterThan(0);
    expect(sixth.json().retryAfter).toBeLessThanOrEqual(60);
    expect(Number(sixth.headers['retry-after'])).toBe(sixth.json().retryAfter);
    expect(a.G.deviceCalls).toHaveLength(5); // the sixth never reached GitHub
  });
  // R: FR-1274
  it('the minute slides: the first code leaves the window after 60 seconds and one more is allowed', async () => {
    const a = await go();
    const t0 = a.clock.t;
    for (let i = 0; i < 5; i++) await a.start(); // all at t0
    a.clock.t = t0 + 59 * 1000;
    expect((await a.start()).status).toBe(429);
    a.clock.t = t0 + 60 * 1000 + 1;
    expect((await a.start()).status).toBe(200);
  });
  // R: FR-1274
  it('counts the whole dashboard, not one browser: five different people use the five, the sixth waits', async () => {
    const a = await go();
    const ids = [];
    for (let i = 0; i < 5; i++) ids.push((await a.start()).json().signinId);
    expect(new Set(ids).size).toBe(5);
    expect((await a.start()).status).toBe(429);
    expect((await a.start()).status).toBe(429);
  });
  // R: FR-1274
  it('a start that GitHub could not answer counts too, so a dead GitHub is not hammered', async () => {
    const down = { v: true };
    const a = await go({ authExtra: { fetch: (...x) => (down.v ? Promise.reject(new TypeError('fetch failed')) : globalThis.fetch(...x)) } });
    for (let i = 0; i < 5; i++) expect((await a.start()).status).toBe(502);
    expect((await a.start()).status).toBe(429);
  });
});

describe('GitHub\'s polling interval is respected, and a code lasts as long as GitHub says (spec 013 FR-1274)', () => {
  // R: FR-1274
  it('a poll sooner than the interval is answered with wait and does not reach GitHub', async () => {
    const a = await go();
    const s = (await a.start()).json();
    expect(s.interval).toBe(5);
    const early = await a.poll(s.signinId, { advance: 0 });
    expect(early.status).toBe(200);
    expect(early.json()).toMatchObject({ status: 'wait', retryAfter: 5 });
    expect(a.G.tokenCalls).toHaveLength(0);
    a.clock.t += 5000;
    expect((await a.poll(s.signinId, { advance: 0 })).json()).toEqual({ status: 'pending' });
    expect(a.G.tokenCalls).toHaveLength(1);
    expect((await a.poll(s.signinId, { advance: 0 })).json().status).toBe('wait');
    expect(a.G.tokenCalls).toHaveLength(1);
  });
  // R: FR-1274
  it('when GitHub says slow down, the interval grows and the next poll waits for it', async () => {
    const a = await go();
    const s = (await a.start()).json();
    a.G.slowDownOnce = true;
    a.clock.t += 5000;
    expect((await a.poll(s.signinId, { advance: 0 })).json().status).toBe('pending'); // slow_down: still waiting, but slower
    a.clock.t += 5000;
    const soon = await a.poll(s.signinId, { advance: 0 });
    expect(soon.json()).toMatchObject({ status: 'wait', retryAfter: 5 }); // the interval is now 10
    expect(a.G.tokenCalls).toHaveLength(1);
    a.clock.t += 5000;
    expect((await a.poll(s.signinId, { advance: 0 })).json().status).toBe('pending');
    expect(a.G.tokenCalls).toHaveLength(2);
  });
  // R: FR-1274
  it('a code is usable for the time GitHub gives and no longer: after it the answer is expired and GitHub is not asked', async () => {
    const a = await go();
    const s = (await a.start()).json();
    expect(s.expiresIn).toBe(900);
    a.clock.t += 899 * 1000; a.approve('ada');
    const late = await a.poll(s.signinId, { advance: 0 });
    expect(late.json().status).toBe('ok'); // 899 seconds: still good
    const b = (await a.start()).json();
    a.approve('ada');
    a.clock.t += 901 * 1000;
    const calls = a.G.tokenCalls.length;
    const gone = await a.poll(b.signinId, { advance: 0 });
    expect(gone.json().status).toBe('expired');
    expect(gone.json().message).toMatch(/Start again/);
    expect(a.G.tokenCalls).toHaveLength(calls);
    expect((await a.poll(b.signinId, { advance: 0 })).status).toBe(404); // and it is forgotten
  });
  // R: FR-1274
  it('forgets sign-ins that were never finished once their code has run out, so they cannot pile up', async () => {
    const a = await go();
    const old = [];
    for (let i = 0; i < 4; i++) old.push((await a.start()).json().signinId);
    a.clock.t += 901 * 1000;
    expect((await a.start()).status).toBe(200); // a new code prunes the dead ones
    const calls = a.G.tokenCalls.length;
    for (const id of old) expect((await a.poll(id, { advance: 0 })).status).toBe(404);
    expect(a.G.tokenCalls).toHaveLength(calls);
  });
});
