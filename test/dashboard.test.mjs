import { describe, it, expect } from 'vitest';
import { execFileSync, spawnSync } from 'node:child_process';
import { mkdtempSync, writeFileSync, mkdirSync, readFileSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createHash } from 'node:crypto';

// VAL-1419 spec 005 — the trace dashboard. Red first: every test below was written
// against the interview-approved requirements (FR-401..FR-425) BEFORE the generator
// existed. The generator is a pure module (generateDashboard) plus a CLI; tests drive
// both. Fixture JSON mirrors the collector's dashboard block (spec 001 FR-017).
//
// R: FR-401  — 'every value derived from the collector JSON, nothing hand-typed'
// R: FR-402  — 'the four top-level counts as a flow strip, each equal to the derived set'
// R: FR-403  — 'per-spec approval panels; a spec without the marker shown unapproved'
// R: FR-404  — 'one card per requirement: EARS, task, commit (short sha + subject), test, status'
// R: FR-405  — 'CI pass/fail on the card; "no CI run recorded" when absent, never a guess'
// R: FR-406  — 'gate log includes the RED runs and why (rule and message)'
// R: FR-407  — 'gate light red on failures, green when the chain holds; text labels'
// R: FR-408  — 'fail closed: missing/malformed/inconsistent JSON exits non-zero, writes NO page'
// R: FR-409  — 'bootstrap (no specs) renders a bootstrap state, not a crash'
// R: FR-410  — 'a check failure is not a generation failure: the page still generates'
// R: FR-411  — 'the page carries its generated "as of" timestamp'
// R: FR-412  — 'staleness: "as of" in the markup + a progressive N-days-old banner'
// R: FR-413  — 'works as a committed file at any --out path (snapshot mechanism)'
// R: FR-414  — 'reduced motion suppresses animations'
// R: FR-415  — 'WCAG AA contrast on the text pairs + text labels on every light'
// R: FR-416  — 'progressive status filter; everything visible with JS off'
// R: FR-417  — 'data minimisation: short sha + subject only; no emails, bodies, deep paths'
// R: FR-418  — '<script>/onerror= in derived text renders as inert escaped text'
// R: FR-419  — 'meta CSP: default-src none, inline-hash script-src, no external loads'
// R: FR-420  — 'issue-sync link on the card where the mapping exists; none when absent'
// R: FR-421  — 'commit + test deep links; per-spec anchors'
// R: FR-422  — 'size guard: >500 requirements or >1MB → warning + visible note, still writes'
// R: FR-423  — 'one-command installer writes the files and lists them'
// R: FR-424  — 'approver display: handle by default, role label on the buyer setting'
// R: FR-425  — 'README names the buyer bug-report path and the 2-business-day promise'

const REPO_ROOT = fileURLToPath(new URL('..', import.meta.url));
const GENERATOR = join(REPO_ROOT, 'scripts', 'dashboard', 'generate.mjs');

// ---------------------------------------------------------------------------
// Fixture: a collector JSON with the dashboard block (spec 001 FR-017 shape).
// One failing requirement (FR-402 untested → the check fails), one proven, one
// blocked (test but no commit). The gate is RED on purpose: showing the blocks
// is the point.
// ---------------------------------------------------------------------------
const FULL_SHA = '1f967ce802f4a3b6c5d4e3f2a1b0c9d8e7f6a5b4';
const traceFixture = (over = {}) => ({
  ok: false,
  failures: [{ rule: 'requirement-without-test', message: 'FR-402 has no test.' }],
  flags: [{ kind: 'docs', commit: 'deadbeefdeadbeefdeadbeefdeadbeefdead', files: ['README.md'] }],
  report: 'TRACE REPORT — derived',
  requirements: ['FR-401', 'FR-402', 'FR-403'],
  tasks: [
    { id: 'T-401', requirements: ['FR-401', 'FR-402'], specName: 'specs/005-demo/spec.md' },
    { id: 'T-402', requirements: ['FR-403'], specName: 'specs/005-demo/spec.md' },
  ],
  dashboard: {
    counts: { specs: 1, requirements: 3, tasks: 2, tests: 2 },
    specs: [
      { name: 'specs/005-demo/spec.md', approved: true, approver: 'Kira-prime', approvedAt: '2026-12-15', openQuestions: 0 },
    ],
    tasks: [
      { id: 'T-401', requirements: ['FR-401', 'FR-402'], specName: 'specs/005-demo/spec.md' },
      { id: 'T-402', requirements: ['FR-403'], specName: 'specs/005-demo/spec.md' },
    ],
    testTags: ['FR-401', 'FR-403'],
    requirements: [
      { id: 'FR-401', ears: 'While the system is running, when triggered, the system shall do FR-401 things.', specName: 'specs/005-demo/spec.md', tasks: ['T-401'], commits: [{ sha: FULL_SHA, subject: 'feat: FR-401 implementation' }], testTag: true, tests: ['test/demo.test.mjs'], issues: ['https://github.com/VallarianConsulting/spec-driven-delivery/issues/5'] },
      { id: 'FR-402', ears: 'While the system is running, when triggered, the system shall do FR-402 things.', specName: 'specs/005-demo/spec.md', tasks: ['T-401'], commits: [{ sha: FULL_SHA, subject: 'feat: FR-402 implementation' }], testTag: false, tests: [], issues: [] },
      { id: 'FR-403', ears: 'While the system is running, when triggered, the system shall do FR-403 things.', specName: 'specs/005-demo/spec.md', tasks: ['T-402'], commits: [], testTag: true, tests: ['test/demo.test.mjs'], issues: [] },
    ],
  },
  ...over,
});

