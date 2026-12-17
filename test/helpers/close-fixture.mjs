// Fixtures for spec 008: specs in every lifecycle state, written straight to the plain files (no model).
import { mkdtempSync, mkdirSync, writeFileSync, realpathSync, utimesSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createHash } from 'node:crypto';
import { startSpec, applyAnswer } from '../../src/discover/v2.mjs';
import { saveState, createSpecDir } from '../../src/discover/store.mjs';

export const GOAL = 'Give it a product link and it drives the product, records it and delivers a finished demo video for review.';

export const tmpRoot = (p = 'lib-') => { const r = realpathSync(mkdtempSync(join(tmpdir(), p))); mkdirSync(join(r, 'specs')); return r; };

// opts: idea, mode, approved, tasks (how many plan tasks), closed ({by,name,at}), archived ({by,name,at}), ageMin (minutes since last change), answers (extra answers)
export function makeSpec(root, { idea = 'demo video pipeline', mode = 'human', approved = true, tasks = 3, closed = null, archived = null, ageMin = null, answers = {}, stakes = 'A' } = {}) {
  const { dir, name } = createSpecDir(root, idea);
  let st = startSpec({ idea, answerMode: mode, askStakes: true });
  if (stakes) st = applyAnswer(st, 'f-stakes', stakes, { by: 'human' });
  st = { ...st, answers: { ...st.answers, goal: GOAL, ...answers } };
  if (approved) st = { ...st, approved: true, approvedBy: 'Eric', approvedOn: '2026-12-17' };
  if (closed) st = { ...st, closed: { by: 'human', name: 'Eric', at: '2026-12-17T10:00:00.000Z', tickets: tasks, ...closed } };
  if (archived) st = { ...st, archived: { by: 'human', name: 'Eric', at: '2026-12-17T11:00:00.000Z', ...archived } };
  saveState(dir, st);
  if (tasks) {
    writeFileSync(join(dir, 'plan.json'), JSON.stringify({
      components: [{ id: 'web', name: 'Web' }, { id: 'worker', name: 'Worker' }],
      connections: [{ from: 'web', to: 'worker' }],
      tasks: Array.from({ length: tasks }, (_, i) => ({ id: `T-${i + 1}`, title: `Ticket number ${i + 1}`, component: i % 2 ? 'worker' : 'web', fr: [], test: `test ${i + 1} passes` })),
    }));
    writeFileSync(join(dir, 'arch.json'), JSON.stringify({ components: [{ id: 'web', label: 'Web' }, { id: 'worker', label: 'Worker' }], edges: [['web', 'worker']] }));
  }
  if (ageMin !== null) { const t = new Date(Date.now() - ageMin * 60000); utimesSync(join(dir, 'state.json'), t, t); }
  return { dir, name };
}

// Tickets created in a tracker: report/tickets.json maps each local ticket id to the tracker's id.
export function withTrackerIds(dir, n) {
  mkdirSync(join(dir, 'report'), { recursive: true });
  const created = { EPIC: 'lin-epic' };
  for (let i = 1; i <= n; i++) created[`T-${i}`] = `lin-${i}`;
  writeFileSync(join(dir, 'report', 'tickets.json'), JSON.stringify({ created }));
  return created;
}

// A hash of every file under a folder, so a test can prove nothing was touched.
export function treeHash(dir) {
  const h = createHash('sha256');
  const walk = (d, rel = '') => {
    for (const n of readdirSync(d).sort()) {
      const p = join(d, n);
      if (statSync(p).isDirectory()) walk(p, `${rel}${n}/`); else h.update(`${rel}${n}\0`).update(readFileSync(p)).update('\0');
    }
  };
  walk(dir);
  return h.digest('hex');
}
