import { describe, it, expect, afterAll } from 'vitest';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, existsSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const REPO = join(dirname(fileURLToPath(import.meta.url)), '..');
const read = (p) => readFileSync(join(REPO, p), 'utf8');
const HOOK = join(REPO, '.claude', 'hooks', 'require-approved-spec.mjs');
const made = [];
afterAll(() => made.forEach((d) => rmSync(d, { recursive: true, force: true })));

// FR-970: the delivery goes in the order settings, stored connections, Linear, GitHub, operator path, acceptance; each task is proven
// red first (it names the test file that proves it); and no file under the spec's paths changes until a person writes the APPROVED
// line, which the approval hook of spec 004 already enforces.
describe('the order of delivery (FR-970)', () => {
  const tasks = read('specs/009-connectors/tasks.md');
  const lanes = [...tasks.matchAll(/^## (.+)$/gm)].map((m) => m[1]);
  const lineOf = (id) => tasks.split('\n').find((l) => l.includes(`${id} (`));
  const order = (...ids) => ids.map((id) => tasks.indexOf(`${id} (`));

  it('lists the lanes in order: this spec, settings, stored connections, Linear, GitHub, the operator path and acceptance', () => {
    expect(lanes).toEqual(['Lane 0: this spec', 'Lane A: the settings file', 'Lane B: stored connections', 'Lane C: Linear', 'Lane D: GitHub', 'Lane E: the operator\'s way in, and acceptance']);
  });

  it('puts the tasks in that order, so none depends on a later one', () => {
    const ids = ['T-900', 'T-901', 'T-902', 'T-903', 'T-904', 'T-905', 'T-910', 'T-911', 'T-920', 'T-921', 'T-922', 'T-923', 'T-930', 'T-931', 'T-932', 'T-933', 'T-940', 'T-941', 'T-942'];
    const at = order(...ids);
    expect(at.every((x) => x >= 0)).toBe(true);
    expect([...at].sort((a, b) => a - b)).toEqual(at);
  });

  it('gives every task the test file that proves it, and that file carries a tag for each requirement the task names', () => {
    const ids = [...tasks.matchAll(/^- \[[ x]\] (T-9\d\d) /gm)].map((m) => m[1]).filter((id) => id !== 'T-900');
    expect(ids).toHaveLength(18);
    for (const id of ids) {
      const line = lineOf(id);
      const frs = [...new Set(line.match(/FR-9\d\d/g))];
      const files = [...line.matchAll(/test\/[\w./-]+\.test\.mjs/g)].map((m) => m[0]);
      expect(frs.length, id).toBeGreaterThan(0);
      expect(files.length, id).toBeGreaterThan(0);
      for (const f of files) expect(existsSync(join(REPO, f)), `${id}: ${f} exists`).toBe(true);
      // the requirement ids of a task are tagged somewhere in the tests the task names
      const tagged = files.map((f) => read(f)).join('\n');
      for (const fr of frs) if (fr !== 'FR-970') expect(tagged, `${id} ${fr}`).toMatch(new RegExp(`R:\\s*${fr}\\b`));
    }
  });

  it('every requirement of the spec is tagged by at least one test (what the trace check asks)', () => {
    const spec = read('specs/009-connectors/spec.md');
    const frs = [...new Set([...spec.matchAll(/^- \*\*(FR-9\d\d)\*\*:/gm)].map((m) => m[1]))];
    expect(frs).toHaveLength(47);
    const all = ['config-schema', 'config-errors', 'model-roles', 'model-roles-budget', 'config-check', 'connectors-store', 'connectors-surface', 'connectors-linear-oauth', 'connectors-linear-pick', 'connectors-linear-push', 'connectors-linear-revoke',
      'connectors-github-oauth', 'connectors-github-evidence', 'connectors-github-lifecycle', 'connectors-link', 'connectors-operator', 'connectors-acceptance', 'config-default-model', 'connectors-delivery'].map((n) => read(`test/${n}.test.mjs`)).join('\n');
    for (const fr of frs) expect(all, fr).toMatch(new RegExp(`R:\\s*${fr}\\b`));
  });
});

describe('no file under the spec\'s paths changes until a person writes the APPROVED line (FR-970)', () => {
  const hookRepo = (specText) => {
    const root = mkdtempSync(join(tmpdir(), 'hook009-'));
    made.push(root);
    for (const d of ['specs/009-connectors', 'src/connectors', 'src/config', 'src/discover', 'kit', '.specify', '.git']) mkdirSync(join(root, d), { recursive: true });
    writeFileSync(join(root, 'specs/009-connectors/spec.md'), specText);
    writeFileSync(join(root, '.specify/feature.json'), JSON.stringify({ feature_directory: 'specs/009-connectors' }));
    writeFileSync(join(root, '.git/HEAD'), 'ref: refs/heads/spec/009-connectors\n');
    return root;
  };
  const run = (root, tool_name, tool_input) => {
    const input = { session_id: 's', transcript_path: join(root, 't.jsonl'), cwd: root, permission_mode: 'default', hook_event_name: 'PreToolUse', tool_name, tool_input, tool_use_id: 'u' };
    const env = { ...process.env, CLAUDE_PROJECT_DIR: root }; delete env.SPECIFY_FEATURE;
    const r = spawnSync('node', [HOOK], { input: JSON.stringify(input), env, encoding: 'utf8', cwd: root });
    return { code: r.status, deny: r.stdout.trim() ? JSON.parse(r.stdout)?.hookSpecificOutput?.permissionDecision === 'deny' : false, stdout: r.stdout };
  };
  // An Edit or Write is judged by the top-level src/ (spec 004 FR-301..303); a Bash write also by the paths the spec declares (FR-315).
  const edit = (root, rel) => run(root, 'Edit', { file_path: join(root, rel), old_string: 'a', new_string: 'b' });
  const bashWrite = (root, rel) => run(root, 'Bash', { command: `echo changed > ${rel}` });
  const DRAFT = '---\npaths:\n  - src/connectors/\n  - src/config/\n  - kit/\n---\n# Spec\n\nStatus: DRAFT\nhandoff is refused until a human writes the APPROVED marker.\n\n- **FR-900**: The system shall x.\n';
  const APPROVED = DRAFT.replace('Status: DRAFT\nhandoff is refused until a human writes the APPROVED marker.', 'Status: APPROVED\nAPPROVED: Eric Newbury 2026-12-17 ("Yes to everything.")');

  it('refuses an edit under src/ (connectors, config, discover) while the spec is a draft, and a shell write into any path the spec declares, kit/ included', () => {
    const root = hookRepo(DRAFT);
    for (const f of ['src/connectors/store.mjs', 'src/config/definition.mjs', 'src/discover/tickets.mjs']) expect(edit(root, f).deny, f).toBe(true);
    for (const f of ['src/connectors/store.mjs', 'kit/init.mjs', 'src/config/definition.mjs']) expect(bashWrite(root, f).deny, `bash > ${f}`).toBe(true);
  });
  it('lets the same writes through once a person has written the APPROVED line', () => {
    const root = hookRepo(APPROVED);
    for (const f of ['src/connectors/store.mjs', 'src/config/definition.mjs']) expect(edit(root, f).deny, f).toBe(false);
    for (const f of ['src/connectors/store.mjs', 'kit/init.mjs']) expect(bashWrite(root, f).deny, `bash > ${f}`).toBe(false);
  });
  it('this spec carries a person\'s APPROVED line, not a machine\'s', () => {
    const spec = read('specs/009-connectors/spec.md');
    expect(spec).toMatch(/^Status: APPROVED$/m);
    expect(spec).toMatch(/^APPROVED: Eric Newbury 2026-12-17/m);
    expect(spec).not.toMatch(/^APPROVED:.*(Claude|Kira|agent)/mi);
  });
});

// R: FR-970
