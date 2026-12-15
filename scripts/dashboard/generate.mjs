#!/usr/bin/env node
// Trace dashboard generator (spec 005, FR-401..FR-424).
//
// Pure core: generateDashboard({ trace, ci, repo, approverDisplay, now }) -> { html, warnings }.
// CLI: node scripts/dashboard/generate.mjs --json <trace.json> [--ci <ci.json>]
//        [--out <file>] [--repo <owner/name>] [--approver-display handle|role]
//
// Exit: 0 when the page is written; 2 on validation failure — a bad generation
// writes NO page (FR-408: fail closed; the last good page stands).
//
// Every value on the page is derived from the collector's JSON (spec 001 FR-017
// dashboard block) plus the optional CI result — nothing hand-typed (FR-401).
// Data minimisation (FR-417): the page renders a commit's short sha and subject
// only; the full sha appears solely inside a deep-link href when --repo is set.
//
// Status derivation (documented decision, FR-404/FR-405):
//   untested — the requirement carries no R: test tag
//   failing  — its proving test failed on the latest recorded CI run
//   blocked  — it has a test but no commit carries its task (the chain breaks
//              at the commit: nothing shows it was built)
//   proven   — its test PASSED on a recorded CI run (Kira-prime false-green
//              fix, 2026-12-15: the word means the run proves it)
//   notrun   — it has a test and a commit, but no CI record has proven it
//              ("tested, not run yet", amber; counted separately in the strip)

import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { createHash } from 'node:crypto';
import { pathToFileURL } from 'node:url';

// ---------------------------------------------------------------------------
// WCAG AA (FR-415): the dark-glass palette, with the text/background pairs the
// page actually uses. contrastRatio implements the WCAG relative-luminance ratio.
// ---------------------------------------------------------------------------
export const TEXT_PAIRS = [
  ['#e8ecf5', '#070a12'], // primary text on the page background
  ['#a9b3c9', '#070a12'], // secondary text
  ['#8fa0c4', '#070a12'], // kickers / muted labels
  ['#3fe6a0', '#070a12'], // green status text
  ['#ffb547', '#070a12'], // amber status text
  ['#7fb2ff', '#070a12'], // links
];

export function contrastRatio(fg, bg) {
  const lum = (hex) => {
    const [r, g, b] = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255)
      .map((c) => (c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4));
    return 0.2126 * r + 0.7152 * g + 0.0722 * b;
  };
  const [l1, l2] = [lum(fg), lum(bg)].sort((a, b) => b - a);
  return (l1 + 0.05) / (l2 + 0.05);
}

