import { describe, it, expect, afterAll } from 'vitest';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, mkdirSync, writeFileSync, rmSync, readFileSync, readdirSync, existsSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const HOOK = fileURLToPath(new URL('../../.claude/hooks/require-approved-spec.mjs', import.meta.url));
const made = [];
afterAll(() => made.forEach((d) => rmSync(d, { recursive: true, force: true })));

const APPROVED = '# Spec\n\nStatus: APPROVED\nAPPROVED: Kira-prime 2026-12-15\n\n- **FR-901**: When X, the system shall Y.\n';
const DRAFT = '# Spec\n\nStatus: DRAFT\nhandoff is refused until a human writes the APPROVED marker.\n\n- **FR-901**: When X, the system shall Y.\n';

/** A throwaway repo: specs/003-demo, src/, optional feature.json, branch, decisions. */
function repo({ spec = DRAFT, decisions, featureJson = '003-demo', branch = 'main', extraSpec } = {}) {
  const root = mkdtempSync(join(tmpdir(), 'hook-'));
  made.push(root);
  mkdirSync(join(root, 'specs/003-demo'), { recursive: true });
  mkdirSync(join(root, 'specs/007-other'), { recursive: true });
  mkdirSync(join(root, 'src'), { recursive: true });
  mkdirSync(join(root, '.specify'), { recursive: true });
  mkdirSync(join(root, '.git'), { recursive: true });
  writeFileSync(join(root, 'specs/003-demo/spec.md'), spec);
  writeFileSync(join(root, 'specs/007-other/spec.md'), extraSpec ?? APPROVED);
  if (decisions) writeFileSync(join(root, 'specs/003-demo/open-decisions.md'), decisions);
  if (featureJson) writeFileSync(join(root, '.specify/feature.json'), JSON.stringify({ feature_directory: `specs/${featureJson}` }));
  writeFileSync(join(root, '.git/HEAD'), `ref: refs/heads/${branch}\n`);
  return root;
}

/** The real PreToolUse stdin shape documented for Claude Code hooks. */
const payload = (root, tool_name, tool_input) => ({
  session_id: 'sess-1',
  transcript_path: join(root, '.claude/transcript.jsonl'),
  cwd: root,
  permission_mode: 'default',
  hook_event_name: 'PreToolUse',
  tool_name,
  tool_input,
  tool_use_id: 'toolu_01',
});
const editSrc = (root, rel = 'src/app.mjs') => payload(root, 'Edit', { file_path: join(root, rel), old_string: 'a', new_string: 'b' });

function run(root, input, env = {}) {
  const e = { ...process.env, CLAUDE_PROJECT_DIR: root, ...env };
  if (!('SPECIFY_FEATURE' in env)) delete e.SPECIFY_FEATURE;
  const r = spawnSync('node', [HOOK], { input: typeof input === 'string' ? input : JSON.stringify(input), env: e, encoding: 'utf8', cwd: root });
  let json = null;
  try { json = r.stdout.trim() ? JSON.parse(r.stdout) : null; } catch { /* leave null */ }
  return { code: r.status, stdout: r.stdout, stderr: r.stderr, json };
}
const denied = (r) => r.code === 0 && r.json?.hookSpecificOutput?.permissionDecision === 'deny';
const reason = (r) => r.json.hookSpecificOutput.permissionDecisionReason;
const allowed = (r) => r.code === 0 && r.stdout === '';

// R: FR-302
describe('case 1: Edit to src with an unapproved spec is blocked (FR-302)', () => {
  it('returns a deny decision in the PreToolUse output contract, naming the spec and what is missing', () => {
    const root = repo({ spec: DRAFT });
    const r = run(root, editSrc(root));
    expect(denied(r)).toBe(true);
    expect(r.json.hookSpecificOutput.hookEventName).toBe('PreToolUse');
    expect(reason(r)).toContain('specs/003-demo/spec.md');
    expect(reason(r)).toMatch(/APPROVED/);
  });

  it('blocks Write, MultiEdit and NotebookEdit the same way', () => {
    const root = repo({ spec: DRAFT });
    for (const [tool, input] of [
      ['Write', { file_path: join(root, 'src/new.mjs'), content: 'x' }],
      ['MultiEdit', { file_path: join(root, 'src/app.mjs'), edits: [] }],
      ['NotebookEdit', { notebook_path: join(root, 'src/n.ipynb'), new_source: 'x' }],
    ]) {
      expect(denied(run(root, payload(root, tool, input))), tool).toBe(true);
    }
  });
});

