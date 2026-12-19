// Spec 017 FR-1600: builds the React dashboard (src/dashboard-ui/) into the files the server serves (src/dashboard/public/).
//
//   node src/dashboard-ui/build.mjs            write the build into src/dashboard/public/
//   node src/dashboard-ui/build.mjs --check    build in memory and exit 1 when the committed files differ (the CI step)
//
// One self-contained script per page (React included, no shared chunk): the sign-in page is served before anyone has a session and may fetch
// nothing but /signin.html, /signin.js and the fonts, so its script cannot import another file. Each page's stylesheet is inlined in its HTML.
// The sign-in page is also rendered to HTML here (react-dom/server), so the built page carries its words with or without script.
process.env.NODE_ENV = 'production';
const { build } = await import('vite');
import react from '@vitejs/plugin-react';
import { readFileSync, writeFileSync, existsSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const UI = dirname(fileURLToPath(import.meta.url));
const PUBLIC = join(UI, '..', 'dashboard', 'public');
// page name -> where it comes from, the two files it becomes, and the stylesheets that go inline in its HTML
const SHELL = ['styles/fonts.css', 'styles/tokens.css', 'styles/shell.css', 'styles/extra.css'];
const PAGES = [
  { name: 'signin', entry: 'signin/main.jsx', ssr: 'signin/ssr.jsx', html: 'signin.html', js: 'signin.js', title: 'Sign in', css: SHELL },
  { name: 'spec', entry: 'spec/main.jsx', ssr: null, html: 'index.html', js: 'app.js', title: 'spec: live', css: [...SHELL, 'styles/spec.css', 'styles/closed.css'], scripts: ['/closed.js'] },
  // Spec 019 FR-1800: the tile home, served at / after sign-in and at /home
  { name: "home", entry: "home/main.jsx", ssr: null, html: "home.html", js: "home.js", title: "Speckter · Home", css: [...SHELL, "styles/home.css"] },
  // Spec 017 phase 2: the remaining pages. library and connections are pages (they get an HTML file);
  // modelkey, closed and signout are scripts that mount into pages built above (the server injects them), so they ship a JS file only.
  { name: 'library', entry: 'library/main.jsx', ssr: null, html: 'library.html', js: 'library.js', title: 'All specs', css: [...SHELL] },
  { name: 'connections', entry: 'connections/main.jsx', ssr: null, html: 'connections.html', js: 'connections.js', title: 'Connections', css: [...SHELL] },
  { name: 'modelkey', entry: 'modelkey/main.jsx', ssr: null, html: null, js: 'modelkey.js', title: '', css: [] },
  { name: 'closed', entry: 'closed/main.jsx', ssr: null, html: null, js: 'closed.js', title: '', css: [] },
  { name: 'signout', entry: 'signout/main.jsx', ssr: null, html: null, js: 'signout.js', title: '', css: [] },
];

const read = (p) => readFileSync(join(UI, p), 'utf8');

async function bundle(page) {
  const out = await build({
    configFile: false, root: UI, logLevel: 'warn', plugins: [react()],
    define: { 'process.env.NODE_ENV': '"production"' },
    build: { write: false, minify: true, target: 'es2022', cssCodeSplit: false, emptyOutDir: false, lib: { entry: page.entry, formats: ['iife'], name: `Speckter_${page.name}`, fileName: () => `${page.name}.js` } },
  });
  const files = (Array.isArray(out) ? out : [out]).flatMap((o) => o.output);
  const js = files.find((f) => f.type === 'chunk');
  const css = files.filter((f) => f.type === 'asset' && f.fileName.endsWith('.css')).map((f) => String(f.source)).join('\n');
  return { js: js.code, css };
}

// The page's first paint, as HTML: its entry for the server build exports render(), which calls renderToString (react-dom/server) on the same component.
async function prerender(page) {
  if (!page.ssr) return '';
  const out = await build({
    configFile: false, root: UI, logLevel: 'warn', plugins: [react()], mode: 'production',
    ssr: { noExternal: true },
    build: { write: false, ssr: page.ssr, minify: false, target: 'es2022', emptyOutDir: false, rollupOptions: { output: { format: 'es' } } },
  });
  const chunk = (Array.isArray(out) ? out : [out]).flatMap((o) => o.output).find((f) => f.type === 'chunk');
  const dir = mkdtempSync(join(tmpdir(), 'speckter-ssr-'));
  try {
    const file = join(dir, 'ssr.mjs');
    writeFileSync(file, chunk.code);
    return (await import(pathToFileURL(file).href)).render();
  } finally { rmSync(dir, { recursive: true, force: true }); }
}

function htmlOf(page, css, inner) {
  const scripts = (page.scripts || []).concat(`/${page.js}`).map((s) => `<script src="${s}" defer></script>`).join('\n');
  return `<!doctype html>
<html lang="en" data-ui="react">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover">
<title>${page.title}</title>
<style>
${css.trim()}
</style>
</head>
<body>
<div id="root"${page.rootStyle ? ` style="${page.rootStyle}"` : ''}>${inner}</div>
${scripts}
</body>
</html>
`;
}

export async function buildAll() {
  const files = new Map();
  for (const page of PAGES.filter((p) => existsSync(join(UI, p.entry)))) {
    const { js, css } = await bundle(page);
    const base = page.css.map(read).join('\n') + '\n' + css;
    files.set(page.js, js);
    if (page.html) files.set(page.html, htmlOf(page, base, await prerender(page)));
  }
  return files;
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const check = process.argv.includes('--check');
  const files = await buildAll();
  const stale = [];
  for (const [name, text] of files) {
    const p = join(PUBLIC, name);
    const have = existsSync(p) ? readFileSync(p, 'utf8') : null;
    if (have !== text) { stale.push(name); if (!check) writeFileSync(p, text); }
  }
  if (check) {
    if (stale.length) { console.error(`the committed build is out of date with src/dashboard-ui/: ${stale.join(', ')}\nrun: npm run build:ui, and commit the result`); process.exit(1); }
    console.log(`the committed build matches src/dashboard-ui/ (${[...files.keys()].join(', ')})`);
  } else console.log(`built ${[...files.keys()].join(', ')}${stale.length ? '' : ' (unchanged)'}`);
}
