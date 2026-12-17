// Shared by the install tests: a temp folder, a stand-in for git and npm (so no test touches the network or a real npm), and a tree snapshot.
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, readdirSync, lstatSync, readlinkSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { main } from '../../kit/install.mjs';

export const tmp = (p = 'spec-install-') => mkdtempSync(join(tmpdir(), p));

/** Every path under dir (relative), with a hash of file content or the link target, so two snapshots can be compared. */
export function snapshot(dir) {
  const out = {};
  const walk = (d, rel) => {
    for (const n of readdirSync(d).sort()) {
      const p = join(d, n); const r = rel ? `${rel}/${n}` : n; const st = lstatSync(p);
      if (st.isSymbolicLink()) out[r] = `-> ${readlinkSync(p)}`;
      else if (st.isDirectory()) { out[r] = 'dir'; walk(p, r); } else out[r] = readFileSync(p).toString('base64');
    }
  };
  walk(dir, '');
  return out;
}

/**
 * A stand-in for the programs the installer runs. `git` says whether the folder is a work tree, `npm` handles `--version` and
 * `install -D <source>`: by default it does what npm does to package.json (adds the dev dependency), `npmFails` makes it fail as a
 * network would, `npmInstall` swaps in anything else. Every call is recorded.
 */
export function standIn({ git = true, npm = true, npmFails = null, npmInstall = null, version = '10.9.0' } = {}) {
  const calls = [];
  const exec = async (cmd, args, { cwd } = {}) => {
    calls.push({ cmd, args, cwd });
    if (cmd === 'git') return git ? { code: 0, stdout: 'true\n', stderr: '' } : { code: 128, stdout: '', stderr: 'fatal: not a git repository' };
    if (/^npm/.test(cmd)) {
      if (!npm) return { code: 127, stdout: '', stderr: '', spawnError: 'ENOENT' };
      if (args[0] === '--version') return { code: 0, stdout: `${version}\n`, stderr: '' };
      if (args[0] === 'install' || args[0] === 'uninstall') {
        if (npmInstall) return npmInstall(args, cwd);
        if (npmFails) {
          // what a dead network does to npm: it can touch the files before it gives up
          mkdirSync(join(cwd, 'node_modules', '.partial'), { recursive: true });
          try { const pj = JSON.parse(readFileSync(join(cwd, 'package.json'), 'utf8')); pj.devDependencies = { ...(pj.devDependencies || {}), '@vallarian/spec-driven-delivery': 'half-written' }; writeFileSync(join(cwd, 'package.json'), JSON.stringify(pj)); } catch { /* none */ }
          return { code: 1, stdout: '', stderr: `npm error code ${npmFails}\nnpm error network request to https://registry.npmjs.org/x failed, reason: getaddrinfo ${npmFails}\nnpm error A complete log of this run can be found in: /home/x/.npm/_logs/2026-12-17-debug-0.log\n` };
        }
        const pj = JSON.parse(readFileSync(join(cwd, 'package.json'), 'utf8'));
        const key = '@vallarian/spec-driven-delivery';
        if (args[0] === 'install') { pj.devDependencies = { ...(pj.devDependencies || {}), [key]: args[args.length - 1] }; mkdirSync(join(cwd, 'node_modules', '@vallarian'), { recursive: true }); } else { delete (pj.devDependencies || {})[key]; }
        writeFileSync(join(cwd, 'package.json'), `${JSON.stringify(pj, null, 2)}\n`);
        return { code: 0, stdout: 'added 1 package\n', stderr: '' };
      }
    }
    return { code: 0, stdout: '', stderr: '' };
  };
  exec.calls = calls;
  return exec;
}

/** Run the installer with captured output. */
export async function install(argv, { cwd, exec = standIn(), nodeVersion, ...rest } = {}) {
  const lines = []; const errs = [];
  const code = await main(argv, { cwd, exec, nodeVersion, out: (s) => lines.push(s), err: (s) => errs.push(s), ...rest });
  return { code, out: lines.join('\n'), err: errs.join('\n'), all: [...lines, ...errs].join('\n'), exec };
}

/** A folder an install can succeed in: a package.json and a git work tree (the work tree is the stand-in's word). */
export function goodFolder(dir, pkg = { name: 'team-app', version: '1.0.0' }) { writeFileSync(join(dir, 'package.json'), `${JSON.stringify(pkg, null, 2)}\n`); return dir; }
