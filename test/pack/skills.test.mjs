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

// R: FR-312
describe('discover skill (FR-312)', () => {
  const { fm, body } = load('.claude/skills/discover/SKILL.md');

  it('is a skill named discover whose description says when to run it', () => {
    expect(fm.name).toBe('discover');
    expect(fm.description).toMatch(/interview/i);
  });

  it('points at the discovery engine CLI and does not restate the question bank', () => {
    expect(body).toContain('src/discover/cli.mjs');
    const questionLines = body.split('\n').filter((l) => /\?\s*$/.test(l.trim()));
    expect(questionLines.length).toBeLessThanOrEqual(5);
  });

  it('keeps the hand-off gate: the human writes the APPROVED marker, never the agent', () => {
    expect(body).toMatch(/APPROVED/);
    expect(body).toMatch(/human/i);
  });
});

// R: FR-313
describe('trace-check skill (FR-313)', () => {
  const { fm, body } = load('.claude/skills/trace-check/SKILL.md');
  const RULES = [
    'unapproved-spec',
    'open-clarification',
    'open-decision',
    'commit-without-task',
    'commit-task-unknown',
    'task-without-requirement',
    'requirement-without-test',
    'orphan-test',
  ];

  it('is a skill named trace-check', () => {
    expect(fm.name).toBe('trace-check');
    expect(fm.description).toMatch(/trace/i);
  });

  it('runs the trace collector over the branch range', () => {
    expect(body).toMatch(/node scripts\/trace\/collect\.mjs --base \S+ --head \S+/);
  });

  it.each(RULES)('names failure class %s with a fix in its table row', (rule) => {
    const row = body.split('\n').find((l) => l.startsWith('|') && l.includes(`\`${rule}\``));
    expect(row, rule).toBeTruthy();
    const cells = row.split('|').map((c) => c.trim()).filter(Boolean);
    expect(cells.length).toBeGreaterThanOrEqual(3);
    expect(cells[cells.length - 1].length).toBeGreaterThan(15);
  });

  it('says a flag is a question for a human, not a failure, and never has the agent write the marker', () => {
    expect(body).toMatch(/flag/i);
    expect(body).toMatch(/never write the (APPROVED )?marker|do not write the (APPROVED )?marker/i);
  });
});
