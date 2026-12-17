// Spec 012 FR-1202..FR-1205: the checks the install runs before it writes anything, and `spec doctor` runs again later.
// Every check is a small function that READS and never writes, takes what it looks at as arguments (so a test can stand in
// for Node, git and npm), and answers { id, ok, ... }. The messages are DATA, written once below, so a test can walk every
// one and assert FR-1205: three parts (what was found, why it stops the install, the one fix), at most three lines, and no
// stack trace.
import { readFileSync, existsSync, lstatSync, accessSync, constants as fsc } from 'node:fs';
import { execFile } from 'node:child_process';
import { dirname, join, resolve } from 'node:path';
import { createHash } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { jsonErrorAt } from '../src/config/load.mjs';
import { escapes } from './guard.mjs';
import { MANIFEST, readManifest } from './manifest.mjs';

const HERE = dirname(fileURLToPath(import.meta.url));
export const OWN_PACKAGE = JSON.parse(readFileSync(join(HERE, '..', 'package.json'), 'utf8'));
/** The Node the tool needs, read from the package the installer runs from, so the check and the package can never disagree. */
export const ENGINES_NODE = (OWN_PACKAGE.engines && OWN_PACKAGE.engines.node) || '>=20';
export const minMajor = (range) => { const m = /(\d+)/.exec(range); return m ? Number(m[1]) : 0; };

export const CHECK_ORDER = ['node', 'git', 'npm', 'writable', 'package.json', 'links', 'config'];

// found / why / fix per check, as functions of what the check saw. `risk` is what could break when a person skips the check (FR-1213).
export const MESSAGES = {
  node: ({ found, needs }) => ({
    found: `This is Node ${found}; the tool needs Node ${needs}.`,
    why: 'An older Node lacks features the tool uses, and the install would fail later with an error from inside it.',
    fix: 'Fix: install the current long-term release from nodejs.org (or run `nvm install --lts`), then run this command again.',
    risk: 'the tool may fail with errors from inside it',
  }),
  git: ({ found }) => ({
    found: found || 'This folder is not inside a git repository.',
    why: 'The tool keeps its work in git: the trace check and `spec tickets` both need a repository. Making one is your choice, so the installer will not run `git init` for you.',
    fix: 'Fix: run `git init` in this folder (or open the folder of your repository), then run this command again.',
    risk: 'the trace workflow and `spec tickets` need a git repository and will not work without one',
  }),
  'git-missing': () => ({
    found: 'git did not run: it is not installed, or not on your PATH.',
    why: 'The tool needs git to tell whether this folder is a repository.',
    fix: 'Fix: install git from git-scm.com, then run this command again.',
    risk: 'the trace workflow and `spec tickets` need git',
  }),
  npm: ({ found }) => ({
    found: found || 'npm did not run.',
    why: 'The install adds the tool to your project with npm.',
    fix: 'Fix: install Node from nodejs.org, which brings npm, then run this command again.',
    risk: 'the dependency step will fail',
  }),
  writable: ({ dir }) => ({
    found: `The folder ${dir} cannot be written to.`,
    why: 'The install writes its files here.',
    fix: `Fix: make the folder writable (for example \`chmod u+w ${dir}\`) or run this command in a folder you own.`,
    risk: 'every write will fail',
  }),
  'package-incomplete': ({ file }) => ({
    found: `This copy of the tool is missing ${file}.`,
    why: 'The install copies that file into your project, and a copy with a file missing is a damaged download.',
    fix: 'Fix: run the install command again to fetch a fresh copy.',
    risk: 'none',
  }),
  'manifest-none': () => ({
    found: `There is no ${MANIFEST} in this folder: nothing records what an install wrote here.`,
    why: 'Without the record, doctor cannot tell whether the kit files are still in place, and `spec uninstall` cannot tell your files from the installer\'s.',
    fix: 'Fix: run the install command again (it keeps every file you changed and writes the record).',
    risk: 'none',
  }),
  'manifest-bad': ({ found }) => ({
    found,
    why: 'The record is what doctor and `spec uninstall` work from.',
    fix: 'Fix: move that file aside and run the install command again (it keeps every file you changed).',
    risk: 'none',
  }),
  'file-missing': ({ path }) => ({
    found: `${path} is missing: the install wrote it and it is no longer there.`,
    why: 'The tool or its guide may point at it.',
    fix: 'Fix: run the install command again (it writes the missing file and keeps every file you changed).',
    risk: 'none',
  }),
  'package.json-missing': () => ({
    found: 'There is no package.json in this folder.',
    why: 'The tool is added to your project as a dependency, and the installer will not create your package.json for you.',
    fix: 'Fix: run `npm init -y`, then run this command again.',
    risk: 'npm will create a package.json of its own',
  }),
  'package.json-invalid': ({ at }) => ({
    found: `package.json is not valid JSON (${at}).`,
    why: 'npm cannot add a dependency to a file it cannot read, and the installer will not guess.',
    fix: 'Fix: correct package.json at that place (or move it aside and run `npm init -y`), then run this command again.',
    risk: 'npm will refuse to add the dependency',
  }),
  links: ({ file, link }) => ({
    found: `${file} ${file === link ? 'is' : 'sits under'} a symbolic link${file === link ? '' : ` (${link})`}.`,
    why: 'The install never writes through a link, because it could write outside this folder.',
    fix: `Fix: replace ${link} with a real file or folder, or run this command in another folder.`,
    risk: 'that file is not written',
  }),
  config: ({ at }) => ({
    found: `spec.config.json is not valid JSON (${at}).`,
    why: 'The install keeps your settings file as it is, and every spec command stops on one it cannot read.',
    fix: 'Fix: correct that line of spec.config.json (or move the file aside), then run this command again.',
    risk: 'every spec command will stop until the file is corrected',
  }),
};

