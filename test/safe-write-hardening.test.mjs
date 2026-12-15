import { describe, it, expect } from 'vitest';
import * as fs from 'node:fs';
import { mkdtempSync, writeFileSync, readdirSync, statSync, chmodSync, utimesSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { safeWrite } from '../src/discover/safe-write.mjs';
import { loadState } from '../src/discover/store.mjs';

const tmp = () => mkdtempSync(join(tmpdir(), 'swh-'));

describe('safe-write hardening (FR-695)', () => {
  // R: FR-695
  it('keeps the target mode across the rename', () => {
    const dir = tmp();
    writeFileSync(join(dir, 'state.json'), 'old');
    chmodSync(join(dir, 'state.json'), 0o600);
    safeWrite(dir, 'state.json', 'new');
    expect(statSync(join(dir, 'state.json')).mode & 0o777).toBe(0o600);
    safeWrite(dir, 'fresh.md', 'x');
    expect(statSync(join(dir, 'fresh.md')).mode & 0o777).toBe(0o644 & ~process.umask());
  });

  // R: FR-695
  it('fsyncs the folder after the rename', () => {
    const dir = tmp();
    const order = []; const dfds = new Set();
    const io = {
      ...fs,
      openSync: (p, ...r) => { const fd = fs.openSync(p, ...r); if (p === dir) dfds.add(fd); return fd; },
      fsyncSync: (fd) => { order.push(dfds.has(fd) ? 'dir-fsync' : 'fsync'); return fs.fsyncSync(fd); },
      renameSync: (a, b) => { order.push('rename'); return fs.renameSync(a, b); },
    };
    safeWrite(dir, 'a.md', 'x', { io });
    expect(order).toEqual(['fsync', 'rename', 'dir-fsync']);
  });

  // R: FR-695
  it('loading a spec folder deletes our own stale temp files only', () => {
    const dir = tmp();
    writeFileSync(join(dir, 'state.json'), JSON.stringify({ v: 2 }));
    const old = new Date(Date.now() - 5 * 60000);
    const ours = '.state.json.0123456789abcdef.tmp';
    const fresh = '.spec.md.fedcba9876543210.tmp';
    const foreign = ['.notes.tmp', 'keep.tmp', '.state.json.nothex.tmp', '.x.0123456789abcdef.tmp.bak'];
    for (const n of [ours, fresh, ...foreign]) writeFileSync(join(dir, n), 'x');
    for (const n of [ours, ...foreign]) utimesSync(join(dir, n), old, old);
    expect(loadState(dir)).toEqual({ v: 2 });
    expect(existsSync(join(dir, ours))).toBe(false);
    expect(existsSync(join(dir, fresh))).toBe(true);
    for (const n of foreign) expect(existsSync(join(dir, n)), n).toBe(true);
    expect(readdirSync(dir).includes('state.json')).toBe(true);
  });
});