// R: FR-301
describe('case 2: the same edit with an approved spec is allowed (FR-301)', () => {
  it('exits 0 with no output, leaving the normal permission flow in charge', () => {
    const root = repo({ spec: APPROVED });
    const r = run(root, editSrc(root));
    expect(allowed(r)).toBe(true);
    expect(r.stderr).toBe('');
  });

  it('also for Write to a new file under src/', () => {
    const root = repo({ spec: APPROVED });
    expect(allowed(run(root, payload(root, 'Write', { file_path: join(root, 'src/deep/new.mjs'), content: 'x' })))).toBe(true);
  });
});

// R: FR-303
describe('case 3: an edit outside src is allowed whatever the spec state (FR-303)', () => {
  it('README.md, a test, the spec itself and .claude/ are all allowed while the spec is a draft', () => {
    const root = repo({ spec: DRAFT });
    for (const rel of ['README.md', 'test/a.test.mjs', 'specs/003-demo/spec.md', '.claude/settings.json', 'docs/src-notes.md', 'srcfile.mjs']) {
      expect(allowed(run(root, editSrc(root, rel))), rel).toBe(true);
    }
  });

  it('paths are normalised first: src/../README.md is outside src, docs/../src/x is inside', () => {
    const root = repo({ spec: DRAFT });
    expect(allowed(run(root, payload(root, 'Edit', { file_path: join(root, 'src/../README.md') })))).toBe(true);
    expect(denied(run(root, payload(root, 'Edit', { file_path: join(root, 'docs/../src/x.mjs') })))).toBe(true);
  });

  it('a relative file_path resolves against the payload cwd', () => {
    const root = repo({ spec: DRAFT });
    expect(denied(run(root, payload(root, 'Edit', { file_path: 'src/app.mjs' })))).toBe(true);
    expect(allowed(run(root, payload(root, 'Edit', { file_path: 'README.md' })))).toBe(true);
  });

  it('a path outside the repository is allowed', () => {
    const root = repo({ spec: DRAFT });
    expect(allowed(run(root, payload(root, 'Edit', { file_path: '/tmp/elsewhere/src/x.mjs' })))).toBe(true);
  });

  it('a tool that is not one of the four edit tools is allowed even when it names a src path', () => {
    const root = repo({ spec: DRAFT });
    expect(allowed(run(root, payload(root, 'Read', { file_path: join(root, 'src/app.mjs') })))).toBe(true);
    expect(allowed(run(root, payload(root, 'Bash', { command: 'ls src' })))).toBe(true);
  });
});

// R: FR-304
describe('no active spec (FR-304)', () => {
  it('denies src edits and says how to set the active spec', () => {
    const root = repo({ spec: APPROVED, featureJson: null, branch: 'main' });
    const r = run(root, editSrc(root));
    expect(denied(r)).toBe(true);
    expect(reason(r)).toMatch(/no active spec/i);
    expect(reason(r)).toContain('SPECIFY_FEATURE');
    expect(reason(r)).toContain('.specify/feature.json');
  });

  it('denies when the named spec directory has no spec.md', () => {
    const root = repo({ spec: APPROVED, featureJson: '099-missing' });
    const r = run(root, editSrc(root));
    expect(denied(r)).toBe(true);
    expect(reason(r)).toContain('specs/099-missing/spec.md');
  });
});