/** A failure as the person sees it: at most three lines, found / why / fix. */
export const formatFailure = (r) => `FAIL ${r.id}: ${r.found}\n     ${r.why}\n     ${r.fix}`;
export const formatCheck = (r) => (r.ok ? `ok   ${r.id}: ${r.found}` : formatFailure(r));
const fail = (id, key, args) => { const m = MESSAGES[key](args); return { id, ok: false, key, ...m }; };
const pass = (id, found) => ({ id, ok: true, found });

/** Run a program with no shell. Never throws: { code, stdout, stderr }; code 127 when it could not start. */
export const defaultExec = (cmd, args, { cwd } = {}) => new Promise((res) => {
  execFile(cmd, args, { cwd, maxBuffer: 16 << 20, timeout: 10 * 60 * 1000 }, (e, stdout, stderr) => {
    res({ code: e ? (typeof e.code === 'number' ? e.code : 127) : 0, stdout: String(stdout || ''), stderr: String(stderr || ''), spawnError: e && typeof e.code !== 'number' ? e.code || 'ERR' : null });
  });
});
const NPM = process.platform === 'win32' ? 'npm.cmd' : 'npm';
export const npmCommand = () => NPM;

export function checkNode({ nodeVersion = process.versions.node, engines = ENGINES_NODE } = {}) {
  const need = minMajor(engines);
  const have = Number(String(nodeVersion).split('.')[0]);
  return have >= need ? pass('node', `${nodeVersion} (needs ${engines})`) : fail('node', 'node', { found: nodeVersion, needs: engines });
}

export async function checkGit({ cwd, exec = defaultExec }) {
  const r = await exec('git', ['rev-parse', '--is-inside-work-tree'], { cwd });
  if (r.code === 127) return fail('git', 'git-missing', {});
  return r.code === 0 && r.stdout.trim() === 'true' ? pass('git', 'inside a git work tree') : fail('git', 'git', {});
}

export async function checkNpm({ cwd, exec = defaultExec }) {
  const r = await exec(NPM, ['--version'], { cwd });
  return r.code === 0 ? pass('npm', `npm ${r.stdout.trim()}`) : fail('npm', 'npm', { found: r.code === 127 ? 'npm did not run: it is not installed, or not on your PATH.' : `npm --version failed (exit ${r.code}).` });
}

export function checkWritable({ cwd, canWrite = (d) => accessSync(d, fsc.W_OK) }) {
  try { canWrite(cwd); return pass('writable', 'the folder is writable'); } catch { return fail('writable', 'writable', { dir: cwd }); }
}

export function checkPackageJson({ cwd }) {
  const p = join(cwd, 'package.json');
  if (!existsSync(p)) return fail('package.json', 'package.json-missing', {});
  try { JSON.parse(readFileSync(p, 'utf8')); return pass('package.json', 'found and valid'); } catch (e) {
    const text = (() => { try { return readFileSync(p, 'utf8'); } catch { return ''; } })();
    const at = jsonErrorAt(text);
    return fail('package.json', 'package.json-invalid', { at: `line ${at.line}, column ${at.column}` });
  }
}

/** Every file the install would write: none may be a symbolic link or sit under a linked directory, and none may resolve outside the folder. */
export function checkLinks({ cwd, dests }) {
  for (const dest of dests) {
    const parts = dest.split('/');
    let cur = cwd;
    for (let i = 0; i < parts.length; i++) {
      cur = join(cur, parts[i]);
      let st; try { st = lstatSync(cur); } catch { break; }
      if (st.isSymbolicLink()) return fail('links', 'links', { file: dest, link: parts.slice(0, i + 1).join('/') });
    }
    if (escapes(cwd, dirname(resolve(cwd, dest)))) return fail('links', 'links', { file: dest, link: dirname(dest) });
  }
  return pass('links', `no kit file is a link (${dests.length} checked)`);
}