const esc = (s) => String(s ?? '')
  .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
  .replace(/"/g, '&quot;').replace(/'/g, '&#39;');

const shortSha = (sha) => String(sha).slice(0, 7);
const slug = (name) => String(name).toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');

// Status derivation — see the header comment. `ci` may be null / {recorded:false}.
// "proven" means the test PASSED on a recorded CI run (Kira-prime false-green
// fix, 2026-12-15): a tagged FR with commits but no CI record reads "tested,
// not run yet" — amber — and counts separately in the strip.
function statusOf(r, ci) {
  if (!r.testTag) return 'untested';
  if (ci && ci.recorded && ci.tests && ci.tests[r.id] === 'failed') return 'failing';
  if (!r.commits || r.commits.length === 0) return 'blocked';
  if (ci && ci.recorded && ci.tests && ci.tests[r.id] === 'passed') return 'proven';
  return 'notrun';
}

function ciLine(r, ci) {
  if (ci && ci.recorded && ci.tests && ci.tests[r.id]) return `CI: ${ci.tests[r.id]}`;
  if (ci && ci.recorded) return 'CI recorded — per-test outcome unavailable';
  return 'no CI run recorded'; // FR-405: degrade, never guess
}

const STATUS_LABEL = { proven: 'proven', untested: 'untested', failing: 'failing', blocked: 'blocked', notrun: 'tested, not run yet' };
const STATUS_CLASS = { proven: 'ok', untested: 'warn', failing: 'bad', blocked: 'warn', notrun: 'warn' };

// The light markup (FR-407/FR-415): every light is aria-hidden and carries a text
// label — never colour alone.
const light = (cls, label) =>
  `<span class="td-lightwrap ${cls}"><span class="td-light" aria-hidden="true"></span><span class="td-light-label">${esc(label)}</span></span>`;

// ---------------------------------------------------------------------------
// Validation (FR-408): fail closed. Returns an error string or null.
// ---------------------------------------------------------------------------
function validate(trace) {
  if (!trace || typeof trace !== 'object') return 'collector JSON is not an object';
  const d = trace.dashboard;
  if (!d || typeof d !== 'object') return 'collector JSON has no dashboard block (spec 001 FR-017) — regenerate with the current collector';
  for (const key of ['specs', 'tasks', 'testTags', 'requirements']) {
    if (!Array.isArray(d[key])) return `dashboard block is missing the "${key}" array`;
  }
  if (!d.counts || typeof d.counts !== 'object') return 'dashboard block is missing counts';
  const expected = { specs: d.specs.length, requirements: d.requirements.length, tasks: d.tasks.length, tests: d.testTags.length };
  for (const [k, want] of Object.entries(expected)) {
    if (d.counts[k] !== want) return `count mismatch: counts.${k} is ${d.counts[k]} but the derived set has ${want} — no silent wrong numbers`;
  }
  const seen = new Set();
  for (const r of d.requirements) {
    if (!/^FR-\d+$/.test(String(r.id))) return `requirement id "${r.id}" is not FR-###`;
    if (seen.has(r.id)) return `requirement ${r.id} appears twice in the derived set`;
    seen.add(r.id);
  }
  return null;
}

// ---------------------------------------------------------------------------
// The page. Fully rendered HTML: all CSS/JS inline, classes only (no style
// attributes) so the meta CSP can hash them (FR-419).
// ---------------------------------------------------------------------------
export function generateDashboard({ trace, ci = null, repo = '', approverDisplay = 'handle', now = new Date() } = {}) {
  const err = validate(trace);
  if (err) return { error: err };

  const d = trace.dashboard;
  const warnings = [];
  const asOf = now.toISOString().replace(/\.\d{3}Z$/, 'Z');
  const gateOk = trace.ok !== false && (!trace.failures || trace.failures.length === 0);
  const nFail = (trace.failures || []).length;

  // FR-422: the limits do not fail quietly.
  const bigRepo = d.counts.requirements > 500;
  const bootstrap = d.counts.specs === 0;

  const css = `
:root{color-scheme:dark}
*{box-sizing:border-box}
body{margin:0;background:#070a12;color:#e8ecf5;font-family:Inter,system-ui,-apple-system,'Segoe UI',sans-serif}
a{color:#7fb2ff}a:hover{color:#b3d1ff}
.td-wrap{max-width:1240px;margin:0 auto;padding:44px 24px 72px;display:flex;flex-direction:column;gap:22px;background:radial-gradient(900px 520px at 12% -8%,rgba(56,120,255,.20),transparent 60%),radial-gradient(760px 480px at 100% 18%,rgba(40,220,170,.12),transparent 60%)}
.td-kicker{margin:0;font-size:12px;font-weight:600;letter-spacing:.18em;text-transform:uppercase;color:#8fa0c4}
.td-title{margin:0;font-size:40px;line-height:1.05;font-weight:700;letter-spacing:-.02em}
.td-sub{margin:0;font-size:15px;color:#a9b3c9}
.td-glass{border-radius:22px;padding:26px;background:linear-gradient(180deg,rgba(255,255,255,.055),rgba(255,255,255,.02));box-shadow:inset 0 1px 0 rgba(255,255,255,.08),inset 0 0 0 1px rgba(255,255,255,.06),0 30px 60px -30px rgba(0,0,0,.7)}
.td-panel-kicker{margin:0 0 14px;font-size:13px;font-weight:600;color:#8fa0c4;letter-spacing:.06em;text-transform:uppercase}
.td-header{display:flex;flex-wrap:wrap;justify-content:space-between;align-items:flex-end;gap:18px}
.td-gate{display:flex;align-items:center;gap:12px;padding:12px 20px 12px 16px;border-radius:16px}
.td-gate.ok{background:rgba(40,220,150,.08);box-shadow:inset 0 0 0 1px rgba(60,230,160,.28)}
.td-gate.bad{background:rgba(255,107,107,.08);box-shadow:inset 0 0 0 1px rgba(255,120,120,.30)}
.td-lightwrap{position:relative;display:inline-flex;align-items:center;gap:10px}
.td-light{width:14px;height:14px;border-radius:50%;display:inline-block;flex:0 0 auto}
.td-lightwrap.ok .td-light{background:#3fe6a0;box-shadow:0 0 10px #3fe6a0}
.td-lightwrap.warn .td-light{background:#ffb547;box-shadow:0 0 10px #ffb547}
.td-lightwrap.bad .td-light{background:#ff6b6b;box-shadow:0 0 10px #ff6b6b}
.td-light-label{font-size:14px;font-weight:600;color:#e8ecf5}
.td-gate .td-light-label{font-size:15px}
.td-gate.ok .td-light-label{color:#c9f7e3}
.td-gate.bad .td-light-label{color:#ffd7d7}
.td-strip{display:flex;flex-wrap:wrap;align-items:center}
.td-stage{display:flex;flex-direction:column;align-items:center;gap:8px;width:150px;flex:0 0 auto}
.td-count{display:flex;align-items:center;justify-content:center;width:84px;height:84px;border-radius:50%;box-shadow:inset 0 0 0 1px rgba(120,170,255,.35);background:radial-gradient(circle at 35% 30%,rgba(120,170,255,.18),rgba(120,170,255,.05));font-size:30px;font-weight:700;color:#f3f6fc}
.td-stage-label{font-size:14px;font-weight:600;color:#e8ecf5}
.td-stage-sub{font-size:12px;color:#9aa6bf;text-align:center}
.td-flowline{flex:1 1 40px;min-width:40px;height:3px;margin:0 6px 56px;border-radius:3px;background-color:rgba(120,150,220,.16);background-image:linear-gradient(90deg,rgba(120,170,255,0) 0%,rgba(120,170,255,.9) 45%,rgba(120,255,200,.9) 55%,rgba(120,170,255,0) 100%);background-size:160px 3px;animation:td-flow 2.4s linear infinite}
.td-specs{display:grid;grid-template-columns:repeat(auto-fit,minmax(340px,1fr));gap:22px}
.td-specname{margin:0 0 8px;font-size:22px;font-weight:600;word-break:break-all}
.td-approval{margin:0;font-size:14px;color:#c9f7e3}
.td-unapproved{color:#ffd28f}
.td-oq{margin:6px 0 0;font-size:13px;color:#a9b3c9}
.td-gatelog ul{margin:0;padding-left:0;list-style:none;display:flex;flex-direction:column;gap:10px}
.td-gatelog li{display:flex;gap:10px;align-items:baseline;font-size:14px;color:#e8ecf5}
.td-rule{flex:0 0 auto;font-family:'JetBrains Mono',ui-monospace,monospace;font-size:12px;color:#ffd7d7;background:rgba(255,107,107,.10);box-shadow:inset 0 0 0 1px rgba(255,120,120,.25);border-radius:8px;padding:2px 8px}
.td-filterbar{display:flex;flex-wrap:wrap;gap:8px;margin:0 0 16px}
.td-filterbar button{font:inherit;font-size:13px;font-weight:600;color:#e8ecf5;background:rgba(255,255,255,.06);border:0;border-radius:10px;padding:7px 14px;cursor:pointer;box-shadow:inset 0 0 0 1px rgba(255,255,255,.10)}
.td-filterbar button:hover{background:rgba(255,255,255,.12)}
.td-grid{display:grid;grid-template-columns:repeat(auto-fit,minmax(340px,1fr));gap:22px}
.td-card{border-radius:22px;padding:24px;display:flex;flex-direction:column;gap:12px;background:linear-gradient(180deg,rgba(255,255,255,.055),rgba(255,255,255,.02));box-shadow:inset 0 1px 0 rgba(255,255,255,.08),inset 0 0 0 1px rgba(255,255,255,.06),0 30px 60px -30px rgba(0,0,0,.7)}
.td-cardhead{display:flex;align-items:center;gap:10px;flex-wrap:wrap}
.td-fr{font-family:'JetBrains Mono',ui-monospace,monospace;font-size:13px;font-weight:600;color:#b3d1ff;background:rgba(120,170,255,.10);box-shadow:inset 0 0 0 1px rgba(120,170,255,.28);border-radius:8px;padding:3px 9px}
.td-ears{margin:0;font-size:14px;line-height:1.55;color:#b7c0d4}
.td-chips{display:flex;flex-wrap:wrap;gap:8px}
.td-chip{font-family:'JetBrains Mono',ui-monospace,monospace;font-size:12px;color:#cdd6e8;background:rgba(255,255,255,.05);box-shadow:inset 0 0 0 1px rgba(255,255,255,.10);border-radius:8px;padding:3px 9px;text-decoration:none;max-width:100%;overflow-wrap:anywhere}
.td-ci{color:#c9f7e3}
.td-largenote{margin:0;border-radius:14px;padding:14px 18px;font-size:14px;font-weight:600;color:#ffd28f;background:rgba(255,181,71,.08);box-shadow:inset 0 0 0 1px rgba(255,181,71,.30)}
.td-stale{margin:0;border-radius:14px;padding:14px 18px;font-size:14px;font-weight:600;color:#ffd7d7;background:rgba(255,107,107,.08);box-shadow:inset 0 0 0 1px rgba(255,120,120,.30)}
.td-bootstrap{margin:0;font-size:16px;color:#a9b3c9}
.td-footer{display:flex;flex-direction:column;gap:8px;font-size:13px;color:#9aa6bf}
@keyframes td-flow{from{background-position:0 0}to{background-position:-160px 0}}
@keyframes td-breathe{0%,100%{opacity:.55}50%{opacity:1}}
.td-lightwrap.ok .td-light,.td-lightwrap.bad .td-light{animation:td-breathe 3.2s ease-in-out infinite}
@media (prefers-reduced-motion: reduce){.td-flowline,.td-light{animation:none}}
`;

  // FR-416: progressive status filter — plain JS, no backend; with JS off the
  // page shows everything (nothing is hidden in the markup).
  const filterJs = `(function(){var b=document.querySelectorAll('[data-filter]');var c=document.querySelectorAll('article[data-status]');if(!b.length)return;function apply(f){c.forEach(function(e){e.hidden=(f!=='all'&&e.getAttribute('data-status')!==f);});}b.forEach(function(x){x.addEventListener('click',function(){apply(x.getAttribute('data-filter'));});});apply('all');})();`;

  // FR-412: staleness — compare "as of" to the viewer's clock; after 48h say so.
  const staleJs = `(function(){var t=document.querySelector('[data-asof]');var b=document.getElementById('td-stale');if(!t||!b)return;var as=new Date(t.getAttribute('data-asof'));if(isNaN(as.getTime()))return;var days=Math.floor((Date.now()-as.getTime())/86400000);if(days>=2){b.hidden=false;b.textContent='This page is '+days+' days old.';}})();`;

  const scriptSrc = [filterJs, staleJs]
    .map((js) => `'sha256-${createHash('sha256').update(js).digest('base64')}'`)
    .join(' ');
  const styleSrc = `'sha256-${createHash('sha256').update(css).digest('base64')}'`;
  const csp = `default-src 'none'; script-src ${scriptSrc}; style-src ${styleSrc}; base-uri 'none'; form-action 'none'`;

  const head = `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta http-equiv="Content-Security-Policy" content="${csp}">
<title>Spec trace dashboard</title>
<style>${css}</style>
</head>
<body>
<div class="td-wrap">`;

  const gateLabel = gateOk ? 'Gate passing' : `Gate blocked — ${nFail} failure${nFail === 1 ? '' : 's'}`;
  const header = `
<header class="td-header">
<div>
<p class="td-kicker">Spec trace</p>
<h1 class="td-title">${esc(repo || 'this repository')}</h1>
<p class="td-sub">Every requirement, traced from approved spec to the test that proves it.</p>
</div>
<div class="td-gate ${gateOk ? 'ok' : 'bad'}">${light(gateOk ? 'ok' : 'bad', gateLabel)}</div>
</header>`;

  let body = '';

  if (bigRepo) {
    body += `\n<p class="td-largenote" role="note">large repo: pagination not built yet — ${d.counts.requirements} requirements; the card grid and gate log are bounded. See Known limits.</p>`;
    warnings.push(`large repo: ${d.counts.requirements} requirements (>500) — pagination not built yet`);
  }

  if (bootstrap) {
    // FR-409: the bootstrap state — no specs yet is a state, not a crash.
    body += `
<section class="td-glass">
<p class="td-panel-kicker">The trace, live</p>
<p class="td-bootstrap">No spec yet — the trace system has not activated. This page fills as specs land, and the daily run keeps it honest.</p>
</section>`;
  } else {
    // FR-402: the counts flow strip — derived counts, including the separate
    // "tested, not run yet" bucket (Kira-prime false-green fix, 2026-12-15).
    const notrunCount = d.requirements.filter((r) => statusOf(r, ci) === 'notrun').length;
    const stages = [
      [d.counts.specs, 'Specs', 'specs in the repo'],
      [d.counts.requirements, 'Requirements', 'requirements in EARS'],
      [d.counts.tasks, 'Tasks', 'tasks in tasks.md'],
      [d.counts.tests, 'Tests', 'test tags (R: FR-###)'],
      [notrunCount, 'Not run yet', 'tested, not proven by a CI run'],
    ];
    const stripHtml = stages
      .map(([count, label, sub], i) =>
        `${i > 0 ? '<div class="td-flowline" aria-hidden="true"></div>' : ''}` +
        `<div class="td-stage"><span class="td-count">${count}</span><span class="td-stage-label">${esc(label)}</span><span class="td-stage-sub">${esc(sub)}</span></div>`)
      .join('');
    body += `
<section class="td-glass">
<p class="td-panel-kicker">The trace, live</p>
<div class="td-strip">${stripHtml}</div>
</section>`;

    // FR-403: per-spec approval panels. FR-421: per-spec anchors.
    const panels = d.specs
      .map((s) => {
        const approval = s.approved
          ? `Approved by ${approverDisplay === 'role' ? esc(s.approverRole || 'team role') : esc(s.approver || 'unknown')} · ${esc(s.approvedAt || 'date not recorded')}${s.openQuestions ? ` · ${s.openQuestions} open question${s.openQuestions === 1 ? '' : 's'}` : ' · no open questions'}`
          : 'UNAPPROVED — handoff refused until a human writes the APPROVED marker.';
        return `<section class="td-glass td-specpanel" id="spec-${slug(s.name)}">
<p class="td-panel-kicker">Spec</p>
<h2 class="td-specname">${esc(s.name)}</h2>
<p class="td-approval${s.approved ? '' : ' td-unapproved'}">${approval}</p>
</section>`;
      })
      .join('\n');
    body += `\n<section class="td-specs">\n${panels}\n</section>`;

    // FR-404/FR-405/FR-417/FR-420/FR-421: requirement cards.
    const cards = d.requirements
      .map((r) => {
        const status = statusOf(r, ci);
        const chips = [];
        for (const t of r.tasks || []) chips.push(`<span class="td-chip">${esc(t)}</span>`);
        for (const c of r.commits || []) {
          const text = `${shortSha(c.sha)} · ${esc(c.subject)}`; // FR-417: short sha + subject only
          chips.push(repo
            ? `<a class="td-chip" href="https://github.com/${esc(repo)}/commit/${esc(c.sha)}">${text}</a>`
            : `<span class="td-chip">${text}</span>`);
        }
        for (const f of r.tests || []) chips.push(`<span class="td-chip">${esc(f)}</span>`);
        for (const url of r.issues || []) chips.push(`<a class="td-chip" href="${esc(url)}">issue</a>`);
        chips.push(`<span class="td-chip td-ci">${esc(ciLine(r, ci))}</span>`);
        return `<article class="td-card" data-status="${status}">
<div class="td-cardhead">${light(STATUS_CLASS[status], STATUS_LABEL[status])}<span class="td-fr">${esc(r.id)}</span></div>
<p class="td-ears">${esc(r.ears)}</p>
<div class="td-chips">${chips.join('')}</div>
</article>`;
      })
      .join('\n');
    const filters = ['all', 'proven', 'notrun', 'untested', 'failing', 'blocked']
      .map((f) => `<button type="button" data-filter="${f}">${f === 'all' ? 'All' : f === 'notrun' ? 'Not run yet' : f[0].toUpperCase() + f.slice(1)}</button>`)
      .join('');
    body += `
<section class="td-glass">
<p class="td-panel-kicker">Requirements — one card per requirement, every value derived</p>
<div class="td-filterbar">${filters}</div>
<div class="td-grid">
${cards}
</div>
</section>`;
  }

  // FR-406: the gate log — the RED runs and why. The blocks are the proof.
  const logItems = (trace.failures || [])
    .map((f) => `<li><span class="td-rule">${esc(f.rule)}</span><span>${esc(f.message)}</span></li>`)
    .join('');
  const ciNote = ci && ci.recorded
    ? `<li><span class="td-rule">ci</span><span>latest main CI run ${esc(String(ci.runId ?? '?'))}: ${esc(ci.conclusion ?? 'recorded')}</span></li>`
    : '';
  const flagItems = (trace.flags || [])
    .map((f) => `<li><span class="td-rule">${f.kind === 'docs' ? 'docs' : 'area'}</span><span>${f.kind === 'docs' ? `commit ${shortSha(f.commit)}: ` : `${esc(f.spec)}: `}${(f.files || []).map(esc).join(', ')}</span></li>`)
    .join('');
  body += `
<section class="td-glass td-gatelog">
<p class="td-panel-kicker">Gate log — the blocks are the proof the control is real</p>
<ul>${logItems}${ciNote}${flagItems || ''}</ul>
</section>`;

  const footer = `
<footer class="td-footer">
<p id="td-stale" class="td-stale" hidden></p>
<time data-asof="${esc(asOf)}">as of ${esc(asOf)}</time>
<p>Generated from the collector's JSON — every value derived, nothing hand-typed. The committed copy is a snapshot refreshed in normal PRs; the live view is the CI artifact or Pages.</p>
</footer>`;

  const html = `${head}${header}
${body}
${footer}
<script>${filterJs}</script>
<script>${staleJs}</script>
</div>
</body>
</html>
`;

  // FR-422: the 1 MB guard — warn and say so on the page, still write it.
  if (html.length > 1024 * 1024) {
    warnings.push(`page is ${(html.length / 1024 / 1024).toFixed(2)} MB (>1 MB) — pagination not built yet`);
  }

  return { html, warnings };
}

// ---------------------------------------------------------------------------
// CLI
// ---------------------------------------------------------------------------
function main(argv) {
  const opt = (name) => {
    const i = argv.indexOf(`--${name}`);
    return i >= 0 && argv[i + 1] ? argv[i + 1] : null;
  };
  const jsonPath = opt('json');
  if (!jsonPath) {
    console.error('usage: generate.mjs --json <trace.json> [--ci <ci.json>] [--out <file>] [--repo <owner/name>] [--approver-display handle|role]');
    return 2;
  }
  let trace;
  try {
    trace = JSON.parse(readFileSync(jsonPath, 'utf8'));
  } catch (e) {
    console.error(`generate: malformed JSON in ${jsonPath}: ${e.message} — no page written`);
    return 2;
  }
  let ci = null;
  const ciPath = opt('ci');
  if (ciPath) {
    try {
      ci = JSON.parse(readFileSync(ciPath, 'utf8'));
    } catch (e) {
      console.error(`generate: malformed CI JSON in ${ciPath}: ${e.message} — no page written`);
      return 2;
    }
  }
  const out = opt('out') || 'docs/dashboard/index.html';
  const repo = opt('repo') || process.env.GITHUB_REPOSITORY || '';
  const approverDisplay = opt('approver-display') || process.env.DASHBOARD_APPROVER_DISPLAY || 'handle';
  const { html, warnings, error } = generateDashboard({ trace, ci, repo, approverDisplay });
  if (error) {
    console.error(`generate: ${error} — no page written`);
    return 2;
  }
  for (const w of warnings) console.error(`generate: warning: ${w}`);
  mkdirSync(dirname(resolve(out)), { recursive: true });
  writeFileSync(out, html);
  console.log(`generate: wrote ${out}`);
  return 0;
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  process.exitCode = main(process.argv.slice(2));
}
