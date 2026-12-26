// Tests for the Worker build (tools/build_worker.mjs) and wrangler.jsonc: the
// public copy of the site under a base path of mqgrader.ro, without the admin.
// Run: npm test (do not use node --test tests/ on this machine)
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync, statSync, rmSync, existsSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createHash } from 'node:crypto';
import {
  parseJsonc, workerSettings, readWorkerSettings, prefixHeaders, prefixRedirects, takeRule, workerHeaderRules,
  inlineScriptHashes, inlineScripts, checkPinnedHashes, readPinnedHashes, buildCsp, isPublicPath,
  isAdminPath, headersLimitErrors, buildWorkerSite, MAX_HEADER_RULES, MAX_LINE_LENGTH, OUT_DIR,
} from '../tools/build_worker.mjs';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const SETTINGS = readWorkerSettings(ROOT);
// The folder of wrangler.jsonc ("/math") and its address.
const BASE = SETTINGS.basePath;
const SITE = SETTINGS.siteUrl;
const esc = (text) => text.replace(/[.*+?^${}()|[\]\\/]/g, '\\$&');
const PINNED = readPinnedHashes(ROOT);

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
    assets: { base_path: '/math-test' },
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

const ruleLines = (text) => text.split('\n').filter((l) => l && !l.startsWith('#') && !/^\s/.test(l));

test('wrangler.jsonc: a static-assets-only Worker on mqgrader.ro/math, indexed', () => {
  assert.deepEqual(SETTINGS, {
    basePath: '/math',
    host: 'mqgrader.ro',
    siteUrl: 'https://mqgrader.ro/math/',
    noindex: false,
  });
  const raw = parseJsonc(readFileSync(join(ROOT, 'wrangler.jsonc'), 'utf8'));
  assert.equal(raw.assets.directory, OUT_DIR);
  assert.equal(raw.assets.not_found_handling, '404-page');
  assert.equal(raw.assets.html_handling, 'auto-trailing-slash');
  for (const key of ['main', 'vars', 'keep_vars']) assert.equal(raw[key], undefined, key);
  for (const key of ['run_worker_first', 'binding']) assert.equal(raw.assets[key], undefined, key);
  assert.ok(!existsSync(join(ROOT, 'worker')), 'no Worker script folder');
});

test('workerSettings: the real folder /math is indexed; the slashes do not matter', () => {
  const real = workerSettings(config({
    routes: ['mqgrader.ro/math', 'mqgrader.ro/math/*'],
    assets: { base_path: 'math/' },
  }));
  assert.equal(real.basePath, '/math');
  assert.equal(real.siteUrl, 'https://mqgrader.ro/math/');
  assert.equal(real.noindex, false);
});

test('workerSettings: the /math-test test folder still gets noindex on every address', () => {
  const testFolder = workerSettings(config());
  assert.equal(testFolder.basePath, '/math-test');
  assert.equal(testFolder.noindex, true);
  const withNoindex = workerHeaderRules({ basePath: '/math-test', noindex: true, csp: 'x' });
  assert.match(withNoindex, /\n\/math-test\/\*\n {2}X-Robots-Tag: noindex\n/);
  const indexed = workerHeaderRules({ basePath: '/math', noindex: false, csp: 'x' });
  assert.doesNotMatch(indexed, /X-Robots-Tag/);
});

test('workerSettings refuses a script, a missing route or a public workers.dev address', () => {
  assert.throws(() => workerSettings(config({ main: 'worker/index.mjs' })), /static assets only/);
  assert.throws(() => workerSettings(config({ assets: { base_path: '/math-test', run_worker_first: ['/math-test/tm25mlg/api/*'] } })), /static assets only/);
  assert.throws(() => workerSettings(config({ assets: { base_path: '/math-test', binding: 'ASSETS' } })), /static assets only/);
  assert.throws(() => workerSettings(config({ routes: ['mqgrader.ro/math-test/*'] })), /without its slash/);
  assert.throws(() => workerSettings(config({ routes: ['mqgrader.ro/other/*'] })), /no route/);
  assert.throws(() => workerSettings(config({ workers_dev: true })), /workers_dev/);
  assert.throws(() => workerSettings(config({ preview_urls: undefined })), /preview_urls/);
  assert.throws(() => workerSettings(config({ assets: {} })), /base_path/);
});

