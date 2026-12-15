import { describe, it, expect } from 'vitest';
import * as fs from 'node:fs';
import { mkdtempSync, readFileSync, writeFileSync, readdirSync, symlinkSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { safeWrite } from '../src/discover/safe-write.mjs';

const tmp = () => mkdtempSync(join(tmpdir(), 'sw-'));

describe('atomic safe-write', () => {
  // R: FR-687
  it('a failure part-way through leaves the old file intact and no temp file behind', () => {
    const dir = tmp();
    writeFileSync(join(dir, 'state.json'), 'OLD');
    let n = 0;
    const io = { ...fs, writeSync: (fd, buf, ...r) => { if (++n === 2) throw new Error('disk full'); return fs.writeSync(fd, buf, 0, Math.min(4, buf.length)); } };
    expect(() => safeWrite(dir, 'state.json', 'NEW-CONTENT-LONGER-THAN-FOUR', { io })).toThrow(/disk full/);
    expect(readFileSync(join(dir, 'state.json'), 'utf8')).toBe('OLD');
    expect(readdirSync(dir)).toEqual(['state.json']);
  });

  // R: FR-687
  it('a good write replaces the file, fsyncs before the rename, and leaves one file', () => {
    const dir = tmp();
    writeFileSync(join(dir, 'a.md'), 'old');
    const order = [];
    const io = { ...fs, fsyncSync: (fd) => { order.push('fsync'); return fs.fsyncSync(fd); }, renameSync: (a, b) => { order.push('rename'); return fs.renameSync(a, b); } };
    safeWrite(dir, 'a.md', 'new text', { io });
    expect(order).toEqual(['fsync', 'rename', 'fsync']); // the last is the folder (FR-695)
    expect(readFileSync(join(dir, 'a.md'), 'utf8')).toBe('new text');
    expect(readdirSync(dir)).toEqual(['a.md']);
  });

  // R: FR-688
  it('the temp file is random-named, in the same folder, opened O_CREAT|O_EXCL|O_NOFOLLOW, and short writes are looped', () => {
    const dir = tmp();
    const seen = [];
    let written = '';
    const io = {
      ...fs,
      openSync: (p, flags, mode) => { seen.push({ p, flags }); return fs.openSync(p, flags, mode); },
      writeSync: (fd, buf, off = 0, len = buf.length - off) => { const k = fs.writeSync(fd, buf, off, Math.min(3, len)); written += buf.subarray(off, off + k).toString(); return k; },
    };
    const text = 'x'.repeat(10) + 'é-tail';
    safeWrite(dir, 'plan.md', text, { io });
    safeWrite(dir, 'plan.md', text, { io });
    const { constants: c } = fs;
    for (const s of seen.filter((x) => x.p !== dir)) {
      expect(s.p.startsWith(dir)).toBe(true);
      expect(s.p).not.toBe(join(dir, 'plan.md'));
      for (const f of [c.O_CREAT, c.O_EXCL, c.O_NOFOLLOW, c.O_WRONLY]) expect(s.flags & f).toBe(f);
    }
    const tmps = seen.filter((x) => x.p !== dir);
    expect(tmps[0].p).not.toBe(tmps[1].p);
    expect(readFileSync(join(dir, 'plan.md'), 'utf8')).toBe(text);
    expect(written).toBe(text + text);
  });

  // R: FR-689
  it('a symlink target is refused before anything is created', () => {
    const dir = tmp(); const other = tmp();
    writeFileSync(join(other, 'victim'), 'VICTIM');
    symlinkSync(join(other, 'victim'), join(dir, 'state.json'));
    expect(() => safeWrite(dir, 'state.json', 'x')).toThrow(/symlink/);
    expect(readFileSync(join(other, 'victim'), 'utf8')).toBe('VICTIM');
    expect(readdirSync(dir)).toEqual(['state.json']);
  });

  // R: FR-689
  it('unsafe names are still refused', () => {
    expect(() => safeWrite(tmp(), '../x', 'y')).toThrow(/unsafe/);
  });
});
