// Tests for the Worker build (tools/build_worker.mjs) and wrangler.jsonc: the
// public copy of the site under a base path of mqgrader.ro.
// Run: npm test (do not use node --test tests/ on this machine)
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync, statSync, rmSync, existsSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createHash } from 'node:crypto';
import {
  parseJsonc, workerSettings, readWorkerSettings, prefixHeaders, prefixRedirects,
  inlineScriptHashes, buildCsp, isPublicPath, buildWorkerSite,
} from '../tools/build_worker.mjs';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const SETTINGS = readWorkerSettings(ROOT);

// build_pages.mjs reads MATH_SITE_URL once, when it loads: set it first.
process.env.MATH_SITE_URL = SETTINGS.siteUrl;
const pages = await import('../tools/build_pages.mjs');

const OUT = join(ROOT, '.worker-dist-test');
after(() => rmSync(OUT, { recursive: true, force: true }));

function config(over = {}) {
  return {
    workers_dev: false,
    preview_urls: false,
    routes: [{ pattern: 'mqgrader.ro/math-test' }, { pattern: 'mqgrader.ro/math-test/*' }],
    assets: { base_path: '/math-test', run_worker_first: ['/math-test/tm25mlg/api/*'] },
    ...over,
  };
}

function listFiles(dir, rel = '', out = []) {
  for (const name of readdirSync(join(dir, rel))) {
    const path = rel ? `${rel}/${name}` : name;
    if (statSync(join(dir, path)).isDirectory()) listFiles(dir, path, out);
    else out.push(path);
  }
  return out;
}

test('wrangler.jsonc: the test folder, its host and noindex', () => {
  assert.deepEqual(SETTINGS, {
    basePath: '/math-test',
    host: 'mqgrader.ro',
    siteUrl: 'https://mqgrader.ro/math-test/',
    noindex: true,
  });
  const raw = parseJsonc(readFileSync(join(ROOT, 'wrangler.jsonc'), 'utf8'));
  assert.equal(raw.assets.directory, '.worker-dist');
  assert.equal(raw.assets.binding, 'ASSETS');
  assert.equal(raw.assets.not_found_handling, '404-page');
  assert.equal(raw.main, 'worker/index.mjs');
  assert.ok(existsSync(join(ROOT, raw.main)));
  assert.equal(raw.vars, undefined, 'admin settings are dashboard secrets, never in this public file');
});

test('workerSettings: the real folder /math is indexed; the slashes do not matter', () => {
  const real = workerSettings(config({
    routes: ['mqgrader.ro/math', 'mqgrader.ro/math/*'],
    assets: { base_path: 'math/', run_worker_first: ['/math/tm25mlg/api/*'] },
  }));
  assert.equal(real.basePath, '/math');
  assert.equal(real.siteUrl, 'https://mqgrader.ro/math/');
  assert.equal(real.noindex, false);
});

test('workerSettings refuses a config whose parts disagree or open the admin elsewhere', () => {
  assert.throws(() => workerSettings(config({ assets: { base_path: '/math-test', run_worker_first: ['/math/tm25mlg/api/*'] } })), /run_worker_first/);
  assert.throws(() => workerSettings(config({ assets: { base_path: '/math-test', run_worker_first: true } })), /run_worker_first/);
  assert.throws(() => workerSettings(config({ routes: ['mqgrader.ro/math-test/*'] })), /without its slash/);
  assert.throws(() => workerSettings(config({ routes: ['mqgrader.ro/other/*'] })), /no route/);
  assert.throws(() => workerSettings(config({ workers_dev: true })), /workers_dev/);
  assert.throws(() => workerSettings(config({ preview_urls: undefined })), /preview_urls/);
  assert.throws(() => workerSettings(config({ assets: { run_worker_first: [] } })), /base_path/);
});

test('parseJsonc: comments, trailing commas, and // inside strings', () => {
  const parsed = parseJsonc('{\n  // a comment\n  "url": "https://a.b/c", /* block */\n  "list": [1, 2,],\n}\n');
  assert.deepEqual(parsed, { url: 'https://a.b/c', list: [1, 2] });
  assert.deepEqual(parseJsonc('{"q": "say \\"//\\" here"}'), { q: 'say "//" here' });
});

test('prefixHeaders: every path rule gets the base path; the pages.dev rule goes', () => {
  const text = [
    '# comment', 'https://:version.:project.pages.dev/*', '  X-Robots-Tag: noindex',
    '/tm25mlg/*', '  X-Robots-Tag: noindex', '  Cache-Control: no-store',
    '/materiale/pdf/a-1.pdf', '  Link: <https://x/materiale/a-1>; rel="canonical"', '',
  ].join('\n');
  const out = prefixHeaders(text, '/math-test').split('\n');
  assert.deepEqual(out, [
    '# comment', '# (Pages-only rule left out: https://:version.:project.pages.dev/*)',
    '/math-test/tm25mlg/*', '  X-Robots-Tag: noindex', '  Cache-Control: no-store',
    '/math-test/materiale/pdf/a-1.pdf', '  Link: <https://x/materiale/a-1>; rel="canonical"', '',
  ]);
  assert.throws(() => prefixHeaders('weird-rule\n', '/math-test'), /unexpected rule/);
});