// R: FR-305
describe('how the active spec is resolved (FR-305)', () => {
  it('SPECIFY_FEATURE beats feature.json beats the branch name', () => {
    // feature.json points at the DRAFT 003; the env var points at the APPROVED 007; the branch says 003.
    const root = repo({ spec: DRAFT, featureJson: '003-demo', branch: 'feat/003-demo' });
    expect(denied(run(root, editSrc(root)))).toBe(true);
    expect(allowed(run(root, editSrc(root), { SPECIFY_FEATURE: '007-other' }))).toBe(true);
  });

  it('feature.json beats the branch name', () => {
    const root = repo({ spec: DRAFT, featureJson: '003-demo', branch: '007-other' });
    expect(denied(run(root, editSrc(root)))).toBe(true);
  });

  it('with neither set, a NNN-slug branch maps to specs/NNN-*, with or without one prefix/', () => {
    for (const branch of ['003-demo', 'feat/003-demo']) {
      const draft = repo({ spec: DRAFT, featureJson: null, branch });
      const dr = run(draft, editSrc(draft));
      expect(denied(dr), branch).toBe(true);
      expect(reason(dr)).toContain('specs/003-demo/spec.md');
      const ok = repo({ spec: APPROVED, featureJson: null, branch });
      expect(allowed(run(ok, editSrc(ok))), branch).toBe(true);
    }
  });

  it('a branch whose number matches no specs directory, or an unnumbered branch, resolves nothing', () => {
    for (const branch of ['055-nothing-here', 'main', 'fix/typo']) {
      const root = repo({ spec: APPROVED, featureJson: null, branch });
      expect(reason(run(root, editSrc(root))), branch).toMatch(/no active spec/i);
    }
  });

  it('SPECIFY_FEATURE may be a bare directory name or a specs/ path', () => {
    const root = repo({ spec: DRAFT, featureJson: null });
    expect(allowed(run(root, editSrc(root), { SPECIFY_FEATURE: 'specs/007-other' }))).toBe(true);
    expect(allowed(run(root, editSrc(root), { SPECIFY_FEATURE: '007-other' }))).toBe(true);
  });
});

// R: FR-306
describe('what approved means (FR-306)', () => {
  it('a spec that only mentions the word APPROVED in prose is not approved', () => {
    const root = repo({ spec: '# Spec\n\nStatus: DRAFT\nThis becomes APPROVED when a human signs.\n' });
    expect(denied(run(root, editSrc(root)))).toBe(true);
  });

  it('either marker form counts: "Status: APPROVED" or "APPROVED: <who> <date>"', () => {
    for (const marker of ['Status: APPROVED', 'APPROVED: Kira-prime 2026-12-15']) {
      const root = repo({ spec: `# Spec\n\n${marker}\n` });
      expect(allowed(run(root, editSrc(root))), marker).toBe(true);
    }
  });

  it('an open [NEEDS CLARIFICATION] marker blocks even with the APPROVED marker, but a code-span mention does not', () => {
    const open = repo({ spec: `${APPROVED}\nThe retention period is [NEEDS CLARIFICATION: how long?].\n` });
    const r = run(open, editSrc(open));
    expect(denied(r)).toBe(true);
    expect(reason(r)).toMatch(/NEEDS CLARIFICATION/);
    const described = repo({ spec: `${APPROVED}\nThe marker looks like \`[NEEDS CLARIFICATION: ...]\`.\n` });
    expect(allowed(run(described, editSrc(described)))).toBe(true);
  });

  it('an open decision in open-decisions.md blocks; a decided one does not', () => {
    const open = repo({ spec: APPROVED, decisions: '- Q: retention? Owner: po. Status: open. Date: 2026-12-15\n' });
    const r = run(open, editSrc(open));
    expect(denied(r)).toBe(true);
    expect(reason(r)).toMatch(/open decision/i);
    const decided = repo({ spec: APPROVED, decisions: '- Q: retention? Owner: po. Status: decided. Date: 2026-12-15\n' });
    expect(allowed(run(decided, editSrc(decided)))).toBe(true);
  });
});

// R: FR-307
describe('a hook that cannot read its input fails closed (FR-307)', () => {
  const root = repo({ spec: APPROVED });
  it.each([
    ['not JSON', 'this is not json'],
    ['empty stdin', ''],
    ['JSON but not an object', '[1,2]'],
    ['an object without tool_name', JSON.stringify({ cwd: '/x', tool_input: {} })],
  ])('%s: exit 2 with a stderr reason and nothing on stdout', (_, input) => {
    const r = run(root, input);
    expect(r.code).toBe(2);
    expect(r.stderr).toMatch(/require-approved-spec/);
    expect(r.stdout).toBe('');
  });
});

