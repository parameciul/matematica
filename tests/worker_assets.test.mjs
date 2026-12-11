// The Worker copy served by Cloudflare's own asset server code (Miniflare),
// with assets.base_path: prefixed _headers and _redirects, noindex, the CSP,
// clean addresses and the 404 pages, as on mqgrader.ro/math (the folder of
// wrangler.jsonc).
//
// The repository has no npm dependencies, so Miniflare is not installed here.
// The test uses MINIFLARE_PATH (a miniflare package folder) or the copy that
// `npx wrangler@<version>` left in the npm cache, and skips when there is none.
// Run: npm test (do not use node --test tests/ on this machine)
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readdirSync, readFileSync, rmSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { homedir } from 'node:os';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { readWorkerSettings, readPinnedHashes, buildWorkerSite, parseJsonc } from '../tools/build_worker.mjs';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const SETTINGS = readWorkerSettings(ROOT);
const CONFIG = parseJsonc(readFileSync(join(ROOT, 'wrangler.jsonc'), 'utf8'));
const OUT = join(ROOT, '.worker-dist-mf');
const HOST = `https://${SETTINGS.host}`;
const BASE = SETTINGS.basePath;
const SITE = SETTINGS.siteUrl;
const ROBOTS = SETTINGS.noindex ? 'noindex' : null;

// Miniflare 4.20251001 or later knows assets.base_path.
function findMiniflare() {
  const candidates = [];
  if (process.env.MINIFLARE_PATH) candidates.push(process.env.MINIFLARE_PATH);
  const caches = [
    process.env.npm_config_cache,
    process.env.LOCALAPPDATA && join(process.env.LOCALAPPDATA, 'npm-cache'),
    join(homedir(), '.npm'),
  ].filter(Boolean);
  for (const cache of caches) {
    const npx = join(cache, '_npx');
    if (!existsSync(npx)) continue;
    for (const dir of readdirSync(npx)) candidates.push(join(npx, dir, 'node_modules', 'miniflare'));
  }
  const usable = candidates
    .filter((dir) => existsSync(join(dir, 'package.json')))
    .map((dir) => ({ dir, version: JSON.parse(readFileSync(join(dir, 'package.json'), 'utf8')).version }))
    .filter(({ dir }) => readFileSync(join(dir, 'dist', 'src', 'index.js'), 'utf8').includes('base_path'))
    .sort((a, b) => b.version.localeCompare(a.version, 'en', { numeric: true }));
  return usable[0] || null;
}

const found = findMiniflare();
const skip = found ? false : 'Miniflare not found: run `npx wrangler@4.173.1 --version` once, or set MINIFLARE_PATH';
let mf = null;

before(async () => {
  if (!found) return;
  process.env.MATH_SITE_URL = SETTINGS.siteUrl;
  const pages = await import('../tools/build_pages.mjs');
  buildWorkerSite({
    root: ROOT,
    outDir: OUT,
    settings: SETTINGS,
    siteUrl: SETTINGS.siteUrl,
    buildSite: pages.buildSite,
    katexVersion: pages.KATEX_VERSION,
    pinned: readPinnedHashes(ROOT),
  });
  const lib = await import(pathToFileURL(join(found.dir, 'dist', 'src', 'index.js')).href);
  // Miniflare 5 takes a new option shape; it converts the documented v4 one.
  const convert = lib.convertV4MiniflareOptions || ((options) => options);
  mf = new lib.Miniflare(convert({
    modules: true,
    // The Worker has no script; this one only shows when a request falls
    // through the asset server.
    script: 'export default { fetch() { return new Response("fell through", { status: 599 }); } }',
    compatibilityDate: CONFIG.compatibility_date,
    assets: {
      directory: OUT,
      routerConfig: { has_user_worker: false },
      assetConfig: {
        base_path: CONFIG.assets.base_path,
        html_handling: CONFIG.assets.html_handling,
        not_found_handling: CONFIG.assets.not_found_handling,
      },
    },
  }));
  await mf.ready;
});

after(async () => {
  if (mf) await mf.dispose();
  rmSync(OUT, { recursive: true, force: true });
});

