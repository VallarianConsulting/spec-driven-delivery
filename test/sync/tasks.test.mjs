import { describe, it, expect } from 'vitest';
import { mkdtempSync, mkdirSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { parseTasks, parseRequirements, loadTasks } from '../../src/sync/tasks.mjs';

const TASKS = `# Tasks: demo

- [ ] T-001 (FR-001, FR-002) parser — src/a.mjs and the tests
- [x] T-002 (FR-003) no separator in this one
Some prose line that mentions T-009 but is not a task line.
  - nested bullet without an id
- [ ] T-003 (FR-001) ${'x'.repeat(300)}
`;

const SPEC = `---
paths:
  - src/demo/
---
# Spec

- **FR-001**: When a thing happens, the system shall do X.
- **FR-002**: While idle, the system shall do Y,
  continued on a second line.
- **FR-003**: The system shall do Z.
`;

// R: FR-201
describe('parseTasks (FR-201)', () => {
  const tasks = parseTasks(TASKS, 'specs/009-demo');

  it('produces one record per task line and ignores prose and nested bullets', () => {
    expect(tasks.map((t) => t.id)).toEqual(['T-001', 'T-002', 'T-003']);
  });

  it('carries id, title, full text, FR ids, done flag and spec dir', () => {
    expect(tasks[0]).toMatchObject({
      id: 'T-001',
      title: 'parser',
      text: 'parser — src/a.mjs and the tests',
      frs: ['FR-001', 'FR-002'],
      done: false,
      specDir: 'specs/009-demo',
    });
  });

  it('uses the whole description as title when there is no em dash, and flags [x] as done', () => {
    expect(tasks[1].title).toBe('no separator in this one');
    expect(tasks[1].done).toBe(true);
  });

  it('caps the title at 200 characters', () => {
    expect(tasks[2].title.length).toBe(200);
  });
});

// R: FR-201
describe('parseRequirements and loadTasks (FR-201)', () => {
  it('indexes FR statements from spec.md, joining wrapped lines', () => {
    const reqs = parseRequirements(SPEC);
    expect(reqs['FR-001']).toBe('When a thing happens, the system shall do X.');
    expect(reqs['FR-002']).toBe('While idle, the system shall do Y, continued on a second line.');
    expect(reqs['FR-003']).toBe('The system shall do Z.');
  });

  it('loads every specs/*/tasks.md, attaching statements and sorting by id', () => {
    const root = mkdtempSync(join(tmpdir(), 'sync-'));
    mkdirSync(join(root, 'specs/009-demo'), { recursive: true });
    mkdirSync(join(root, 'specs/010-other'), { recursive: true });
    mkdirSync(join(root, 'specs/011-notasks'), { recursive: true });
    writeFileSync(join(root, 'specs/009-demo/tasks.md'), TASKS);
    writeFileSync(join(root, 'specs/009-demo/spec.md'), SPEC);
    writeFileSync(join(root, 'specs/010-other/tasks.md'), '- [ ] T-050 (FR-900) other spec task\n');
    writeFileSync(join(root, 'specs/011-notasks/spec.md'), SPEC);
    const all = loadTasks(root);
    expect(all.map((t) => t.id)).toEqual(['T-001', 'T-002', 'T-003', 'T-050']);
    expect(all[0].statements['FR-001']).toBe('When a thing happens, the system shall do X.');
    expect(all[3].specDir).toBe('specs/010-other');
    expect(all[3].statements['FR-900']).toBeUndefined();
  });
});