test('parseJsonc: comments, trailing commas, and // inside strings', () => {
  const parsed = parseJsonc('{\n  // a comment\n  "url": "https://a.b/c", /* block */\n  "list": [1, 2,],\n}\n');
  assert.deepEqual(parsed, { url: 'https://a.b/c', list: [1, 2] });
  assert.deepEqual(parseJsonc('{"q": "say \\"//\\" here"}'), { q: 'say "//" here' });
});

test('prefixHeaders: path rules get the base path; pages.dev and admin rules go', () => {
  const text = [
    '# comment', 'https://:version.:project.pages.dev/*', '  X-Robots-Tag: noindex',
    '/tm25mlg/*', '  X-Robots-Tag: noindex', '  Cache-Control: no-store',
    '/materiale/pdf/a-1.pdf', '  Link: <https://x/materiale/a-1>; rel="canonical"', '',
  ].join('\n');
  assert.deepEqual(prefixHeaders(text, '/math-test').split('\n'), [
    '# comment', '# (left out: https://:version.:project.pages.dev/*)',
    '# (left out: /tm25mlg/*)',
    '/math-test/materiale/pdf/a-1.pdf', '  Link: <https://x/materiale/a-1>; rel="canonical"', '',
  ]);
  assert.throws(() => prefixHeaders('weird-rule\n', '/math-test'), /unexpected rule/);
});

test('takeRule: takes one exact rule out with its lines', () => {
  const text = '/a/*\n  X: 1\n/a/b\n  Y: 2\n# c\n/a/*.pdf\n  Z: 3\n';
  assert.deepEqual(takeRule(text, '/a/*'), { text: '/a/b\n  Y: 2\n# c\n/a/*.pdf\n  Z: 3\n', lines: ['  X: 1'] });
  assert.deepEqual(takeRule(text, '/none'), { text, lines: [] });
});

test('prefixRedirects: source and target get the base path; the status stays', () => {
  const text = '# c\n/materiale/old /materiale/new-1 301\n/data/materials.source.json / 302\n/x https://example.com/y 301\n';
  assert.equal(
    prefixRedirects(text, '/math-test'),
    '# c\n/math-test/materiale/old /math-test/materiale/new-1 301\n/math-test/data/materials.source.json /math-test/ 302\n/math-test/x https://example.com/y 301\n',
  );
});

test('isPublicPath: pages and assets in; admin, sources and tools out', () => {
  for (const p of ['index.html', 'clasa-9.html', '404.html', 'en/clasa-9.html', 'materiale/a-1.html',
    'materiale/pdf/a-1.pdf', 'assets/js/site.js', 'data/materials.json', 'data/results/a-1.json',
    'robots.txt', 'sitemap.xml', 'llms.txt', '_headers']) {
    assert.ok(isPublicPath(p), p);
  }
  for (const p of ['tm25mlg/index.html', 'tm25mlg/admin.js', 'tm25mlg/rezultate.html', 'tm25mlg/raspunsuri/a-1.html',
    'tm25mlg.html', 'data/materials.source.json', 'tools/build_pages.mjs', 'functions/tm25mlg/api/save.js',
    'tests/validate.mjs', 'docs/a.html', 'video/x.py', 'AGENTS.md', 'README.md', 'package.json',
    'wrangler.jsonc', '.github/workflows/visibility.yml', 'BingSiteAuth.xml', '_routes.json',
    'materiale/notes.md', '.dev.vars', 'en/.hidden.html']) {
    assert.ok(!isPublicPath(p), p);
  }
  assert.ok(isAdminPath('/tm25mlg/*') && isAdminPath('tm25mlg') && !isAdminPath('materiale/tm25mlg-notes.html'));
});