async function get(path) {
  const res = await mf.dispatchFetch(`${HOST}${path}`, { redirect: 'manual' });
  const body = await res.text();
  return { status: res.status, headers: res.headers, body };
}

test(`Miniflare ${found ? found.version : '(none)'}: pages under the base path, with the CSP (noindex only off /math)`, { skip }, async () => {
  for (const path of [`${BASE}/`, `${BASE}/clasa-9`, `${BASE}/en/clasa-9`, `${BASE}/materiale/fisa-lucru-progresii-geometrice-1042`]) {
    const res = await get(path);
    assert.equal(res.status, 200, path);
    assert.equal(res.headers.get('X-Robots-Tag'), ROBOTS, path);
    assert.ok((res.headers.get('Content-Security-Policy') || '').startsWith(`default-src 'none'; script-src ${SITE}assets/js/ `), path);
    assert.equal(res.headers.get('X-Content-Type-Options'), 'nosniff', path);
  }
  assert.ok((await get(`${BASE}/clasa-9`)).body.includes(`<link rel="canonical" href="${SITE}clasa-9">`));
});

test('Miniflare: the folder without its slash and .html addresses redirect inside the base path', { skip }, async () => {
  const bare = await get(BASE);
  assert.ok([301, 307, 308].includes(bare.status), `status ${bare.status}`);
  assert.equal(bare.headers.get('Location'), `${BASE}/`);
  const html = await get(`${BASE}/clasa-9.html`);
  assert.ok([301, 307, 308].includes(html.status));
  assert.equal(html.headers.get('Location'), `${BASE}/clasa-9`);
});

test('Miniflare: the prefixed _redirects work and stay inside the base path', { skip }, async () => {
  const old = await get(`${BASE}/materiale/teorie-numere-reale-modul-parte-intreaga`);
  assert.equal(old.status, 301);
  assert.equal(old.headers.get('Location'), `${BASE}/materiale/teorie-numere-reale-modul-parte-intreaga-1001`);
  const hidden = await get(`${BASE}/materiale/joc-stafeta-pe-echipe-1013`);
  assert.equal(hidden.status, 302);
  assert.equal(hidden.headers.get('Location'), `${BASE}/clasa-6`);
  const source = await get(`${BASE}/data/materials.source.json`);
  assert.equal(source.status, 302);
  assert.equal(source.headers.get('Location'), `${BASE}/`);
});

test('Miniflare: PDFs keep their canonical and the live robots rule, without the page CSP', { skip }, async () => {
  const res = await get(`${BASE}/materiale/pdf/fisa-lucru-progresii-geometrice-1042.pdf`);
  assert.equal(res.status, 200);
  assert.equal(res.headers.get('Content-Security-Policy'), null);
  assert.equal(res.headers.get('X-Robots-Tag'), ROBOTS);
  assert.equal(res.headers.get('Cache-Control'), 'public, max-age=86400');
  assert.equal(res.headers.get('Link'), `<${SITE}materiale/fisa-lucru-progresii-geometrice-1042>; rel="canonical"`);
});

test('Miniflare: no admin, no sources; 404 pages in both languages', { skip }, async () => {
  for (const path of [`${BASE}/tm25mlg/`, `${BASE}/tm25mlg/raspunsuri/fisa-lucru-progresii-geometrice-1042`,
    `${BASE}/tm25mlg/rezultate`, `${BASE}/tools/build_pages.mjs`, `${BASE}/AGENTS.md`, `${BASE}/wrangler.jsonc`]) {
    const res = await get(path);
    assert.equal(res.status, 404, path);
    assert.match(res.body, /<title>Pagina nu a fost găsită/, path);
  }
  const en = await get(`${BASE}/en/nu-exista`);
  assert.equal(en.status, 404);
  assert.match(en.body, /<title>Page not found/);
});

test('Miniflare: addresses outside the base path are not served', { skip }, async () => {
  const res = await get('/clasa-9');
  assert.notEqual(res.status, 200, 'the site must not answer outside its folder');
  assert.doesNotMatch(res.body, /Clasa a IX-a/);
});