// R: FR-315
describe('Bash writes into the protected area are blocked while the spec is unapproved (FR-315)', () => {
  const bash = (root, command) => payload(root, 'Bash', { command });

  it('denies a redirect into src/ with the reason naming the target, the spec and what is missing', () => {
    const root = repo({ spec: DRAFT });
    const r = run(root, bash(root, 'echo x > src/app.mjs'));
    expect(denied(r)).toBe(true);
    expect(r.json.hookSpecificOutput.hookEventName).toBe('PreToolUse');
    expect(reason(r)).toContain('src/app.mjs');
    expect(reason(r)).toContain('specs/003-demo/spec.md');
    expect(reason(r)).toMatch(/APPROVED/);
  });

  it('denies >>, tee, sed -i, cp, mv and dd of= the same way', () => {
    const root = repo({ spec: DRAFT });
    for (const command of [
      'echo x >> src/app.mjs',
      'cat tmp | tee src/app.mjs',
      "sed -i 's/a/b/' src/app.mjs",
      'cp /tmp/a src/a.mjs',
      'mv tmp/a src/a.mjs',
      'dd if=/dev/zero of=src/x.img bs=8 count=1',
    ]) {
      expect(denied(run(root, bash(root, command))), command).toBe(true);
    }
  });

  it('denies a chained command when any segment writes into src/', () => {
    const root = repo({ spec: DRAFT });
    expect(denied(run(root, bash(root, 'cd . && echo x > src/app.mjs && npm test')))).toBe(true);
  });

  it('allows the same writes when the spec is approved', () => {
    const root = repo({ spec: APPROVED });
    for (const command of [
      'echo x > src/app.mjs',
      "sed -i 's/a/b/' src/app.mjs",
      'cp /tmp/a src/a.mjs',
      'dd if=/dev/zero of=src/x.img bs=8 count=1',
    ]) {
      expect(allowed(run(root, bash(root, command))), command).toBe(true);
    }
  });

  it('allows writes outside the protected area, reads, and non-file redirects', () => {
    const root = repo({ spec: DRAFT });
    for (const command of [
      'echo x > README.md',
      'echo x > /tmp/elsewhere.txt',
      'npm test',
      'ls src/',
      'cat src/app.mjs',
      'grep -rn foo src/',
      'make 2>&1',
      'echo hi > /dev/null',
      'git status',
    ]) {
      expect(allowed(run(root, bash(root, command))), command).toBe(true);
    }
  });

  it('denies a src/ write when no active spec resolves, saying how to set one', () => {
    const root = repo({ spec: DRAFT, featureJson: null, branch: 'main' });
    const r = run(root, bash(root, 'echo x > src/app.mjs'));
    expect(denied(r)).toBe(true);
    expect(reason(r)).toMatch(/SPECIFY_FEATURE|feature\.json|NNN-slug/);
  });

  it("denies a write into the active spec's own declared paths while it is unapproved", () => {
    const spec = '---\npaths:\n  - docs/\n---\n# Spec\n\nStatus: DRAFT\nhandoff refused until APPROVED.\n';
    const root = repo({ spec });
    const r = run(root, bash(root, 'echo x > docs/a.md'));
    expect(denied(r)).toBe(true);
    expect(reason(r)).toContain('docs/a.md');
  });
});