test('inlineScriptHashes: running scripts only, hashed with LF line ends', () => {
  const code = 'var a = 1;\nvar b = 2;';
  const want = `'sha256-${createHash('sha256').update(code).digest('base64')}'`;
  const html = [
    `<script>${code.replace(/\n/g, '\r\n')}</script>`,
    '<script src="x.js"></script>',
    '<script type="application/ld+json">{"a":1}</script>',
    `<script type="module">${code}</script>`,
  ].join('\n');
  assert.deepEqual(inlineScriptHashes([html]), [want]);
});

test('checkPinnedHashes: names new and unused hashes', () => {
  const found = inlineScripts([['a.html', '<script>x()</script>'], ['b.html', '<script>y()</script>']]);
  const [hx, hy] = [...found.keys()];
  assert.deepEqual(checkPinnedHashes(found, { [hx]: 'a.html', [hy]: 'b.html' }), { unknown: [], unused: [] });
  assert.deepEqual(checkPinnedHashes(found, { [hx]: 'a.html', "'sha256-old='": 'c.html' }), { unknown: [hy], unused: ["'sha256-old='"] });
});

test('headersLimitErrors: more than 100 rules or a line over 2,000 characters', () => {
  const ok = Array.from({ length: MAX_HEADER_RULES }, (_, i) => `/p${i}\n  X: 1`).join('\n');
  assert.deepEqual(headersLimitErrors(ok), []);
  assert.equal(headersLimitErrors(`${ok}\n/one-more\n  X: 1`).length, 1);
  assert.match(headersLimitErrors(`/a\n  X: ${'y'.repeat(MAX_LINE_LENGTH)}`)[0], /line 2 has/);
});