test('prefixRedirects: source and target get the base path; the status stays', () => {
  const text = '# c\n/materiale/old /materiale/new-1 301\n/data/materials.source.json / 302\n/x https://example.com/y 301\n';
  assert.equal(
    prefixRedirects(text, '/math-test'),
    '# c\n/math-test/materiale/old /math-test/materiale/new-1 301\n/math-test/data/materials.source.json /math-test/ 302\n/math-test/x https://example.com/y 301\n',
  );
});

test('isPublicPath: pages and assets in, sources and tools out', () => {
  for (const p of ['index.html', 'clasa-9.html', '404.html', 'en/clasa-9.html', 'materiale/a-1.html',
    'materiale/pdf/a-1.pdf', 'assets/js/site.js', 'tm25mlg/index.html', 'tm25mlg/raspunsuri/a-1.html',
    'data/materials.json', 'data/results/a-1.json', 'robots.txt', 'sitemap.xml', 'llms.txt', '_headers']) {
    assert.ok(isPublicPath(p), p);
  }
  for (const p of ['data/materials.source.json', 'tools/build_pages.mjs', 'functions/tm25mlg/api/save.js',
    'tests/validate.mjs', 'docs/a.html', 'video/x.py', 'AGENTS.md', 'README.md', 'package.json',
    'wrangler.jsonc', 'worker/index.mjs', '.github/workflows/visibility.yml', 'BingSiteAuth.xml',
    '_routes.json', 'materiale/notes.md', '.dev.vars', 'en/.hidden.html']) {
    assert.ok(!isPublicPath(p), p);
  }
});

test('inlineScriptHashes: running scripts only, hashed with LF line ends', () => {
  const code = "var a = 1;\nvar b = 2;";
  const want = `'sha256-${createHash('sha256').update(code).digest('base64')}'`;
  const html = [
    `<script>${code.replace(/\n/g, '\r\n')}</script>`,
    '<script src="x.js"></script>',
    '<script type="application/ld+json">{"a":1}</script>',
    `<script type="module">${code}</script>`,
  ].join('\n');
  assert.deepEqual(inlineScriptHashes([html]), [want]);
});

test('buildCsp: no inline or wildcard scripts, exact KaTeX files, YouTube frames only', () => {
  const csp = buildCsp({ siteUrl: 'https://mqgrader.ro/math-test/', katexVersion: '0.18.1', scriptHashes: ["'sha256-abc='"] });
  const directives = Object.fromEntries(csp.split('; ').map((d) => [d.split(' ')[0], d.split(' ').slice(1)]));
  assert.deepEqual(directives['default-src'], ["'none'"]);
  assert.deepEqual(directives['script-src'], [
    'https://mqgrader.ro/math-test/assets/js/',
    'https://mqgrader.ro/math-test/tm25mlg/',
    'https://mqgrader.ro/math-test/sitemap.xsl',
    'https://cdn.jsdelivr.net/npm/katex@0.18.1/dist/katex.min.js',
    'https://cdn.jsdelivr.net/npm/katex@0.18.1/dist/contrib/auto-render.min.js',
    "'sha256-abc='",
  ]);
  assert.deepEqual(directives['frame-src'], ['https://www.youtube-nocookie.com']);
  assert.deepEqual(directives['frame-ancestors'], ["'none'"]);
  assert.deepEqual(directives['object-src'], ["'none'"]);
  assert.deepEqual(directives['connect-src'], ['https://mqgrader.ro/math-test/']);
  assert.ok(directives['font-src'].includes('https://cdn.jsdelivr.net/npm/katex@0.18.1/dist/fonts/'));
});

// The real build, once, for the checks below.
const result = buildWorkerSite({
  root: ROOT,
  outDir: OUT,
  settings: SETTINGS,
  siteUrl: SETTINGS.siteUrl,
  buildSite: pages.buildSite,
  katexVersion: pages.KATEX_VERSION,
});
const FILES = listFiles(OUT);
const read = (p) => readFileSync(join(OUT, ...p.split('/')), 'utf8');
const HTML = FILES.filter((p) => p.endsWith('.html'));

test('build: refuses to write outside the repository or over it', () => {
  const opts = { root: ROOT, settings: SETTINGS, siteUrl: SETTINGS.siteUrl, buildSite: pages.buildSite, katexVersion: '0' };
  assert.throws(() => buildWorkerSite({ ...opts, outDir: ROOT }), /refusing/);
  assert.throws(() => buildWorkerSite({ ...opts, outDir: join(ROOT, '..', 'elsewhere') }), /refusing/);
});

