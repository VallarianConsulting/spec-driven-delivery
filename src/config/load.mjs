// Spec 009 FR-902, FR-903: the ONE loader of spec.config.json. The CLI, the dashboard, the MCP connector and notify all
// read the file through here, so the same checks and the same messages apply everywhere.
import { readFileSync, existsSync, lstatSync } from 'node:fs';
import { join } from 'node:path';
import { validateConfig, formatProblems } from './validate.mjs';

export class ConfigError extends Error {
  constructor(message, problems = []) { super(message); this.name = 'ConfigError'; this.exit = 2; this.problems = problems; }
}

// A small JSON reader whose only job is to say WHERE the first error is. The runtime's own message echoes a slice of the
// file, and the file can hold a secret, so nothing of the text is ever copied into the answer (FR-903, FR-904).
function firstJsonError(t) {
  let i = 0;
  const ws = () => { while (i < t.length && ' \t\r\n'.includes(t[i])) i++; };
  const fail = (reason) => { throw Object.assign(new Error(reason), { at: i }); };
  const lit = (word) => { if (t.startsWith(word, i)) { i += word.length; return; } fail('unexpected character'); };
  const string = () => {
    i++; // the opening quote
    while (i < t.length) {
      const c = t[i];
      if (c === '"') { i++; return; }
      if (c === '\n' || c.charCodeAt(0) < 0x20) fail('a string cannot contain a raw line break or control character');
      if (c === '\\') { i++; if (i >= t.length) break; if (t[i] === 'u') { if (!/^[0-9a-fA-F]{4}$/.test(t.slice(i + 1, i + 5))) { i++; fail('a bad \\u escape'); } i += 4; } else if (!'"\\/bfnrt'.includes(t[i])) fail('a bad escape'); }
      i++;
    }
    fail('the file ends inside a string');
  };
  const value = () => {
    ws();
    if (i >= t.length) fail('the file ends too early');
    const c = t[i];
    if (c === '{') {
      i++; ws();
      if (t[i] === '}') { i++; return; }
      for (;;) {
        ws(); if (t[i] !== '"') fail(i >= t.length ? 'the file ends too early' : 'expected a key in double quotes');
        string(); ws(); if (t[i] !== ':') fail(i >= t.length ? 'the file ends too early' : 'expected a colon');
        i++; value(); ws();
        if (t[i] === ',') { i++; continue; }
        if (t[i] === '}') { i++; return; }
        fail(i >= t.length ? 'the file ends too early' : 'expected a comma or a closing brace');
      }
    }
    if (c === '[') {
      i++; ws();
      if (t[i] === ']') { i++; return; }
      for (;;) {
        value(); ws();
        if (t[i] === ',') { i++; continue; }
        if (t[i] === ']') { i++; return; }
        fail(i >= t.length ? 'the file ends too early' : 'expected a comma or a closing bracket');
      }
    }
    if (c === '"') return string();
    if (c === 't') return lit('true');
    if (c === 'f') return lit('false');
    if (c === 'n') return lit('null');
    const m = /^-?(0|[1-9]\d*)(\.\d+)?([eE][+-]?\d+)?/.exec(t.slice(i));
    if (!m) fail('expected a value');
    i += m[0].length;
  };
  try { value(); ws(); if (i < t.length) fail('extra text after the end of the settings'); } catch (e) { if (e.at === undefined) throw e; return { at: e.at, reason: e.message }; }
  return null;
}

/** Line and column (1-based) of the first JSON error, with no stack and no echo of the file's text (FR-903). */
export function jsonErrorAt(text) {
  const e = firstJsonError(text) || { at: text.length, reason: 'invalid JSON' };
  const at = Math.min(e.at, text.length);
  const before = text.slice(0, at);
  return { line: before.split('\n').length, column: at - (before.lastIndexOf('\n') + 1) + 1, reason: e.reason };
}

/** Read and check the file. Never throws; `problems` and `error` say what is wrong. Safe mode ignores the file (FR-960). */
export function loadConfig(root, { env = process.env, file = 'spec.config.json' } = {}) {
  const path = join(root, file);
  if (env && env.SPEC_SAFE_MODE === '1') return { ok: true, config: {}, problems: [], path, exists: false, safeMode: true };
  let text;
  try {
    if (!existsSync(path)) return { ok: true, config: {}, problems: [], path, exists: false };
    if (lstatSync(path).isDirectory()) throw new Error('it is a folder');
    text = readFileSync(path, 'utf8');
  } catch (e) {
    return { ok: false, config: {}, problems: [], path, exists: true, error: `${file} cannot be read: ${e.message}` };
  }
  let raw;
  try { raw = JSON.parse(text); } catch (e) {
    const at = jsonErrorAt(text);
    return { ok: false, config: {}, problems: [], path, exists: true, error: `${file} is not valid JSON: line ${at.line}, column ${at.column}: ${at.reason}.`, jsonError: at };
  }
  const problems = validateConfig(raw);
  if (problems.length) return { ok: false, config: raw, problems, path, exists: true, error: formatProblems(problems, file) };
  return { ok: true, config: raw, problems: [], path, exists: true };
}

/** The config, or a ConfigError (exit 2) carrying the one message. */
export function loadConfigOrThrow(root, opts) {
  const r = loadConfig(root, opts);
  if (!r.ok) throw new ConfigError(r.error, r.problems);
  return r.config;
}