// ---- Specs 012 (install and guide) and 013 (dashboard sign-in): the order of delivery and the approval gate (FR-1227, FR-1277) ----
// R: FR-1227
// R: FR-1277
// R: FR-1310
// R: FR-1408
const REPO_ROOT = join(dirname(HOOK), '..', '..');
const SPECS = [
  {
    name: 'specs/012-install-and-guide', fr: 'FR-12', lastFr: 1227, firstFr: 1200, id: 'FR-1227', lead: 'T-1200',
    lanes: ['Lane 0: this spec', 'Lane A: the checks', 'Lane B: the install', 'Lane C: doctor and uninstall', 'Lane D: the guide', 'Lane E: acceptance'],
    tasks: ['T-1200', 'T-1201', 'T-1202', 'T-1203', 'T-1210', 'T-1211', 'T-1212', 'T-1213', 'T-1214', 'T-1220', 'T-1221', 'T-1222', 'T-1230', 'T-1231', 'T-1232', 'T-1233', 'T-1240'],
  },
  {
    name: 'specs/013-dashboard-sign-in', fr: 'FR-12', lastFr: 1285, firstFr: 1250, id: 'FR-1277', lead: 'T-1250',
    lanes: ['Lane 0: this spec', 'Lane A: state files and the door', 'Lane B: the list and sessions', 'Lane C: sign in with GitHub', 'Lane D: the operator', 'Lane E: the page, settings, documents, acceptance', 'Lane F: sign in by the web redirect (amended 2026-12-19)'],
    tasks: ['T-1250', 'T-1251', 'T-1252', 'T-1253', 'T-1254', 'T-1255', 'T-1256', 'T-1257', 'T-1258', 'T-1259', 'T-1260', 'T-1261', 'T-1262', 'T-1263', 'T-1264', 'T-1265', 'T-1266', 'T-1267', 'T-1273'],
  },
  {
    name: 'specs/014-model-key-from-dashboard', fr: 'FR-13', lastFr: 1310, firstFr: 1300, id: 'FR-1310', lead: 'T-1300',
    lanes: ['Lane 0: this spec', 'Lane A: the store', 'Lane B: using the key', 'Lane C: the dashboard', 'Lane D: the page', 'Lane E: no secrets, and the documents'],
    tasks: ['T-1300', 'T-1301', 'T-1302', 'T-1303', 'T-1304', 'T-1305', 'T-1306', 'T-1307', 'T-1308'],
  },
  {
    name: 'specs/015-front-end-level', go: /Eric's delegation/, fr: 'FR-14', lastFr: 1408, firstFr: 1400, id: 'FR-1408', lead: 'T-1400',
    lanes: ['Lane 0: this spec', 'Lane A: the checklist', 'Lane B: the suggestion', 'Lane C: the plan and the stack round', 'Lane D: the tickets', 'Lane E: the drafting prompt', 'Lane F: the documents'],
    tasks: ['T-1400', 'T-1401', 'T-1402', 'T-1403', 'T-1404', 'T-1405', 'T-1406', 'T-1407', 'T-1408'],
  },
];
const readRepo = (p) => readFileSync(join(REPO_ROOT, p), 'utf8');
const testFiles = (dir = join(REPO_ROOT, 'test')) => readdirSync(dir).flatMap((n) => { const p = join(dir, n); return n === 'fixtures' ? [] : statSync(p).isDirectory() ? testFiles(p) : /\.test\.mjs$/.test(n) ? [p] : []; });
const frontPaths = (spec) => [...(/^---\n([\s\S]*?)\n---/.exec(spec)?.[1] || '').matchAll(/^\s*-\s+(\S+)\s*$/gm)].map((m) => m[1]);