test('buildCsp: no inline or wildcard scripts, exact KaTeX files, YouTube frames only', () => {
  const csp = buildCsp({ siteUrl: 'https://mqgrader.ro/math-test/', katexVersion: '0.18.1', scriptHashes: ["'sha256-abc='"] });
  const directives = Object.fromEntries(csp.split('; ').map((d) => [d.split(' ')[0], d.split(' ').slice(1)]));
  assert.deepEqual(directives['default-src'], ["'none'"]);
  assert.deepEqual(directives['script-src'], [
    'https://mqgrader.ro/math-test/assets/js/',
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
  // The site serves its own fonts: the policy lets in none from Google.
  assert.doesNotMatch(csp, /fonts\.(googleapis|gstatic)\.com/);
});

// The real build, once, for the checks below.
const BUILD_OPTS = {
  root: ROOT,
  settings: SETTINGS,
  siteUrl: SETTINGS.siteUrl,
  buildSite: pages.buildSite,
  katexVersion: pages.KATEX_VERSION,
};
const result = buildWorkerSite({ ...BUILD_OPTS, outDir: OUT, pinned: PINNED });
const FILES = listFiles(OUT);
const read = (p) => readFileSync(join(OUT, ...p.split('/')), 'utf8');
const HTML = FILES.filter((p) => p.endsWith('.html'));

test('build: refuses to write outside the repository or over it', () => {
  assert.throws(() => buildWorkerSite({ ...BUILD_OPTS, outDir: ROOT, pinned: null }), /refusing/);
  assert.throws(() => buildWorkerSite({ ...BUILD_OPTS, outDir: join(ROOT, '..', 'elsewhere'), pinned: null }), /refusing/);
});

test('build: no admin file reaches the Worker copy', () => {
  const admin = FILES.filter((p) => /(^|\/)tm25mlg/i.test(p));
  assert.deepEqual(admin, []);
  // The copy wrangler uploads, when a local build made one.
  const deployDir = join(ROOT, OUT_DIR);
  if (existsSync(deployDir)) assert.deepEqual(listFiles(deployDir).filter((p) => /(^|\/)tm25mlg/i.test(p)), []);
  assert.doesNotMatch(read('_headers'), new RegExp(`^${esc(BASE)}/tm25mlg`, 'm'));
});

test('build: only public files, and every public page of the live site', () => {
  for (const file of FILES) assert.ok(isPublicPath(file), `not public: ${file}`);
  assert.ok(!FILES.includes('data/materials.source.json'));
  for (const file of ['index.html', 'clasa-9.html', 'en/index.html', 'cautare.html', '404.html', 'en/404.html',
    'data/materials.json', 'sitemap.xml', 'llms.txt', '_headers', '_redirects']) {
    assert.ok(FILES.includes(file), `missing: ${file}`);
  }
  for (const dir of ['materiale', 'en/materiale', 'materiale/pdf', 'data/results']) {
    const live = readdirSync(join(ROOT, ...dir.split('/'))).filter((n) => !n.startsWith('.') && !statSync(join(ROOT, ...dir.split('/'), n)).isDirectory());
    for (const name of live) assert.ok(FILES.includes(`${dir}/${name}`), `missing: ${dir}/${name}`);
  }
});

test('build: every address names the Worker site, never the old host', () => {
  assert.equal(result.stale.length, 0, `old host in: ${result.stale.join(', ')}`);
  const canonical = /<link rel="canonical" href="([^"]+)"/.exec(read('clasa-9.html'));
  assert.equal(canonical[1], `${SITE}clasa-9`);
  const hreflang = /<link rel="alternate" hreflang="en" href="([^"]+)"/.exec(read('clasa-9.html'));
  assert.equal(hreflang[1], `${SITE}en/clasa-9`);
  assert.match(read('sitemap.xml'), new RegExp(`<loc>${esc(SITE)}</loc>`));
  for (const loc of read('sitemap.xml').matchAll(/<loc>([^<]+)<\/loc>|href="(https:[^"]+)"/g)) {
    assert.ok((loc[1] || loc[2]).startsWith(SITE), `sitemap address outside the site: ${loc[1] || loc[2]}`);
  }
  assert.match(read('robots.txt'), new RegExp(`Sitemap: ${esc(SITE)}sitemap\\.xml`));
  assert.match(read('llms.txt'), new RegExp(`${esc(SITE)}clasa-9`));
  assert.match(read('llms-full.txt'), new RegExp(esc(SITE)));
  // Every PDF canonical points to its page on the site.
  const links = [...read('_headers').matchAll(/Link: <([^>]+)>; rel="canonical"/g)].map((m) => m[1]);
  assert.ok(links.length > 0);
  for (const link of links) assert.match(link, new RegExp(`^${esc(SITE)}materiale/[a-z0-9-]+$`));
  // The old host is gone from every file of the copy (the admin is not in it).
  for (const file of FILES.filter((p) => /\.(html|xml|txt|json|webmanifest)$/.test(p) || p.startsWith('_'))) {
    assert.doesNotMatch(read(file), /lauramiron\.mqgrader\.ro/, file);
  }
});

test('build: the committed live files are untouched', () => {
  assert.match(readFileSync(join(ROOT, 'sitemap.xml'), 'utf8'), /<loc>https:\/\/lauramiron\.mqgrader\.ro\/<\/loc>/);
  assert.doesNotMatch(readFileSync(join(ROOT, '_headers'), 'utf8'), /math-test/);
});