const ciFixture = { recorded: true, runId: '900', conclusion: 'failure', tests: { 'FR-401': 'passed', 'FR-403': 'failed' } };

function runGenerator(args, { expectStatus } = {}) {
  const dir = mkdtempSync(join(tmpdir(), 'dash-'));
  const tracePath = join(dir, 'trace.json');
  const ciPath = join(dir, 'ci.json');
  const out = join(dir, 'index.html');
  const trace = args.trace !== undefined ? args.trace : traceFixture();
  if (trace !== null) writeFileSync(tracePath, typeof trace === 'string' ? trace : JSON.stringify(trace));
  if (args.ci !== undefined) writeFileSync(ciPath, typeof args.ci === 'string' ? args.ci : JSON.stringify(args.ci));
  const cli = ['--json', tracePath, '--out', out];
  if (args.ci !== undefined) cli.push('--ci', ciPath);
  if (args.repo) cli.push('--repo', args.repo);
  if (args.approverDisplay) cli.push('--approver-display', args.approverDisplay);
  const r = spawnSync('node', [GENERATOR, ...cli], {
    encoding: 'utf8',
    timeout: 30000,
    // Hermetic against the ambient environment: CI sets GITHUB_REPOSITORY, and
    // the generator reads it as a default repo — a test that depends on its
    // absence is not hermetic (the 2026-12-15 CI red: FR-417 saw a deep-link
    // href the local run never rendered). Tests that want the repo say so.
    env: { ...process.env, GITHUB_REPOSITORY: args.githubRepoEnv || '' },
  });
  const html = existsSync(out) ? readFileSync(out, 'utf8') : null;
  if (expectStatus !== undefined) expect(r.status, `stderr: ${r.stderr}`).toBe(expectStatus);
  return { html, status: r.status, stderr: r.stderr, dir, out };
}

