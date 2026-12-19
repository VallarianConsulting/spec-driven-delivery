import { describe, it, expect, afterAll } from 'vitest';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, mkdirSync, writeFileSync, copyFileSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const REPO = fileURLToPath(new URL('../..', import.meta.url));
const settings = JSON.parse(readFileSync(join(REPO, '.claude/settings.json'), 'utf8'));
const pkg = JSON.parse(readFileSync(join(REPO, 'package.json'), 'utf8'));
const made = [];
afterAll(() => made.forEach((d) => rmSync(d, { recursive: true, force: true })));

// R: FR-308
describe('settings.json registers the approval hook (FR-308)', () => {
  const entries = settings.hooks?.PreToolUse ?? [];
  const entry = entries.find((e) => (e.hooks ?? []).some((h) => /require-approved-spec\.mjs/.test(h.command)));

  it('is a PreToolUse hook matching Edit, Write, MultiEdit and NotebookEdit', () => {
    expect(entry).toBeTruthy();
    const matcher = new RegExp(`^(?:${entry.matcher})$`);
    for (const tool of ['Edit', 'Write', 'MultiEdit', 'NotebookEdit']) expect(matcher.test(tool), tool).toBe(true);
    for (const tool of ['Read', 'Bash', 'Grep']) expect(matcher.test(tool), tool).toBe(false);
    expect(entry.hooks[0].type).toBe('command');
  });

  it('the configured command, run as written, blocks an unapproved edit under src and passes an approved one', () => {
    const command = entry.hooks[0].command;
    const root = mkdtempSync(join(tmpdir(), 'settings-'));
    made.push(root);
    mkdirSync(join(root, '.claude/hooks'), { recursive: true });
    mkdirSync(join(root, 'specs/003-demo'), { recursive: true });
    mkdirSync(join(root, 'src'), { recursive: true });
    mkdirSync(join(root, '.specify'), { recursive: true });
    copyFileSync(join(REPO, '.claude/hooks/require-approved-spec.mjs'), join(root, '.claude/hooks/require-approved-spec.mjs'));
    writeFileSync(join(root, '.specify/feature.json'), JSON.stringify({ feature_directory: 'specs/003-demo' }));
    const event = JSON.stringify({ session_id: 's', cwd: root, hook_event_name: 'PreToolUse', tool_name: 'Edit', tool_input: { file_path: join(root, 'src/a.mjs'), old_string: 'a', new_string: 'b' } });
    const env = { ...process.env, CLAUDE_PROJECT_DIR: root };
    delete env.SPECIFY_FEATURE;

    writeFileSync(join(root, 'specs/003-demo/spec.md'), '# Spec\n\nStatus: DRAFT\n');
    const blocked = spawnSync('sh', ['-c', command], { input: event, env, encoding: 'utf8' });
    expect(blocked.status).toBe(0);
    expect(JSON.parse(blocked.stdout).hookSpecificOutput.permissionDecision).toBe('deny');

    writeFileSync(join(root, 'specs/003-demo/spec.md'), '# Spec\n\nStatus: APPROVED\n');
    const passed = spawnSync('sh', ['-c', command], { input: event, env, encoding: 'utf8' });
    expect(passed.status).toBe(0);
    expect(passed.stdout).toBe('');
  });
});

// R: FR-309
describe('settings.json allows the repository test command (FR-309)', () => {
  const allow = settings.permissions?.allow ?? [];

  it('allows `npm test` and `npx` + the package.json test script', () => {
    expect(pkg.scripts.test).toBeTruthy();
    expect(allow).toContain('Bash(npm test)');
    expect(allow).toContain(`Bash(npx ${pkg.scripts.test}:*)`);
  });

  it('allows only test commands: nothing that writes, pushes or deletes', () => {
    for (const rule of allow) expect(rule, rule).toMatch(/^Bash\((npm test|npx vitest run|npx sh scripts\/with-xvfb.sh vitest run)/);
  });
});

// R: FR-316
describe('settings.json registers the hook for Bash (FR-316)', () => {
  const entries = settings.hooks?.PreToolUse ?? [];
  const bashEntry = entries.find((e) => e.matcher === 'Bash');

  it('is a PreToolUse entry matching Bash and running the same command', () => {
    expect(bashEntry).toBeTruthy();
    expect(bashEntry.hooks[0].type).toBe('command');
    expect(bashEntry.hooks[0].command).toContain('require-approved-spec.mjs');
  });

  it('the configured command, run as written, blocks an unapproved Bash write into src and passes an approved one', () => {
    const command = bashEntry.hooks[0].command;
    const root = mkdtempSync(join(tmpdir(), 'settings-bash-'));
    made.push(root);
    mkdirSync(join(root, '.claude/hooks'), { recursive: true });
    mkdirSync(join(root, 'specs/003-demo'), { recursive: true });
    mkdirSync(join(root, 'src'), { recursive: true });
    mkdirSync(join(root, '.specify'), { recursive: true });
    copyFileSync(join(REPO, '.claude/hooks/require-approved-spec.mjs'), join(root, '.claude/hooks/require-approved-spec.mjs'));
    writeFileSync(join(root, '.specify/feature.json'), JSON.stringify({ feature_directory: 'specs/003-demo' }));
    const event = JSON.stringify({ session_id: 's', cwd: root, hook_event_name: 'PreToolUse', tool_name: 'Bash', tool_input: { command: 'echo x > src/a.mjs' } });
    const env = { ...process.env, CLAUDE_PROJECT_DIR: root };
    delete env.SPECIFY_FEATURE;

    writeFileSync(join(root, 'specs/003-demo/spec.md'), '# Spec\n\nStatus: DRAFT\n');
    const blocked = spawnSync('sh', ['-c', command], { input: event, env, encoding: 'utf8' });
    expect(blocked.status).toBe(0);
    expect(JSON.parse(blocked.stdout).hookSpecificOutput.permissionDecision).toBe('deny');

    writeFileSync(join(root, 'specs/003-demo/spec.md'), '# Spec\n\nStatus: APPROVED\n');
    const passed = spawnSync('sh', ['-c', command], { input: event, env, encoding: 'utf8' });
    expect(passed.status).toBe(0);
    expect(passed.stdout).toBe('');
  });
});

// R: FR-316
describe('pack README states what the Bash matcher sees (FR-316)', () => {
  it('has a Known limits section covering the Bash matcher and what still slips through', () => {
    const readme = readFileSync(join(REPO, '.claude/README.md'), 'utf8');
    const section = readme.split(/^## /m).find((s) => /^Known limits/.test(s));
    expect(section).toBeTruthy();
    expect(section).toMatch(/Bash tool/i);
    expect(section).toMatch(/obfuscat|subshell|variable/i);
  });
});
