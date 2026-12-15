import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const load = (rel) => {
  const text = readFileSync(fileURLToPath(new URL(`../../${rel}`, import.meta.url)), 'utf8');
  const m = text.match(/^---\n([\s\S]*?)\n---\n([\s\S]*)$/);
  expect(m, `${rel} has YAML frontmatter`).toBeTruthy();
  const fm = {};
  for (const line of m[1].split('\n')) {
    const kv = line.match(/^([\w-]+):\s*(.*)$/);
    if (kv) fm[kv[1]] = kv[2].replace(/^"(.*)"$/, '$1');
  }
  return { fm, body: m[2] };
};
const tools = (fm) => fm.tools.split(',').map((t) => t.trim());
const WRITERS = ['Edit', 'Write', 'MultiEdit', 'NotebookEdit'];

// R: FR-310
describe('spec-compliance subagent (FR-310)', () => {
  const { fm, body } = load('.claude/agents/spec-compliance.md');

  it('is named for its file, says when to use it, and has no file-writing tool', () => {
    expect(fm.name).toBe('spec-compliance');
    expect(fm.description.length).toBeGreaterThan(40);
    for (const w of WRITERS) expect(tools(fm), w).not.toContain(w);
    expect(tools(fm)).toEqual(expect.arrayContaining(['Read', 'Grep', 'Glob']));
  });

  it('tells the agent to resolve the active spec and refuse an unapproved one', () => {
    expect(body).toMatch(/SPECIFY_FEATURE/);
    expect(body).toMatch(/\.specify\/feature\.json/);
    expect(body).toMatch(/refuse/i);
    expect(body).toMatch(/Status: APPROVED/);
  });

  it('reports per FR id whether the diff implements it and a tagged test proves it', () => {
    expect(body).toMatch(/FR-###/);
    expect(body).toMatch(/R: FR-###/);
    expect(body).toMatch(/Task: T-###/);
    expect(body).toMatch(/\bPASS\b/);
    expect(body).toMatch(/\bFAIL\b/);
    expect(body).toMatch(/file:line/);
  });
});

// R: FR-311
describe('reviewer subagent (FR-311)', () => {
  const { fm, body } = load('.claude/agents/reviewer.md');

  it('is named for its file and has no file-writing tool', () => {
    expect(fm.name).toBe('reviewer');
    expect(fm.description.length).toBeGreaterThan(40);
    for (const w of WRITERS) expect(tools(fm), w).not.toContain(w);
  });

  it('checks the constitution gates: tests first, no stubs or skips, trailers, secrets', () => {
    expect(body).toMatch(/tests? (written )?first|test-first/i);
    expect(body).toMatch(/stub/i);
    expect(body).toMatch(/\.skip|xfail|skip/i);
    expect(body).toMatch(/Task: T-###/);
    expect(body).toMatch(/secret/i);
  });

  it('orders findings by severity with file:line and does not edit', () => {
    expect(body).toMatch(/file:line/);
    expect(body).toMatch(/critical/i);
    expect(body).toMatch(/do not (edit|fix|modify)|never (edit|fix|modify)|read-only/i);
  });
});