export function checkConfig({ cwd }) {
  const p = join(cwd, 'spec.config.json');
  if (!existsSync(p)) return pass('config', 'no spec.config.json yet');
  let text;
  try { text = readFileSync(p, 'utf8'); } catch { return fail('config', 'config', { at: 'it cannot be read' }); }
  try { JSON.parse(text); return pass('config', 'spec.config.json is valid JSON'); } catch {
    const at = jsonErrorAt(text);
    return fail('config', 'config', { at: `line ${at.line}, column ${at.column}: ${at.reason}` });
  }
}

/** All of FR-1202..FR-1204, in the order of CHECK_ORDER. They all run; none stops the others. */
export async function runChecks({ cwd, dests, nodeVersion, engines, exec = defaultExec, canWrite } = {}) {
  const results = [
    checkNode({ nodeVersion, engines }),
    await checkGit({ cwd, exec }),
    await checkNpm({ cwd, exec }),
    checkWritable({ cwd, canWrite }),
    checkPackageJson({ cwd }),
    checkLinks({ cwd, dests }),
    checkConfig({ cwd }),
  ];
  return results;
}

// Spec 012 FR-1206: what npm said when the dependency step failed, reduced to the ONE line that matters, with any credential removed.
const redact = (l) => l.replace(/\/\/[^/@\s]+@/g, '//').replace(/(_?auth\w*|token|password)=\S+/gi, '$1=...').replace(/\b(npm|ghp|gho|github_pat|sk)_[A-Za-z0-9_]{8,}/g, '...').slice(0, 220);
const CLASSES = [
  ['disk', /ENOSPC|no space left/i, 'npm could not write to the disk'],
  ['access', /EACCES|EPERM|permission denied/i, 'npm was not allowed to write here'],
  ['registry', /\b(401|403|404|E401|E403|E404)\b|Unauthorized|Forbidden|Not Found/, 'the registry refused the request'],
  ['network', /ENOTFOUND|EAI_AGAIN|ECONN|ETIMEDOUT|ENETUNREACH|EHOSTUNREACH|getaddrinfo|network|fetch failed|socket hang up/i, 'the network or npm failed, not this tool'],
];
const NPM_FIX = {
  disk: 'Fix: free some disk space, then run the same command again.',
  access: 'Fix: check that you may write in this folder and in npm\'s cache (permission problems are usually fixed by `chown`, not `sudo`), then run the same command again.',
  registry: 'Fix: check the registry and your login with `npm config get registry` and `npm whoami`, then run the same command again.',
  network: 'Fix: check your connection or proxy, then run the same command again.',
  other: 'Fix: read the npm line above, correct what it names, then run the same command again.',
};
export function npmFailure(stderr, stdout = '') {
  const lines = String(stderr || stdout).split('\n').map((l) => l.replace(/^npm (error|ERR!)\s*/i, 'npm error ').trim()).filter((l) => l && !/^npm error (A complete log|code\s)/.test(l) && !/^npm (notice|warn)/i.test(l) && !/^npm error\s*$/.test(l));
  const cls = CLASSES.find(([, re]) => lines.some((l) => re.test(l)));
  const kind = cls ? cls[0] : 'other';
  const pick = (cls && lines.find((l) => cls[1].test(l))) || lines[0] || 'npm gave no reason';
  const lead = cls ? cls[2] : 'npm failed, not this tool';
  return {
    kind,
    found: `${lead}${/not this tool/.test(lead) ? '' : ', not this tool'}: ${redact(pick)}`,
    why: 'Nothing was changed: package.json is as you had it and no kit file was written.',
    fix: NPM_FIX[kind],
  };
}

/** FR-1212: the record, and for each file in it whether it is still there and still what was written. A file the team changed is theirs, and is not a problem. */
export function checkManifest({ cwd }) {
  const m = readManifest(cwd);
  if (m === null) return [fail('manifest', 'manifest-none', {})];
  if (m.error) return [fail('manifest', 'manifest-bad', { found: m.error + '.' })];
  const results = [pass('manifest', `${MANIFEST} lists ${m.files.length} file${m.files.length === 1 ? '' : 's'} (installed version ${m.version})`)];
  for (const f of m.files) {
    const p = join(cwd, f.path);
    if (!existsSync(p)) { results.push({ ...fail(`file ${f.path}`, 'file-missing', { path: f.path }) }); continue; }
    let same = false;
    try { same = createHash('sha256').update(readFileSync(p)).digest('hex') === f.sha256; } catch { /* unreadable: treat as changed */ }
    results.push(pass(`file ${f.path}`, same ? 'present and unchanged' : 'changed since the install (it is yours now: an uninstall keeps it)'));
  }
  return results;
}

/** `spec doctor`: the seven checks, then the record. Reads only; offline (git and `npm --version` are local programs). */
export async function runDoctor({ cwd, dests, ...rest }) {
  return [...(await runChecks({ cwd, dests, ...rest })), ...checkManifest({ cwd })];
}