describe('VAL-1419 spec 005 — the trace dashboard generator', () => {
  // -- FR-401: derive-only ---------------------------------------------------
  it('FR-401: every value comes from the JSON — change the fixture, the page changes', () => {
    const a = runGenerator({});
    expect(a.status).toBe(0);
    const t = traceFixture();
    t.dashboard.counts.requirements = 3;
    t.dashboard.requirements[0].ears = 'UNIQUE-EARS-TEXT-777';
    const b = runGenerator({ trace: t });
    expect(b.html).toContain('UNIQUE-EARS-TEXT-777');
    expect(a.html).toContain('FR-401'); // ids derived, not typed
    expect(a.html).toContain('1f967ce'); // short sha derived from the JSON's sha
  });

  // -- FR-402: counts flow strip ----------------------------------------------
  it('FR-402: the flow strip shows the four counts, each equal to the derived set', () => {
    const { html } = runGenerator({});
    for (const label of ['Specs', 'Requirements', 'Tasks', 'Tests']) {
      expect(html).toContain(label);
    }
    // the numbers are the derived ones: 1 spec, 3 requirements, 2 tasks, 2 test tags
    const strip = html.slice(html.indexOf('Specs') - 400, html.indexOf('Specs') + 2000);
    expect(strip).toMatch(/>\s*1\s*</); // specs count
    expect(strip).toMatch(/>\s*3\s*</); // requirements count
    expect(strip).toMatch(/>\s*2\s*</); // tasks / tests counts
  });

  // -- FR-403: approval panels -------------------------------------------------
  it('FR-403: the approval panel shows who, when, open questions; unapproved renders unapproved', () => {
    const { html } = runGenerator({});
    expect(html).toContain('Kira-prime');
    expect(html).toContain('2026-12-15');
    const t = traceFixture();
    t.dashboard.specs[0].approved = false;
    t.dashboard.specs[0].approver = null;
    const b = runGenerator({ trace: t });
    expect(b.html).toMatch(/unapproved/i);
    expect(b.html).not.toContain('Kira-prime');
  });

  // -- FR-404: requirement cards -----------------------------------------------
  it('FR-404: one card per requirement with EARS, task, commit, test, status', () => {
    const { html } = runGenerator({});
    for (const id of ['FR-401', 'FR-402', 'FR-403']) expect(html).toContain(id);
    expect(html).toContain('T-401');
    expect(html).toContain('feat: FR-401 implementation');
    expect(html).toContain('test/demo.test.mjs');
    expect(html).toMatch(/untested/i);   // FR-402 has no test
    expect(html).toMatch(/blocked/i);    // FR-403: test but no commit — chain broken
  });

  // -- FR-405: CI pass/fail ------------------------------------------------------
  it('FR-405: the card shows the CI outcome; absent CI degrades, never guesses', () => {
    const withCi = runGenerator({ ci: ciFixture });
    expect(withCi.html).toMatch(/passed/i);
    expect(withCi.html).toMatch(/failed/i);
    const noCi = runGenerator({ ci: { recorded: false } });
    expect(noCi.html).toMatch(/no CI run recorded/i);
    // and no false claim of a pass anywhere
    expect(noCi.html).not.toMatch(/CI passed/i);
  });

  // -- FR-406/407: gate log and light -------------------------------------------
  it('FR-406: the gate log shows the RED runs and why — rule and message', () => {
    const { html } = runGenerator({});
    expect(html).toContain('requirement-without-test');
    expect(html).toContain('FR-402 has no test.');
  });

  it('FR-407: the gate light is red on failures, green when the chain holds, labelled', () => {
    const red = runGenerator({});
    expect(red.html).toMatch(/gate/i);
    expect(red.html).toMatch(/blocked|failing|red/i); // a visible red-state word, not colour alone
    const t = traceFixture();
    t.ok = true; t.failures = [];
    t.dashboard.requirements[1].testTag = true; t.dashboard.requirements[1].tests = ['test/demo.test.mjs'];
    t.dashboard.testTags = ['FR-401', 'FR-402', 'FR-403'];
    t.dashboard.counts.tests = 3;
    const green = runGenerator({ trace: t, ci: { recorded: true, runId: '1', conclusion: 'success', tests: { 'FR-401': 'passed', 'FR-402': 'passed', 'FR-403': 'passed' } } });
    expect(green.html).toMatch(/passing|green|clear/i);
    // every light carries a text label: count light elements vs label occurrences
    const lights = (red.html.match(/class="td-light"/g) || []).length;
    expect(lights).toBeGreaterThan(0);
  });

  // -- FR-408: fail closed ---------------------------------------------------------
  it('FR-408: malformed JSON exits non-zero and writes NO page', () => {
    const { status, html } = runGenerator({ trace: '{not json' });
    expect(status).not.toBe(0);
    expect(html).toBe(null);
  });

  it('FR-408: a count that disagrees with the derived set fails closed', () => {
    const t = traceFixture();
    t.dashboard.counts.requirements = 99; // the array has 3
    const { status, html } = runGenerator({ trace: t });
    expect(status).not.toBe(0);
    expect(html).toBe(null);
    const t2 = traceFixture();
    t2.dashboard.counts.tests = 0; // testTags has 2
    const r2 = runGenerator({ trace: t2 });
    expect(r2.status).not.toBe(0);
  });

  it('FR-408: a JSON without the dashboard block fails closed with a clear message', () => {
    const { status, stderr } = runGenerator({ trace: { ok: true, failures: [], flags: [], report: '', requirements: [], tasks: [] } });
    expect(status).not.toBe(0);
    expect(stderr).toMatch(/dashboard block/i);
  });

  // -- FR-409: bootstrap -----------------------------------------------------------
  it('FR-409: no specs yet renders the bootstrap state, not a crash', () => {
    const t = traceFixture();
    t.dashboard.counts = { specs: 0, requirements: 0, tasks: 0, tests: 0 };
    t.dashboard.specs = []; t.dashboard.tasks = []; t.dashboard.testTags = []; t.dashboard.requirements = [];
    t.failures = []; t.ok = true;
    const { status, html } = runGenerator({ trace: t });
    expect(status).toBe(0);
    expect(html).toMatch(/no spec/i);
  });

  // -- FR-410: check failure still generates ------------------------------------------
  it('FR-410: a failing check still generates — the blocks are the point', () => {
    const { status, html } = runGenerator({}); // ok:false, one failure
    expect(status).toBe(0);
    expect(html).not.toBe(null);
  });

  // -- FR-411/412/413: as-of, staleness, snapshot ---------------------------------------
  it('FR-411/412: the page carries its generated as-of and the progressive staleness banner', () => {
    const { html } = runGenerator({});
    expect(html).toMatch(/as of/i);
    expect(html).toMatch(/data-asof=/);           // the viewer's clock compares against this
    expect(html).toMatch(/days old/i);            // the banner text exists in the script
    // the date alone shows with JS off: the as-of value is IN the markup, not only in JS
    expect(html).toMatch(/as of[^<]*\d{4}/);
  });

  it('FR-413: generation writes to any --out path (the committed-snapshot mechanism)', () => {
    const dir = mkdtempSync(join(tmpdir(), 'dash-snap-'));
    const out = join(dir, 'docs', 'dashboard', 'index.html');
    mkdirSync(join(out, '..'), { recursive: true });
    writeFileSync(join(dir, 'trace.json'), JSON.stringify(traceFixture()));
    const r = spawnSync('node', [GENERATOR, '--json', join(dir, 'trace.json'), '--out', out], { encoding: 'utf8' });
    expect(r.status).toBe(0);
    expect(readFileSync(out, 'utf8')).toMatch(/as of/i);
  });

  // -- FR-414: reduced motion -------------------------------------------------------------
  it('FR-414: reduced motion suppresses the animations', () => {
    const { html } = runGenerator({});
    expect(html).toMatch(/@media \(prefers-reduced-motion: reduce\)/);
    const block = html.slice(html.indexOf('@media (prefers-reduced-motion: reduce)'));
    expect(block.slice(0, 300)).toMatch(/animation:\s*none/);
  });

  // -- FR-415: contrast + labels -------------------------------------------------------------
  it('FR-415: the text/background pairs meet WCAG AA and lights carry labels', async () => {
    const mod = await import(GENERATOR);
    expect(typeof mod.contrastRatio).toBe('function');
    for (const [fg, bg] of mod.TEXT_PAIRS) {
      expect(mod.contrastRatio(fg, bg), `${fg} on ${bg}`).toBeGreaterThanOrEqual(4.5);
    }
    const { html } = runGenerator({});
    // every status light is followed by a text label in the markup
    const labelled = (html.match(/td-light"[^>]*><\/span>\s*<[^>]*>[^<]/g) || []).length;
    const lights = (html.match(/class="td-light"/g) || []).length;
    expect(lights).toBeGreaterThan(0);
    expect(labelled).toBe(lights);
  });

  // -- FR-416: progressive filter --------------------------------------------------------------
  it('FR-416: status filter markup exists; nothing is hidden with JS off', () => {
    const { html } = runGenerator({});
    expect(html).toMatch(/data-filter=/);
    // the default fixture has no CI record: FR-401 reads "not run", FR-402 untested
    expect(html).toMatch(/data-status="notrun"/);
    expect(html).toMatch(/data-status="untested"/);
    // with JS off everything shows: no card carries an inline display:none
    const cards = html.match(/<article[^>]*data-status/g) || [];
    expect(cards.length).toBe(3);
    for (const c of cards) expect(c).not.toMatch(/display:\s*none/);
  });

  // -- FR-417: data minimisation ---------------------------------------------------------------
  it('FR-417: short sha + subject only — no full sha, no emails, no deep paths', () => {
    const t = traceFixture();
    t.dashboard.requirements[0].commits[0].subject = 'feat: FR-401 implementation (private note)';
    const { html } = runGenerator({ trace: t, ci: undefined });
    expect(html).toContain('1f967ce');
    expect(html).not.toContain(FULL_SHA);            // full sha never rendered
    expect(html).not.toMatch(/[\w.+-]+@[\w-]+\.[\w.]+/); // no email anywhere
    expect(html).not.toMatch(/author/i);              // no author field at all
    // spec/test file names are allowed; other deep paths are not rendered
    expect(html).toContain('test/demo.test.mjs');
    // The deep-link environment (CI sets GITHUB_REPOSITORY): the full sha may
    // live ONLY inside the commit href — the displayed text stays short sha +
    // subject. This is the FR-417/FR-421 boundary, stated as a test.
    const withEnv = runGenerator({ trace: t, githubRepoEnv: 'VallarianConsulting/spec-driven-delivery' });
    expect(withEnv.html).toContain(`href="https://github.com/VallarianConsulting/spec-driven-delivery/commit/${FULL_SHA}"`);
    const withoutHrefs = withEnv.html.replace(/href="[^"]*"/g, '');
    expect(withoutHrefs).not.toContain(FULL_SHA);
  });

  // -- FR-418: escaping --------------------------------------------------------------------------
  it('FR-418: <script> and onerror= in derived text render as inert escaped text', () => {
    const t = traceFixture();
    t.dashboard.requirements[0].ears = 'When <script>alert(1)</script> runs, onerror=fire the system shall stay inert.';
    t.dashboard.requirements[0].commits[0].subject = 'feat: <img onerror=alert(2)> subject';
    const { html } = runGenerator({ trace: t });
    expect(html).toContain('&lt;script&gt;alert(1)&lt;/script&gt;');
    expect(html).toContain('&lt;img onerror=alert(2)&gt;');
    expect(html).not.toContain('<script>alert(1)</script>'); // the DATA did not become markup
    // the generator's own inline scripts are still there (hashed for CSP)
    expect(html).toMatch(/<script>/);
  });

  // -- FR-419: CSP ------------------------------------------------------------------------------
  it('FR-419: meta CSP with default-src none and true inline hashes, no external loads', () => {
    const { html } = runGenerator({});
    const csp = html.match(/<meta[^>]*http-equiv="Content-Security-Policy"[^>]*content="([^"]+)"/);
    expect(csp, 'CSP meta missing').toBeTruthy();
    expect(csp[1]).toMatch(/default-src 'none'/);
    expect(csp[1]).toMatch(/script-src[^;]*'sha256-/);
    // the declared hashes are the ACTUAL hashes of the inline scripts
    const declared = [...csp[1].matchAll(/'sha256-([^']+)'/g)].map((m) => m[1]);
    const inline = [...html.matchAll(/<script>([\s\S]*?)<\/script>/g)].map((m) =>
      createHash('sha256').update(m[1]).digest('base64'));
    expect(inline.length).toBeGreaterThan(0);
    for (const h of inline) expect(declared).toContain(h);
    // no external loads: no http(s) src/href on link/script elements
    expect(html).not.toMatch(/<script[^>]+src="http/);
    expect(html).not.toMatch(/<link[^>]+href="http/);
  });

  // -- FR-420: issue-sync links -------------------------------------------------------------------
  it('FR-420: the card links the issue where the mapping exists; none when absent', () => {
    const { html } = runGenerator({});
    expect(html).toContain('issues/5'); // FR-401 has a mapping
    // FR-402/FR-403 have none: their cards carry no issue anchor
    const card = (id) => {
      const pos = html.indexOf(`>${id}<`);
      const start = html.lastIndexOf('<article', pos);
      const end = html.indexOf('</article>', pos);
      return html.slice(start, end);
    };
    expect(card('FR-402')).not.toMatch(/issues\//);
    expect(card('FR-403')).not.toMatch(/issues\//);
  });

  // -- FR-421: deep links + anchors -----------------------------------------------------------------
  it('FR-421: commit and test deep links; per-spec anchors', () => {
    const { html } = runGenerator({ repo: 'VallarianConsulting/spec-driven-delivery' });
    expect(html).toContain(`github.com/VallarianConsulting/spec-driven-delivery/commit/${FULL_SHA}`);
    expect(html).toMatch(/id="spec-[^"]+"/); // per-spec anchor
  });

  // -- FR-422: size guard ----------------------------------------------------------------------------
  it('FR-422: over 500 requirements — warning, visible note, still writes', () => {
    const t = traceFixture();
    t.dashboard.counts.requirements = 501;
    t.dashboard.requirements = Array.from({ length: 501 }, (_, i) => ({
      id: `FR-${900 + i}`, ears: `While running, when triggered, the system shall do FR-${900 + i} things.`,
      specName: 'specs/005-demo/spec.md', tasks: ['T-401'], commits: [{ sha: FULL_SHA, subject: 'feat: x' }],
      testTag: true, tests: ['test/demo.test.mjs'], issues: [],
    }));
    t.dashboard.testTags = t.dashboard.requirements.map((r) => r.id);
    t.dashboard.counts.tests = 501;
    const { status, html, stderr } = runGenerator({ trace: t });
    expect(status).toBe(0);
    expect(html).toMatch(/large repo: pagination not built yet/i);
    expect(stderr).toMatch(/warn|large/i);
  });

  // -- FR-423: installer ------------------------------------------------------------------------------
  it('FR-423: the one-command installer writes the files and lists them', () => {
    const dir = mkdtempSync(join(tmpdir(), 'dash-install-'));
    const r = spawnSync('node', [join(REPO_ROOT, 'scripts', 'dashboard', 'install.mjs'), '--repo', dir], { encoding: 'utf8', timeout: 30000 });
    expect(r.status, r.stderr).toBe(0);
    expect(existsSync(join(dir, '.github', 'workflows', 'dashboard.yml'))).toBe(true);
    expect(existsSync(join(dir, 'docs', 'dashboard', 'README.md'))).toBe(true);
    expect(r.stdout).toMatch(/wrote/i);
    // it LISTS what it wrote
    expect(r.stdout).toContain('.github/workflows/dashboard.yml');
    expect(r.stdout).toContain('docs/dashboard/README.md');
  });

  // -- FR-424: approver display setting ------------------------------------------------------------------
  it('FR-424: handle by default; the role-label buyer setting replaces names', () => {
    const dflt = runGenerator({});
    expect(dflt.html).toContain('Kira-prime');
    const role = runGenerator({ approverDisplay: 'role' });
    expect(role.html).not.toContain('Kira-prime');
    expect(role.html).toMatch(/product owner|tech lead|role/i);
  });

  // -- FR-425: the support promise in the README -----------------------------------------------------------
  it('FR-425: the README names the bug-report path and the 2-business-day promise', () => {
    const readme = readFileSync(join(REPO_ROOT, 'README.md'), 'utf8');
    expect(readme).toMatch(/2 business days/i);
    expect(readme).toMatch(/dashboard/i);
    expect(readme).toMatch(/issue/i); // an issue on the public repo is the report path
  });
});

describe('VAL-1419 T-403 — the CI-result fetcher (FR-405)', () => {
  it('FR-405: per-test outcomes derive from the vitest report via the FR test-file mapping', async () => {
    const { buildTests } = await import(join(REPO_ROOT, 'scripts', 'dashboard', 'ci-result.mjs'));
    const vitest = {
      testResults: [
        { name: 'test/demo.test.mjs', assertionResults: [{ status: 'passed' }, { status: 'failed' }] },
        { name: 'test/other.test.mjs', assertionResults: [{ status: 'passed' }] },
      ],
    };
    const trace = {
      dashboard: {
        requirements: [
          { id: 'FR-401', tests: ['test/demo.test.mjs'] },
          { id: 'FR-402', tests: ['test/other.test.mjs'] },
          { id: 'FR-403', tests: ['test/missing.test.mjs'] }, // no result for its files: never guessed
        ],
      },
    };
    const tests = buildTests(vitest, trace);
    expect(tests).toEqual({ 'FR-401': 'failed', 'FR-402': 'passed' });
  });

  it('FR-405: no token and no report degrades to recorded:false, never a guess', () => {
    const dir = mkdtempSync(join(tmpdir(), 'ci-'));
    const out = join(dir, 'ci.json');
    const r = spawnSync('node', [join(REPO_ROOT, 'scripts', 'dashboard', 'ci-result.mjs'), '--out', out], {
      encoding: 'utf8',
      env: { ...process.env, GITHUB_TOKEN: '', GITHUB_REPOSITORY: '' },
    });
    expect(r.status, r.stderr).toBe(0);
    expect(JSON.parse(readFileSync(out, 'utf8')).recorded).toBe(false);
  });
});

describe('VAL-1419 — captured exit codes (FR-410, Kira-prime ruling 2026-12-15)', () => {
  it('FR-410: the workflow\'s captured exit codes are folded into ci.json, never discarded', () => {
    const dir = mkdtempSync(join(tmpdir(), 'ci-rc-'));
    const vitestPath = join(dir, 'v.json');
    writeFileSync(vitestPath, JSON.stringify({ testResults: [{ name: 'test/demo.test.mjs', assertionResults: [{ status: 'failed' }] }] }));
    const tracePath = join(dir, 't.json');
    writeFileSync(tracePath, JSON.stringify({ dashboard: { requirements: [{ id: 'FR-401', tests: ['test/demo.test.mjs'] }] } }));
    writeFileSync(join(dir, 'trace.rc'), '1\n');
    writeFileSync(join(dir, 'vitest.rc'), '1\n');
    const out = join(dir, 'ci.json');
    const r = spawnSync('node', [
      join(REPO_ROOT, 'scripts', 'dashboard', 'ci-result.mjs'),
      '--vitest', vitestPath, '--trace', tracePath,
      '--collector-rc', join(dir, 'trace.rc'), '--vitest-rc', join(dir, 'vitest.rc'),
      '--out', out,
    ], { encoding: 'utf8' });
    expect(r.status, r.stderr).toBe(0);
    const ci = JSON.parse(readFileSync(out, 'utf8'));
    expect(ci.rc).toEqual({ collector: 1, vitest: 1 }); // captured, in the JSON
    expect(ci.conclusion).toBe('failure');
    expect(ci.tests).toEqual({ 'FR-401': 'failed' });
  });
});

describe('VAL-1419 — the false-green fix (Kira-prime 2026-12-15)', () => {
  it('a tagged FR with NO CI record must not render proven — it reads "tested, not run yet", amber, counted in the strip', () => {
    const noCi = runGenerator({ ci: { recorded: false } });
    expect(noCi.html).not.toContain('data-status="proven"'); // the false green is gone
    expect(noCi.html).toMatch(/tested, not run yet/i);
    // amber: the not-run light carries the warn class, with its text label
    expect(noCi.html).toMatch(/td-lightwrap warn[^>]*><span class="td-light"[^>]*><\/span><span class="td-light-label">tested, not run yet/);
    // it counts separately in the strip
    expect(noCi.html).toMatch(/Not run yet/);
    expect(noCi.html).toMatch(/data-filter="notrun"/);
    // with no --ci argument at all, same honesty
    const noCiArg = runGenerator({});
    expect(noCiArg.html).not.toContain('data-status="proven"');
    expect(noCiArg.html).toMatch(/tested, not run yet/i);
    // with a recorded CI pass, it IS proven — the word means the test passed
    const passed = runGenerator({ ci: { recorded: true, runId: '1', conclusion: 'success', tests: { 'FR-401': 'passed', 'FR-403': 'passed' } } });
    expect(passed.html).toContain('data-status="proven"');
  });
});

describe('VAL-1419 — the CI path mismatch (first main run, 2026-12-15)', () => {
  it('FR-405: CI-format absolute test paths match the collector repo-relative paths', async () => {
    const { buildTests } = await import(join(REPO_ROOT, 'scripts', 'dashboard', 'ci-result.mjs'));
    // The vitest JSON reporter writes ABSOLUTE paths (verified on the first main
    // run, 49599288208: "0 FR outcomes"); the collector writes repo-relative
    // paths. The mapping must survive the difference — or never guess.
    const vitest = {
      testResults: [
        { name: '/home/runner/work/spec-driven-delivery/spec-driven-delivery/test/demo.test.mjs', assertionResults: [{ status: 'passed' }] },
        { name: '/home/runner/work/spec-driven-delivery/spec-driven-delivery/test/other.test.mjs', assertionResults: [{ status: 'failed' }] },
      ],
    };
    const trace = {
      dashboard: {
        requirements: [
          { id: 'FR-401', tests: ['test/demo.test.mjs'] },
          { id: 'FR-402', tests: ['test/other.test.mjs'] },
          { id: 'FR-403', tests: ['test/missing.test.mjs'] }, // no result: never guessed
        ],
      },
    };
    expect(buildTests(vitest, trace)).toEqual({ 'FR-401': 'passed', 'FR-402': 'failed' });
  });
});
