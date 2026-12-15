// Shared fixture for the spec dashboard tests: a throwaway repo with one spec.
import { mkdtempSync, mkdirSync, realpathSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import http from 'node:http';
import { startSpec } from '../../src/discover/v2.mjs';
import { saveState, createSpecDir } from '../../src/discover/store.mjs';

export function makeRepo({ mode = 'human', idea = 'demo video pipeline' } = {}) {
  const root = realpathSync(mkdtempSync(join(tmpdir(), 'dash-')));
  mkdirSync(join(root, 'specs'));
  const { dir } = createSpecDir(root, idea);
  saveState(dir, startSpec({ idea, answerMode: mode }));
  return { root, dir };
}

// Raw request so tests control Host and Origin exactly.
export function req(port, { method = 'GET', path = '/', headers = {}, body = null } = {}) {
  return new Promise((resolve, reject) => {
    const r = http.request({ host: '127.0.0.1', port, method, path, headers: { host: `127.0.0.1:${port}`, ...headers } }, (res) => {
      let data = '';
      res.on('data', (c) => { data += c; });
      res.on('end', () => resolve({ status: res.statusCode, headers: res.headers, text: data, json: () => JSON.parse(data) }));
    });
    r.on('error', reject);
    if (body !== null) r.write(typeof body === 'string' ? body : JSON.stringify(body));
    r.end();
  });
}

export const authed = (d, extra = {}) => ({ 'x-spec-token': d.token, origin: `http://127.0.0.1:${d.port}`, 'content-type': 'application/json', ...extra });