test('build: only public files, and every public page of the live site', () => {
  for (const file of FILES) assert.ok(isPublicPath(file), `not public: ${file}`);
  assert.ok(!FILES.includes('data/materials.source.json'));
  for (const file of ['index.html', 'clasa-9.html', 'en/index.html', 'cautare.html', '404.html', 'en/404.html',
    'tm25mlg/index.html', 'data/materials.json', 'sitemap.xml', 'llms.txt', '_headers', '_redirects']) {
    assert.ok(FILES.includes(file), `missing: ${file}`);
  }
  for (const dir of ['materiale', 'en/materiale', 'materiale/pdf', 'tm25mlg/raspunsuri', 'data/results']) {
    const live = readdirSync(join(ROOT, ...dir.split('/'))).filter((n) => !n.startsWith('.') && !statSync(join(ROOT, ...dir.split('/'), n)).isDirectory());
    for (const name of live) assert.ok(FILES.includes(`${dir}/${name}`), `missing: ${dir}/${name}`);
  }
});

test('build: every address names the Worker site, never the old host', () => {
  assert.equal(result.stale.length, 0, `old host in: ${result.stale.join(', ')}`);
  const canonical = /<link rel="canonical" href="([^"]+)"/.exec(read('clasa-9.html'));
  assert.equal(canonical[1], 'https://mqgrader.ro/math-test/clasa-9');
  assert.match(read('sitemap.xml'), /<loc>https:\/\/mqgrader\.ro\/math-test\/<\/loc>/);
  assert.match(read('robots.txt'), /Sitemap: https:\/\/mqgrader\.ro\/math-test\/sitemap\.xml/);
});

test('build: the committed live files are untouched', () => {
  assert.match(readFileSync(join(ROOT, 'sitemap.xml'), 'utf8'), /<loc>https:\/\/lauramiron\.mqgrader\.ro\/<\/loc>/);
  assert.doesNotMatch(readFileSync(join(ROOT, '_headers'), 'utf8'), /math-test/);
});

test('build: _headers rules all sit under the base path, with noindex and the CSP on every address', () => {
  const headers = read('_headers');
  const rules = headers.split('\n').filter((l) => l && !l.startsWith('#') && !/^\s/.test(l));
  for (const rule of rules) assert.ok(rule.startsWith('/math-test/'), `rule outside the base path: ${rule}`);
  const all = headers.slice(headers.indexOf('\n/math-test/*\n'));
  assert.match(all, /\n {2}X-Robots-Tag: noindex\n/);
  assert.match(all, /\n {2}Content-Security-Policy: default-src 'none'; /);
  assert.match(all, /\n {2}X-Content-Type-Options: nosniff\n/);
  assert.equal(headers.match(/Content-Security-Policy:/g).length, 1, 'one policy: two would both apply');
  assert.match(headers, /\/math-test\/tm25mlg\/\*\n {2}X-Robots-Tag: noindex\n {2}Cache-Control: no-store/);
});

test('build: _redirects send every path within the base path', () => {
  const lines = read('_redirects').split('\n').filter((l) => l && !l.startsWith('#'));
  assert.ok(lines.length > 0);
  for (const line of lines) {
    const [from, to, status] = line.split(' ');
    assert.ok(from.startsWith('/math-test/'), line);
    assert.ok(to.startsWith('/math-test/'), line);
    assert.match(status, /^30[12]$/);
  }
  assert.ok(lines.includes('/math-test/data/materials.source.json /math-test/ 302'));
});

test('build: the CSP allows every script the pages load, and nothing else', () => {
  const csp = result.csp;
  const scriptSrc = csp.split('; ').find((d) => d.startsWith('script-src ')).split(' ').slice(1);
  for (const file of HTML) {
    const html = read(file);
    for (const m of html.matchAll(/<script(\s[^>]*)?>([\s\S]*?)<\/script>/g)) {
      const attrs = m[1] || '';
      const src = /\ssrc="([^"]+)"/.exec(attrs);
      if (src) {
        const url = new URL(src[1], SETTINGS.siteUrl + file).href.replace(/\?.*$/, '');
        const allowed = scriptSrc.some((s) => (s.endsWith('/') ? url.startsWith(s) : url === s));
        assert.ok(allowed, `${file}: script ${url} is not in the CSP`);
        if (url.startsWith('https://cdn.jsdelivr.net/')) assert.match(attrs, /\sintegrity="sha384-/, `${file}: ${url} has no SRI hash`);
      } else if (!/type="application\/ld\+json"/.test(attrs)) {
        const hash = `'sha256-${createHash('sha256').update(m[2].replace(/\r\n?/g, '\n')).digest('base64')}'`;
        assert.ok(scriptSrc.includes(hash), `${file}: an inline script is not in the CSP`);
      }
    }
    assert.doesNotMatch(html, /\son[a-z]+="/, `${file}: an inline event handler would be blocked`);
  }
  assert.ok(!scriptSrc.includes("'unsafe-inline'"));
  assert.ok(!scriptSrc.includes("'self'"), "'self' would allow every script of mqgrader.ro");
});
