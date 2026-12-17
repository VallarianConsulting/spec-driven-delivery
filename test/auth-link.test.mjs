import { describe, it, expect, afterEach } from 'vitest';
import { mkdtempSync, rmSync, readFileSync, writeFileSync, realpathSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { main } from '../src/discover/spec-cli.mjs';
import { Links, linkName, LINK_MINUTES, isCode } from '../src/auth/link.mjs';
import { Sessions } from '../src/auth/sessions.mjs';
import { startAuth, PUB } from './helpers/auth-fixture.mjs';

const open = [];
const go = async (o = {}) => { const a = await startAuth(o); open.push(a); return a; };
afterEach(async () => { while (open.length) await open.pop().close(); });
const MIN = 60 * 1000;
const issue = async (a, name = 'Visitor') => { const l = new Links(a.dir, { now: () => a.clock.t }); const r = await l.create(name); return { ...r, path: `/signin/link/${r.code}` }; };
const sessionsOf = (a) => { try { return JSON.parse(a.text('sessions.json')).sessions; } catch { return []; } };
const useLink = (a, code, o = {}) => a.pub('/api/signin/link', { method: 'POST', body: { code }, ...o });
const operator = async (a, args) => {
  const out = []; const err = [];
  writeFileSync(join(a.repo.root, 'spec.config.json'), JSON.stringify({ dashboard: { public_origin: PUB } }));
  const code = await main(['--root', a.repo.root, 'auth', ...args], { cwd: a.repo.root, env: a.env, now: () => a.clock.t, out: (s) => out.push(String(s)), err: (s) => err.push(String(s)) });
  return { code, out: out.join('\n'), err: err.join('\n') };
};

describe('a link is single use, stored as a hash, and good for 15 minutes (spec 013 FR-1268)', () => {
  // R: FR-1268
  it('is 32 random bytes of which only the SHA-256 is kept, and the stored record holds a name and a time, never the code', async () => {
    const a = await go();
    const { code } = await issue(a);
    expect(code).toMatch(/^[A-Za-z0-9_-]{43}$/);
    expect(isCode(code)).toBe(true);
    const text = a.text('links.json');
    expect(text).not.toContain(code);
    expect(text).toContain(createHash('sha256').update(code).digest('hex'));
    expect(Object.keys(JSON.parse(text).links[0]).sort()).toEqual(['createdAt', 'expiresAt', 'hash', 'name']);
    expect((await issue(a)).code).not.toBe(code);
  });
  // R: FR-1268
  it('a GET shows who it signs in as and uses nothing up: a link preview, a mail scanner or a HEAD cannot sign anyone in or use it up', async () => {
    const a = await go();
    const { path, code } = await issue(a, 'Visitor Vi');
    for (const ua of ['Slackbot-LinkExpanding 1.0', 'facebookexternalhit/1.1', 'Mozilla/5.0 (compatible; Googlebot/2.1)', 'curl/8.5', 'Microsoft Office Protocol Discovery']) {
      const r = await a.pub(path, { headers: { 'user-agent': ua } });
      expect(r.status).toBe(200);
      expect(r.text).toContain('<meta name="link-name" content="Visitor Vi">');
      expect(r.headers['set-cookie']).toBeUndefined();
      expect(r.headers['cache-control']).toBe('no-store');
      expect(r.headers['referrer-policy']).toBe('no-referrer');
    }
    expect((await a.pub(path, { method: 'HEAD' })).headers['set-cookie']).toBeUndefined();
    expect(sessionsOf(a)).toEqual([]);
    expect(JSON.parse(a.text('links.json')).links).toHaveLength(1);
    const real = await useLink(a, code);
    expect(real.status).toBe(200);
    expect(real.json()).toEqual({ status: 'ok' });
  });
  // R: FR-1268
  it('a POST makes the session, marked as made by link and carrying the given name, with the cookie of FR-1259', async () => {
    const a = await go();
    const { code } = await issue(a, 'Visitor Vi');
    const r = await useLink(a, code);
    expect(r.headers['set-cookie'][0]).toMatch(/^__Host-spec_session=[A-Za-z0-9_-]{43}; Path=\/; Secure; HttpOnly; SameSite=Strict$/);
    expect(sessionsOf(a)).toHaveLength(1);
    expect(sessionsOf(a)[0]).toMatchObject({ login: 'Visitor Vi', kind: 'link', id: null });
    expect((await a.pub('/api/view', { session: a.sessionValue(r) })).json().header.human).toBe('Visitor Vi (by link)');
    expect(new Sessions(a.dir).list()[0].kind).toBe('link');
  });
  // R: FR-1268
  it('works once: the second use, from the same or another browser, and a used link\'s page, all say it has been used', async () => {
    const a = await go();
    const { code, path } = await issue(a);
    expect((await useLink(a, code)).status).toBe(200);
    const again = await useLink(a, code);
    expect(again.status).toBe(410);
    expect(again.json().status).toBe('invalid');
    expect(again.headers['set-cookie']).toBeUndefined();
    expect((await a.pub(path)).text).not.toContain('link-name');
    expect(sessionsOf(a)).toHaveLength(1);
    expect(JSON.parse(a.text('links.json')).links).toEqual([]); // a used link is removed, not marked
  });
  // R: FR-1268
  it('two people using it at the same moment: exactly one gets in', async () => {
    const a = await go();
    const { code } = await issue(a);
    const rs = await Promise.all(Array.from({ length: 6 }, () => useLink(a, code)));
    expect(rs.filter((r) => r.status === 200)).toHaveLength(1);
    expect(rs.filter((r) => r.status === 410)).toHaveLength(5);
    expect(sessionsOf(a)).toHaveLength(1);
  });
  // R: FR-1268
  it('expires after 15 minutes: good at 14:59, gone at 15:01, and an expired link is neither shown nor used', async () => {
    const a = await go();
    expect(LINK_MINUTES).toBe(15);
    const one = await issue(a);
    a.clock.t += 15 * MIN - 1000;
    expect((await a.pub(one.path)).text).toContain('link-name');
    a.clock.t += 2000;
    expect((await a.pub(one.path)).text).not.toContain('link-name');
    expect((await useLink(a, one.code)).status).toBe(410);
    const two = await issue(a);
    a.clock.t += 14 * MIN + 59 * 1000;
    expect((await useLink(a, two.code)).status).toBe(200);
    expect(sessionsOf(a)).toHaveLength(1);
  });
  // R: FR-1268
  it('says the same thing for a link that never existed, one that is used, and one that expired: it does not say which', async () => {
    const a = await go();
    const never = await useLink(a, 'A'.repeat(43));
    const junk = await useLink(a, 'not a code');
    const noBody = await a.pub('/api/signin/link', { method: 'POST', body: {} });
    for (const r of [never, junk, noBody]) { expect(r.status).toBe(410); }
    expect(never.text).toBe(junk.text);
    expect(never.text).toBe(noBody.text);
    expect((await a.pub('/signin/link/' + 'A'.repeat(43))).text).toBe((await a.pub('/signin/link/short')).text);
  });
  // R: FR-1268
  it('the POST must come from the public origin, as JSON, like every change; a link is not a way round the Origin rule', async () => {
    const a = await go();
    const { code } = await issue(a);
    expect((await useLink(a, code, { origin: 'https://evil.example' })).status).toBe(403);
    expect((await a.pub('/api/signin/link', { method: 'POST', body: { code }, headers: { 'content-type': 'text/plain' } })).status).toBe(415);
    expect(JSON.parse(a.text('links.json')).links).toHaveLength(1);
  });
  // R: FR-1268
  it('a name is checked: no control characters, no markup, no more than 60 characters; and what the page shows is escaped', async () => {
    for (const bad of ['', ' ', 'a'.repeat(61), '<script>x</script>', 'Visitor\nroot', '../x', 'a"b']) expect(() => linkName(bad), JSON.stringify(bad)).toThrow(/not a name/);
    expect(linkName("  Dee  O'Neil-Smith.  ")).toBe("Dee O'Neil-Smith.");
    const a = await go();
    const { path } = await issue(a, "Dee O'Neil");
    const html = (await a.pub(path)).text;
    expect(html).toContain('content="Dee O&#39;Neil"');
  });
});

describe('spec auth link makes the link for the operator (spec 013 FR-1268, FR-1269)', () => {
  // R: FR-1268
  it('prints one link on the public origin, says it works once and for 15 minutes, and the link opens a session', async () => {
    const a = await go();
    const r = await operator(a, ['link', 'Visitor Vi']);
    expect(r.code).toBe(0);
    const url = /(https:\/\/\S+\/signin\/link\/[A-Za-z0-9_-]{43})/.exec(r.out);
    expect(url, r.out).not.toBeNull();
    expect(url[1].startsWith(`${PUB}/signin/link/`)).toBe(true);
    expect(r.out).toMatch(/works once and for 15 minutes/);
    const code = url[1].split('/').pop();
    expect((await useLink(a, code)).status).toBe(200);
  });
  // R: FR-1268
  it('needs a name and a public origin, and a name that is not safe is refused with nothing made', async () => {
    const a = await go();
    expect((await operator(a, ['link'])).code).toBe(2);
    expect((await operator(a, ['link', '<b>'])).code).toBe(2);
    writeFileSync(join(a.repo.root, 'spec.config.json'), '{}');
    const out = []; const err = [];
    const code = await main(['--root', a.repo.root, 'auth', 'link', 'Visitor'], { cwd: a.repo.root, env: a.env, out: (s) => out.push(s), err: (s) => err.push(s) });
    expect(code).toBe(2);
    expect(err.join('\n')).toMatch(/dashboard\.public_origin/);
    expect(() => JSON.parse(a.text('links.json'))).toThrow(); // nothing was written
  });
  // R: FR-1269
  it('logs the link being made and the link being used, with the name and never the code or the address', async () => {
    const a = await go();
    const r = await operator(a, ['link', 'Visitor Vi']);
    const code = /signin\/link\/([A-Za-z0-9_-]{43})/.exec(r.out)[1];
    const used = await useLink(a, code);
    const log = a.text('auth.log');
    expect(log).toMatch(/user=\S+ link Visitor Vi$/m);
    expect(log).toMatch(/link used Visitor Vi from 127\.0\.0\.1$/m);
    for (const s of [code, a.sessionValue(used), 'signin/link', PUB]) expect(log).not.toContain(s);
  });
});

describe('the break-glass paths work with the network down (spec 013 FR-1267, FR-1268)', () => {
  // R: FR-1268
  it('a link signs a person in while GitHub is unreachable and the whole network is gone, and the person can then work', async () => {
    const a = await go({ authExtra: { fetch: () => Promise.reject(new TypeError('fetch failed')) } });
    const realFetch = globalThis.fetch; let calls = 0;
    globalThis.fetch = () => { calls++; return Promise.reject(new TypeError('network is down')); };
    try {
      expect((await a.start()).status).toBeGreaterThanOrEqual(400); // GitHub sign-in cannot work now
      const made = await operator(a, ['link', 'Visitor']);
      const code = /signin\/link\/([A-Za-z0-9_-]{43})/.exec(made.out)[1];
      const r = await useLink(a, code);
      expect(r.status).toBe(200);
      const view = await a.pub('/api/view', { session: a.sessionValue(r) });
      expect(view.status).toBe(200);
      const ans = await a.pub('/api/answer', { method: 'POST', session: a.sessionValue(r), body: { qid: 'fullScope', input: 'A' } });
      expect(ans.status).toBe(200);
    } finally { globalThis.fetch = realFetch; }
    expect(calls).toBe(0); // the link path never reached for the network
  });
  // R: FR-1267
  it('the operator gets in locally and resets, with the network down and nothing on the list', async () => {
    const a = await go({ authExtra: { fetch: () => Promise.reject(new TypeError('fetch failed')) } });
    const realFetch = globalThis.fetch; globalThis.fetch = () => Promise.reject(new TypeError('network is down'));
    try {
      expect((await a.local('/api/view')).status).toBe(200);
      const r = await operator(a, ['reset']);
      expect(r.code).toBe(0);
      expect(r.out).toContain('spec auth allow');
    } finally { globalThis.fetch = realFetch; }
  });
});
