import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { launchBrowser } from './helpers/browser.mjs';
import { readFileSync, writeFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { main } from '../src/discover/spec-cli.mjs';
import { loadState } from '../src/discover/store.mjs';
import { PROXY_HOST } from './helpers/https-proxy.mjs';
import { startAuth } from './helpers/auth-fixture.mjs';

const HERE = dirname(fileURLToPath(import.meta.url));
const DOC = readFileSync(join(HERE, '..', 'docs', 'LOGIN-PROOF.md'), 'utf8');

// Spec 013 FR-1278: the acceptance run is a person on a second machine outside the dashboard's network, over a real https address and the
// real GitHub. That run has not been done (docs/LOGIN-PROOF.md says so). This is the same sequence against stand-ins, in a real browser
// over https through a real TLS front on a loopback port, so it keeps working after the real run is done: sign in as a person on the list,
// answer a question and see it recorded under that person, be refused as a person not on the list, sign out, be signed in by a link while
// GitHub is unreachable, and lose access when the operator removes the person; the operator gets in locally throughout.
let browser;
beforeAll(async () => { browser = await launchBrowser({ args: [`--host-resolver-rules=MAP ${PROXY_HOST} 127.0.0.1`] }); }, 60000);
afterAll(async () => { await browser?.close(); });

describe('the acceptance steps, against stand-ins (spec 013 FR-1278)', () => {
  // R: FR-1278
  it('signs in, answers under the person\'s name, refuses a stranger, signs out, signs in by link with GitHub down, and ends access when the operator removes the person; the operator is in locally throughout', async () => {
    const net = { down: false };
    const a = await startAuth({ tls: true, realClock: true, githubInterval: 1, as: 'Operator', config: { human_name: 'Erin' }, authExtra: { fetch: (...x) => (net.down ? Promise.reject(new TypeError('fetch failed')) : globalThis.fetch(...x)) } });
    const T = [];
    const say = (s) => T.push(s);
    const norm = (s) => String(s).replaceAll(a.PUB, 'https://box.tailnet.ts.net:<port>').replace(/\/signin\/link\/[A-Za-z0-9_-]{43}/g, '/signin/link/<43 characters>').replace(/http:\/\/127\.0\.0\.1:\d+/g, 'http://<github>').replace(/127\.0\.0\.1:\d+/g, '<github>').replace(/\d{4}-\d{2}-\d{2} \d{2}:\d{2} UTC/g, '<date> UTC').replace(/\d{4}-\d{2}-\d{2}/g, '<date>');
    const cli = async (...args) => {
      const out = []; const err = [];
      writeFileSync(join(a.repo.root, 'spec.config.json'), JSON.stringify({ human_name: 'Erin', dashboard: { public_origin: a.PUB } }));
      const code = await main(['--root', a.repo.root, 'auth', ...args], { cwd: a.repo.root, env: a.env, out: (s) => out.push(String(s)), err: (s) => err.push(String(s)) });
      say(`$ spec auth ${args.join(' ')}`); for (const l of [...out, ...err].join('\n').split('\n')) say(norm(l)); say(`[exit ${code}]`);
      return out.join('\n');
    };
    const operatorIsIn = async (when) => { const r = await a.local('/api/view'); say(`operator, on this machine, ${when}: GET /api/view with the token -> ${r.status}`); expect(r.status).toBe(200); };
    let machine = 0;
    // each person is on a machine of their own: a front (tailscale serve, a reverse proxy) tells the dashboard so with X-Forwarded-For
    const person = async (name) => { const ctx = await browser.newContext({ ignoreHTTPSErrors: true, extraHTTPHeaders: { 'x-forwarded-for': `203.0.113.${++machine}` } }); const page = await ctx.newPage(); return { ctx, page, name }; };
    const cookie = async (p) => (await p.ctx.cookies()).find((c) => c.name === '__Host-spec_session');
    const say2 = (p, s) => say(`${p.name}, in a browser on another machine: ${s}`);
    const ctxs = [];
    try {
      await cli('allow', 'ada'); await cli('allow', 'bob');
      await operatorIsIn('with two people on the list');

      // 1. a person on the list signs in
      const ada = await person('ada'); ctxs.push(ada.ctx);
      await ada.page.goto(`${a.PUB}/`);
      say2(ada, `opens ${norm(a.PUB)}/ -> the page "${await ada.page.title()}" with the button "${await ada.page.textContent('#go')}", address ${norm(ada.page.url())}`);
      await ada.page.click('#go-code'); await ada.page.waitForSelector('#step:not([hidden])');
      say2(ada, `presses it -> the code ${await ada.page.textContent('#code')} and the address ${norm(await ada.page.textContent('#where'))}`);
      a.approve('ada');
      say(`(at github.com, ada types the code and approves)`);
      await ada.page.waitForSelector('[data-signed-in]', { timeout: 20000 });
      say2(ada, `the page carries on by itself -> "${await ada.page.title()}", "${await ada.page.textContent('[data-signed-in] span')}", address ${norm(ada.page.url())}`);
      const c = await cookie(ada);
      say2(ada, `cookie ${c.name}: Secure=${c.secure} HttpOnly=${c.httpOnly} SameSite=${c.sameSite} Path=${c.path}, script can read it: ${(await ada.page.evaluate(() => document.cookie)) !== ''}`);
      expect(c).toMatchObject({ secure: true, httpOnly: true, sameSite: 'Lax', path: '/' });
      await operatorIsIn('while ada is signed in');

      // 2. she answers a question and it is recorded under her
      const status = await ada.page.evaluate(async () => (await fetch('/api/answer', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ qid: 'fullScope', input: 'A' }) })).status);
      const rec = loadState(a.repo.dir).log.find((e) => e.ev === 'dashboard-answer');
      say2(ada, `answers the first question -> ${status}; the spec records: by ${rec.by}, name ${rec.name}, display ${rec.display}`);
      expect(status).toBe(200);
      expect(rec).toMatchObject({ by: 'human', name: 'ada', display: 'Ada Lovelace' });
      expect(JSON.stringify(loadState(a.repo.dir))).not.toContain('Operator');

      // 3. a person who is not on the list is refused
      const mallory = await person('mallory'); ctxs.push(mallory.ctx);
      await mallory.page.goto(`${a.PUB}/`); await mallory.page.click('#go-code'); await mallory.page.waitForSelector('#step:not([hidden])'); a.approve('mallory');
      await mallory.page.waitForFunction(() => /not on the list/.test(document.getElementById('msg').textContent), null, { timeout: 20000 });
      say2(mallory, `signs in with GitHub as mallory -> "${await mallory.page.textContent('#msg')}"; cookie: ${(await cookie(mallory)) ? 'yes' : 'none'}`);
      expect(await cookie(mallory)).toBeUndefined();
      await operatorIsIn('after a stranger was refused');

      // 4. she signs out
      await ada.page.click('[data-signed-in] button'); await ada.page.waitForSelector('#go', { timeout: 20000 });
      say2(ada, `presses Sign out -> "${await ada.page.title()}"; cookie: ${(await cookie(ada)) ? 'yes' : 'none'}`);
      expect(await cookie(ada)).toBeUndefined();

      // 5. GitHub is unreachable: sign-in says so; a link signs a person in
      net.down = true;
      const down = await person('visitor'); ctxs.push(down.ctx);
      await down.page.goto(`${a.PUB}/`); await down.page.click('#go-code');
      await down.page.waitForFunction(() => /could not be reached/.test(document.getElementById('msg').textContent));
      say2(down, `presses Sign in with GitHub while GitHub is unreachable -> "${await down.page.textContent('#msg')}"`);
      const made = await cli('link', 'Visitor Vi');
      const url = /(https:\/\/\S+\/signin\/link\/[A-Za-z0-9_-]{43})/.exec(made)[1];
      await down.page.goto(url); await down.page.waitForSelector('#link:not([hidden])');
      say2(down, `opens the link (it only looks) -> "${await down.page.textContent('#linkwho')}"; cookie: ${(await cookie(down)) ? 'yes' : 'none'}`);
      expect(await cookie(down)).toBeUndefined();
      await down.page.click('#linkgo'); await down.page.waitForSelector('[data-signed-in]', { timeout: 20000 });
      say2(down, `presses the button -> "${await down.page.textContent('[data-signed-in] span')}"`);
      await operatorIsIn('while GitHub is unreachable');
      net.down = false;

      // 6. the operator removes the person, and access ends at once
      await ada.page.goto(`${a.PUB}/`); await ada.page.click('#go-code'); await ada.page.waitForSelector('#step:not([hidden])'); a.approve('ada');
      await ada.page.waitForSelector('[data-signed-in]', { timeout: 20000 });
      say2(ada, 'signs in again');
      await cli('remove', 'ada');
      const after = await ada.page.evaluate(async () => (await fetch('/api/view', { credentials: 'same-origin' })).status);
      await ada.page.reload();
      say2(ada, `next request after the operator removed her -> /api/view ${after}; the page now is "${await ada.page.title()}"`);
      expect(after).toBe(401);
      expect(await ada.page.title()).toBe('Sign in');
      await operatorIsIn('at the end');
      await cli('list');
    } finally { for (const c of ctxs) await c.close(); await a.close(); }
    if (process.env.SPEC_PROOF_OUT) writeFileSync(process.env.SPEC_PROOF_OUT, `${T.join('\n')}\n`);
    // the document records exactly this run (ports, dates and codes aside), so it cannot drift from what the test does
    for (const line of T) expect(DOC, `LOGIN-PROOF.md is missing: ${line}`).toContain(line);
  }, 120000);
});

describe('docs/LOGIN-PROOF.md says what has and has not been done (spec 013 FR-1278)', () => {
  // R: FR-1278
  it('marks the real run pending, names what it needs, and keeps the stand-in run apart from the acceptance', () => {
    expect(DOC).toMatch(/^## Real run: pending$/m);
    expect(DOC).toMatch(/has not been done/);
    for (const need of ['second machine', 'https address', 'real GitHub', 'Enable Device Flow', 'a person who did not write the tool']) expect(DOC, need).toContain(need);
    expect(DOC).toMatch(/^## Stand-in run \(not the acceptance\)$/m);
    expect(DOC).toMatch(/does not prove/);
    expect(DOC).toMatch(/placeholder/i);
  });
  // R: FR-1278
  it('lists the six steps of the acceptance and the assumptions the real run must settle', () => {
    for (const step of ['signs in as a person on the list', 'answers a question and sees it recorded under that person', 'is refused as a person not on the list', 'signs out', 'is signed in by a link while GitHub is unreachable', 'loses access when the operator removes the person', 'the operator gets in locally throughout']) expect(DOC, step).toContain(step);
    expect(DOC).toMatch(/^### Assumptions the real run must settle$/m);
  });
});
