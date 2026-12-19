import { describe, it, expect } from 'vitest';
import { spawnSync } from 'node:child_process';
import { readFileSync, existsSync } from 'node:fs';
import { join } from 'node:path';

// Spec 017 (phase 2): the dashboard is a React app built from src/dashboard-ui/, with pinned versions, and the committed build is what the server serves.
// Proven by reading the files and by running the same check CI runs. Red first: written before the app existed.
const REPO = process.cwd();
const read = (p) => readFileSync(join(REPO, p), 'utf8');
const pkg = JSON.parse(read('package.json'));

describe('the React app and its build (spec 017 FR-1600)', () => {
  // R: FR-1600
  it('pins React, react-dom, Vite, the React plugin and Motion to exact versions', () => {
    const all = { ...pkg.dependencies, ...pkg.devDependencies };
    for (const name of ['react', 'react-dom', 'motion', 'vite', '@vitejs/plugin-react']) {
      expect(all[name], name).toMatch(/^\d+\.\d+\.\d+$/);
    }
    expect(all.elkjs, 'elkjs stays a dependency (the graph layout)').toBeTruthy();
  });

  // R: FR-1600
  it('keeps the source in src/dashboard-ui/ and builds one self-contained script per page into the folder the server serves', () => {
    expect(existsSync(join(REPO, 'src/dashboard-ui/build.mjs'))).toBe(true);
    expect(pkg.scripts['build:ui']).toBeTruthy();
    expect(pkg.scripts['check:ui']).toBeTruthy();
    for (const f of ['signin.html', 'signin.js']) expect(existsSync(join(REPO, 'src/dashboard/public', f)), f).toBe(true);
    expect(read('src/dashboard/public/signin.html')).toMatch(/<html lang="en" data-ui="react">/);
    expect(read('src/dashboard/public/signin.html')).toContain('<script src="/signin.js" defer></script>');
  });

  // R: FR-1600
  it('rebuilding from the source gives exactly the committed files (the CI check: it fails when they differ)', () => {
    const r = spawnSync(process.execPath, ['src/dashboard-ui/build.mjs', '--check'], { cwd: REPO, encoding: 'utf8' });
    expect(r.stderr).toBe('');
    expect(r.status).toBe(0);
    expect(r.stdout).toMatch(/matches src\/dashboard-ui/);
  }, 120000);

  // R: FR-1600
  it('the CI workflow that runs on every pull request runs that check', () => {
    const wf = read('.github/workflows/trace.yml');
    expect(wf).toMatch(/pull_request/);
    expect(wf).toMatch(/npm ci/);
    expect(wf).toMatch(/npm run check:ui/);
  });

  // R: FR-1606
  it('uses the approved Graphite tokens verbatim: tokens.css is the reference file, byte for byte', () => {
    expect(read('src/dashboard-ui/styles/tokens.css')).toBe(read('docs/dashboard/reference/tokens.css'));
  });
});