for (const S of SPECS) {
  const spec = readRepo(`${S.name}/spec.md`);
  const tasks = readRepo(`${S.name}/tasks.md`);
  describe(`${S.name}: the order of delivery (${S.id})`, () => {
    it('lists the lanes in the order the spec asks for', () => {
      expect([...tasks.matchAll(/^## (.+)$/gm)].map((m) => m[1])).toEqual(S.lanes);
    });
    it('puts the tasks in that order, so none depends on a later one', () => {
      const ids = [...tasks.matchAll(/^- \[[ x]\] (T-\d+) /gm)].map((m) => m[1]);
      expect(ids).toEqual(S.tasks);
    });
    it('gives every task the test file that proves it, and that file carries a tag for each requirement the task lists', () => {
      for (const id of S.tasks) {
        const line = tasks.split('\n').find((l) => l.includes(`${id} (`));
        const frs = [...new Set(line.match(/FR-\d+/g))];
        const files = [...line.matchAll(/test\/[\w./-]+\.test\.mjs/g)].map((m) => m[0]);
        expect(frs.length, id).toBeGreaterThan(0);
        expect(files.length, id).toBeGreaterThan(0);
        for (const f of files) expect(existsSync(join(REPO_ROOT, f)), `${id}: ${f} exists`).toBe(true);
        const tagged = files.map(readRepo).join('\n');
        for (const fr of frs) expect(tagged, `${id} ${fr}`).toMatch(new RegExp(`R:\\s*${fr}\\b`));
      }
    });
    it('has a task for every requirement, and a test tag for every requirement (what the trace check asks)', () => {
      const frs = [...new Set([...spec.matchAll(/^- \*\*(FR-\d+)\*\*:/gm)].map((m) => m[1]))];
      expect(frs).toHaveLength(S.lastFr - S.firstFr + 1);
      const all = testFiles().map((f) => readFileSync(f, 'utf8')).join('\n');
      for (const fr of frs) { expect(tasks, `${fr} has a task`).toContain(fr); expect(all, `${fr} has a test`).toMatch(new RegExp(`R:\\s*${fr}\\b`)); }
    });
  });

  describe(`${S.name}: no file under its paths changes until the APPROVED line is written (${S.id})`, () => {
    const paths = frontPaths(spec);
    const hookRepo = (specText) => {
      const root = mkdtempSync(join(tmpdir(), 'hook-delivery-'));
      made.push(root);
      const slug = S.name.split('/')[1];
      for (const d of [S.name, 'src/dashboard', 'src/auth', 'src/config', 'src/discover', 'kit', 'docs', '.specify', '.git']) mkdirSync(join(root, d), { recursive: true });
      writeFileSync(join(root, S.name, 'spec.md'), specText);
      writeFileSync(join(root, '.specify/feature.json'), JSON.stringify({ feature_directory: S.name }));
      writeFileSync(join(root, '.git/HEAD'), `ref: refs/heads/${slug}\n`);
      return root;
    };
    // This spec's own text, with the approval taken away (a draft) and as it stands (approved).
    const DRAFT_TEXT = spec.replace(/^Status: APPROVED$/m, 'Status: DRAFT\nhandoff is refused until a human writes the APPROVED marker.').replace(/^APPROVED:.*$/m, '');
    const bash = (root, rel) => payload(root, 'Bash', { command: `echo changed > ${rel}` });
    const writable = paths.map((p) => (p.endsWith('/') ? `${p}x-written-by-the-test.txt` : p));

    it('declares paths, and its own text is a draft once the approval is taken away', () => {
      expect(paths.length).toBeGreaterThan(3);
      expect(DRAFT_TEXT).toMatch(/^Status: DRAFT$/m);
      expect(DRAFT_TEXT).not.toMatch(/^APPROVED:/m);
    });
    it('refuses an Edit under src/ and a shell write into every path the spec declares while it is a draft', () => {
      const root = hookRepo(DRAFT_TEXT);
      for (const f of writable.filter((x) => x.startsWith('src/'))) {
        // an Edit is judged by the top-level src/ (spec 004 FR-301..303)
        expect(denied(run(root, payload(root, 'Edit', { file_path: join(root, f), old_string: 'a', new_string: 'b' }))), `Edit ${f}`).toBe(true);
      }
      for (const f of writable) expect(denied(run(root, bash(root, f))), `bash > ${f}`).toBe(true);
    });
    it('lets the same writes through once the spec carries its APPROVED line', () => {
      const root = hookRepo(spec);
      for (const f of writable.filter((x) => x.startsWith('src/'))) expect(denied(run(root, payload(root, 'Edit', { file_path: join(root, f), old_string: 'a', new_string: 'b' }))), `Edit ${f}`).toBe(false);
      for (const f of writable) expect(denied(run(root, bash(root, f))), `bash > ${f}`).toBe(false);
    });
    it('this spec carries an APPROVED line that names who approved it, when, and the go it rests on', () => {
      expect(spec).toMatch(/^Status: APPROVED$/m);
      const line = /^APPROVED: (.+)$/m.exec(spec)?.[1] || '';
      expect(line).toMatch(/\d{4}-\d{2}-\d{2}/);
      expect(line).toMatch(/Kira-prime \(product owner\)/);
      expect(line).toMatch(S.go || /Eric's (go|request)/);
      expect(spec).not.toMatch(/\[NEEDS CLARIFICATION/);
    });
  });
}