test('build: _headers rules sit under the base path, with the CSP; PDFs drop the CSP after it', () => {
  const headers = read('_headers');
  for (const rule of ruleLines(headers)) assert.ok(rule.startsWith(`${BASE}/`), `rule outside the base path: ${rule}`);
  const rules = ruleLines(headers);
  const site = rules.indexOf(`${BASE}/*`);
  const pdf = rules.indexOf(`${BASE}/materiale/pdf/*`);
  assert.ok(site >= 0 && pdf > site, 'the PDF rule comes after the site rule');
  assert.equal(rules.filter((r) => r === `${BASE}/materiale/pdf/*`).length, 1, 'one PDF rule: Cloudflare merges same-path rules');
  // /math is indexed: no noindex on the site rule (the test folder had one).
  assert.match(headers, new RegExp(`\\n${esc(BASE)}/\\*\\n {2}Content-Security-Policy: default-src 'none'; [^\\n]+\\n {2}X-Content-Type-Options: nosniff\\n`));
  assert.match(headers, new RegExp(`\\n${esc(BASE)}/materiale/pdf/\\*\\n {2}Cache-Control: public, max-age=86400\\n {2}! Content-Security-Policy\\n`));
  // Only the internal paths the live Pages site keeps out of search are noindex.
  const noindexRules = [];
  let current = null;
  for (const line of headers.split('\n')) {
    if (line && !line.startsWith('#') && !/^\s/.test(line)) current = line;
    else if (line.trim() === 'X-Robots-Tag: noindex') noindexRules.push(current);
  }
  const live = [];
  current = null;
  for (const line of readFileSync(join(ROOT, '_headers'), 'utf8').split('\n')) {
    if (line && !line.startsWith('#') && !/^\s/.test(line)) current = line;
    else if (line.trim() === 'X-Robots-Tag: noindex' && current.startsWith('/') && !current.startsWith('/tm25mlg')) live.push(`${BASE}${current}`);
  }
  assert.deepEqual(noindexRules, live);
  assert.ok(!noindexRules.some((r) => r.startsWith(`${BASE}/materiale`)), 'pages and PDFs stay indexable, as on the live site');
  assert.equal(headers.match(/Content-Security-Policy:/g).length, 1, 'one policy: two would both apply');
});

test('_headers of both builds stay within Cloudflare limits', () => {
  assert.deepEqual(headersLimitErrors(readFileSync(join(ROOT, '_headers'), 'utf8')), [], 'Pages _headers');
  assert.deepEqual(headersLimitErrors(read('_headers')), [], 'Worker _headers');
});

test('Pages _headers keeps the Worker configuration out of search', () => {
  assert.match(readFileSync(join(ROOT, '_headers'), 'utf8'), /\n\/wrangler\.jsonc\n {2}X-Robots-Tag: noindex\n/);
});

test('build: _redirects send every path within the base path', () => {
  const lines = read('_redirects').split('\n').filter((l) => l && !l.startsWith('#'));
  assert.ok(lines.length > 0);
  for (const line of lines) {
    const [from, to, status] = line.split(' ');
    assert.ok(from.startsWith(`${BASE}/`), line);
    assert.ok(to.startsWith(`${BASE}/`), line);
    assert.match(status, /^30[12]$/);
  }
  assert.ok(lines.includes(`${BASE}/data/materials.source.json ${BASE}/ 302`));
});

test('CSP: the inline scripts are exactly the pinned list', () => {
  const found = inlineScripts(HTML.map((f) => [f, read(f)]));
  const { unknown, unused } = checkPinnedHashes(found, PINNED);
  assert.deepEqual(unknown, [], 'a new inline script: review it, then run node tools/build_worker.mjs --write-hashes');
  assert.deepEqual(unused, [], 'a pinned hash no longer used: run node tools/build_worker.mjs --write-hashes');
  assert.deepEqual(result.scriptHashes, Object.keys(PINNED).sort());
});

test('build: a new inline script stops the build', () => {
  const [first] = Object.keys(PINNED);
  const fewer = { ...PINNED };
  delete fewer[first];
  assert.throws(() => buildWorkerSite({ ...BUILD_OPTS, outDir: OUT, pinned: fewer }), /new inline script/);
  // Leave the full build in place for the other tests.
  buildWorkerSite({ ...BUILD_OPTS, outDir: OUT, pinned: PINNED });
});

test('build: the CSP allows every script the pages load, and nothing else', () => {
  const scriptSrc = result.csp.split('; ').find((d) => d.startsWith('script-src ')).split(' ').slice(1);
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
      }
    }
    assert.doesNotMatch(html, /\son[a-z]+="/, `${file}: an inline event handler would be blocked`);
  }
  assert.ok(!scriptSrc.includes("'unsafe-inline'"));
  assert.ok(!scriptSrc.includes("'self'"), "'self' would allow every script of mqgrader.ro");
});
