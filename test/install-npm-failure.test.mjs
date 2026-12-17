import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { rmSync, writeFileSync, readFileSync, existsSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { tmp, snapshot, standIn, install, goodFolder } from './helpers/install-fixture.mjs';

let dir;
beforeEach(() => { dir = tmp(); });
afterEach(() => { rmSync(dir, { recursive: true, force: true }); });
const SOURCE = 'github:VallarianConsulting/spec-driven-delivery';

describe('the dependency step comes first, then the kit files (spec 012 FR-1200)', () => {
  // R: FR-1200
  it('adds the tool as a dev dependency through npm with no shell, from the fixed source, before any kit file is written', async () => {
    goodFolder(dir);
    let seen = null;
    const base = standIn();
    const exec = async (cmd, args, o) => { if (args[0] === 'install') seen = readdirSync(dir).sort(); return base(cmd, args, o); };
    exec.calls = base.calls;
    const r = await install([], { cwd: dir, exec });
    expect(r.code).toBe(0);
    const call = base.calls.find((c) => c.args[0] === 'install');
    expect(call.args).toEqual(['install', '-D', SOURCE]);
    expect(call.cwd).toBe(dir);
    expect(seen).toEqual(['package.json']); // nothing but package.json existed when the dependency went in
    expect(JSON.parse(readFileSync(join(dir, 'package.json'), 'utf8')).devDependencies['@vallarian/spec-driven-delivery']).toBe(SOURCE);
    expect(existsSync(join(dir, 'spec.config.json'))).toBe(true);
    expect(existsSync(join(dir, 'scripts/spec.mjs'))).toBe(true);
  });
  // R: FR-1200
  it('does not run npm install when the dependency is already there', async () => {
    goodFolder(dir, { name: 'x', devDependencies: { '@vallarian/spec-driven-delivery': '^0.1.0' } });
    const r = await install([], { cwd: dir });
    expect(r.code).toBe(0);
    expect(r.exec.calls.some((c) => c.args[0] === 'install')).toBe(false);
    expect(r.out).toMatch(/already .*dev dependency/i);
  });
});

describe('when npm fails, the folder is as it was and the message says npm, not the tool (spec 012 FR-1206)', () => {
  // R: FR-1206
  it('with the network down: exit 1, package.json byte for byte as found, no lock file, no kit file, no node_modules made', async () => {
    goodFolder(dir);
    const before = snapshot(dir);
    const r = await install([], { cwd: dir, exec: standIn({ npmFails: 'ENOTFOUND' }) });
    expect(r.code).toBe(1);
    expect(snapshot(dir)).toEqual(before);
    expect(r.all).toMatch(/network or npm failed, not this tool/i);
  });
  // R: FR-1206
  it('restores a package-lock.json that npm changed, and removes one it made', async () => {
    goodFolder(dir);
    writeFileSync(join(dir, 'package-lock.json'), '{"lockfileVersion":3}\n');
    const before = snapshot(dir);
    const exec = standIn({ npmInstall: (args, cwd) => { writeFileSync(join(cwd, 'package-lock.json'), '{"changed":true}'); writeFileSync(join(cwd, 'package.json'), '{"changed":true}'); return { code: 1, stdout: '', stderr: 'npm error code ECONNRESET\n' }; } });
    expect((await install([], { cwd: dir, exec })).code).toBe(1);
    expect(snapshot(dir)).toEqual(before);
    rmSync(join(dir, 'package-lock.json'));
    const before2 = snapshot(dir);
    const exec2 = standIn({ npmInstall: (args, cwd) => { writeFileSync(join(cwd, 'package-lock.json'), '{"made":true}'); return { code: 1, stdout: '', stderr: 'npm error code ECONNRESET\n' }; } });
    expect((await install([], { cwd: dir, exec: exec2 })).code).toBe(1);
    expect(snapshot(dir)).toEqual(before2);
  });
  // R: FR-1206
  it('names the log line that matters, and says what was left alone and the one fix', async () => {
    goodFolder(dir);
    const r = await install([], { cwd: dir, exec: standIn({ npmFails: 'ENOTFOUND' }) });
    expect(r.err).toContain('npm error network request to https://registry.npmjs.org/x failed, reason: getaddrinfo ENOTFOUND');
    expect(r.err).toMatch(/package\.json is as you had it/);
    expect(r.err).toMatch(/no kit file was written/i);
    expect(r.err).toMatch(/Fix: check your connection or proxy/);
    expect(r.err.trim().split('\n').length).toBeLessThanOrEqual(3);
  });
  // R: FR-1206
  it('tells a full disk and a registry refusal apart from the network, each with its own fix and still on three lines', async () => {
    const cases = [
      ['npm error code ENOSPC\nnpm error nospc ENOSPC: no space left on device, write\n', /ENOSPC|no space/, /Fix: free some disk space/],
      ['npm error code E403\nnpm error 403 Forbidden - GET https://registry.npmjs.org/x\n', /403 Forbidden/, /Fix: .*registry/],
      ['npm error code EACCES\nnpm error Error: EACCES: permission denied, open \'/x/package.json\'\n', /EACCES/, /Fix: .*permission/i],
    ];
    for (const [stderr, line, fix] of cases) {
      goodFolder(dir);
      const r = await install([], { cwd: dir, exec: standIn({ npmInstall: () => ({ code: 1, stdout: '', stderr }) }) });
      expect(r.code).toBe(1);
      expect(r.err).toMatch(line);
      expect(r.err).toMatch(fix);
      expect(r.err).not.toMatch(/connection or proxy/);
      expect(r.err).toMatch(/not this tool/);
      expect(r.err.trim().split('\n').length).toBeLessThanOrEqual(3);
    }
  });
  // R: FR-1206
  it('never prints a credential that npm\'s own log carries', async () => {
    goodFolder(dir);
    const stderr = 'npm error code E401\nnpm error 401 Unauthorized - GET https://user:hunter2secret@registry.example.com/x _authToken=npm_SECRETTOKEN123\n';
    const r = await install([], { cwd: dir, exec: standIn({ npmInstall: () => ({ code: 1, stdout: '', stderr }) }) });
    expect(r.all).not.toContain('hunter2secret');
    expect(r.all).not.toContain('SECRETTOKEN123');
    expect(r.err).toMatch(/401 Unauthorized/);
  });
});
