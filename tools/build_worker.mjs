// The public copy of the site for the Cloudflare Worker (wrangler.jsonc):
// a folder of mqgrader.ro instead of the lauramiron.mqgrader.ro host.
//
// The Worker serves static assets only. The admin (tm25mlg/) never goes into
// it: it stays on the Pages project at lauramiron.mqgrader.ro/tm25mlg/, behind
// its own Access application. On the shared mqgrader.ro origin, the Access
// cookie would reach every mqgrader.ro page, so one bad script there could
// read the answer keys and save to the repository.
//
// The committed files stay the live build of the Pages project. This tool
// writes a separate copy into .worker-dist/ (gitignored):
// - only public files (an allow-list: no admin, tools, tests, docs, functions,
//   video sources, data/materials.source.json or Markdown);
// - every generated page again, with SITE_URL = https://<route host><base_path>/
//   (canonical, hreflang, Open Graph, JSON-LD, sitemap, llms.txt);
// - _headers and _redirects with the base path in front of every rule: under
//   assets.base_path, Cloudflare matches both files against the full public
//   path (/math-test/clasa-9), and a redirect target is not prefixed for us;
// - a content security policy for every page (not the PDFs: the browser PDF
//   viewer needs none), and X-Robots-Tag: noindex on every address unless the
//   base path is the real one (/math).
//
// Inline scripts: the CSP allows only the sha256 hashes pinned in
// tools/worker-csp-hashes.json. A new or changed inline script stops the
// build; review it, then run --write-hashes to pin it.
//
// Run: node tools/build_worker.mjs                  (wrangler runs it on deploy)
//      node tools/build_worker.mjs --write-hashes   (pin the inline scripts)
//      node tools/build_worker.mjs --site-url http://localhost:8787/math-test/
//                                                  (local wrangler dev only)
import { readFileSync, writeFileSync, mkdirSync, readdirSync, statSync, rmSync, copyFileSync } from 'node:fs';
import { join, dirname, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createHash } from 'node:crypto';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
export const OUT_DIR = '.worker-dist';
export const HASHES_FILE = 'tools/worker-csp-hashes.json';

// The base path that search engines may index. Every other one (the test
// path) sends noindex on every address.
export const INDEXED_BASE_PATH = '/math';

// The admin folder: never part of the Worker copy (see the top of this file).
export const ADMIN_PREFIX = 'tm25mlg';

// Cloudflare reads at most this many _headers rules and this many characters
// per line; it skips the rest without failing the deploy.
export const MAX_HEADER_RULES = 100;
export const MAX_LINE_LENGTH = 2000;

// Public files at the site root. BingSiteAuth.xml is left out: it verifies a
// host, and a folder cannot verify one.
const ROOT_FILES = new Set([
  'favicon.ico', 'favicon.svg', 'apple-touch-icon.png', 'site.webmanifest',
  'robots.txt', 'sitemap.xml', 'sitemap.xsl', 'llms.txt', 'llms-full.txt',
]);
// Public folders, copied whole (minus dot-files and Markdown).
const PUBLIC_DIRS = ['assets', 'en', 'materiale', 'data/results'];
const PUBLIC_DATA_FILES = new Set(['data/materials.json']);

export function isAdminPath(path) {
  const first = path.replace(/^\/+/, '').split('/')[0];
  return first === ADMIN_PREFIX || first.startsWith(`${ADMIN_PREFIX}.`);
}

// True when a repository path (forward slashes) belongs in the public copy.
export function isPublicPath(path) {
  const parts = path.split('/');
  if (parts.some((p) => p.startsWith('.'))) return false;
  if (/\.md$/i.test(path)) return false;
  if (isAdminPath(path)) return false;
  if (parts.length === 1) return ROOT_FILES.has(path) || /\.html$/.test(path) || path === '_headers' || path === '_redirects';
  if (PUBLIC_DATA_FILES.has(path)) return true;
  return PUBLIC_DIRS.some((dir) => path.startsWith(`${dir}/`));
}

// JSON with comments and trailing commas (wrangler.jsonc), without a library.
export function parseJsonc(text) {
  let out = '';
  let inString = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (inString) {
      out += c;
      if (c === '\\') out += text[++i] ?? '';
      else if (c === '"') inString = false;
    } else if (c === '"') {
      inString = true;
      out += c;
    } else if (c === '/' && text[i + 1] === '/') {
      while (i < text.length && text[i] !== '\n') i++;
      out += '\n';
    } else if (c === '/' && text[i + 1] === '*') {
      i += 2;
      while (i < text.length && !(text[i] === '*' && text[i + 1] === '/')) i++;
      i++;
    } else {
      out += c;
    }
  }
  return JSON.parse(out.replace(/,(\s*[}\]])/g, '$1'));
}

// Reads the base path and the host from the Wrangler configuration, and
// checks that it is a static-assets-only Worker on the routes of that folder.
export function workerSettings(config) {
  const assets = config.assets || {};
  const raw = String(assets.base_path || '');
  const basePath = `/${raw.split('/').filter(Boolean).join('/')}`;
  if (basePath === '/') throw new Error('assets.base_path is not set');
  const patterns = (config.routes || []).map((r) => (typeof r === 'string' ? r : r.pattern));
  const splat = patterns.find((p) => p.endsWith(`${basePath}/*`));
  if (!splat) throw new Error(`no route "<host>${basePath}/*" in routes`);
  const host = splat.slice(0, -`${basePath}/*`.length);
  if (!/^[a-z0-9.-]+$/i.test(host)) throw new Error(`bad route host: ${host}`);
  if (!patterns.includes(`${host}${basePath}`)) throw new Error(`no route "${host}${basePath}" for the folder without its slash`);
  if (config.main !== undefined || assets.run_worker_first !== undefined || assets.binding !== undefined) {
    throw new Error('the Worker serves static assets only: no main, run_worker_first or assets binding');
  }
  if (config.workers_dev !== false || config.preview_urls !== false) {
    throw new Error('workers_dev and preview_urls must be false: the site must answer only on its route');
  }
  return { basePath, host, siteUrl: `https://${host}${basePath}/`, noindex: basePath !== INDEXED_BASE_PATH };
}

export function readWorkerSettings(root = ROOT) {
  return workerSettings(parseJsonc(readFileSync(join(root, 'wrangler.jsonc'), 'utf8')));
}

// _headers: the base path in front of every path rule. Rules for a full URL
// (the pages.dev preview rule) are Pages-only, and admin rules have no files
// here: both are dropped with their lines.
export function prefixHeaders(text, basePath) {
  const out = [];
  let dropping = false;
  for (const line of text.split('\n')) {
    if (line === '' || line.startsWith('#')) {
      out.push(line);
      continue;
    }
    if (/^\s/.test(line)) {
      if (!dropping) out.push(line);
      continue;
    }
    dropping = /^https?:\/\//.test(line) || isAdminPath(line);
    if (dropping) {
      out.push(`# (left out: ${line})`);
      continue;
    }
    if (!line.startsWith('/')) throw new Error(`_headers: unexpected rule ${line}`);
    out.push(basePath + line);
  }
  return out.join('\n');
}

// _redirects: "<from> <to> <status>"; both paths get the base path.
export function prefixRedirects(text, basePath) {
  return text.split('\n').map((line) => {
    if (line === '' || line.startsWith('#')) return line;
    const parts = line.trim().split(/\s+/);
    if (parts.length < 2) throw new Error(`_redirects: bad line ${line}`);
    return parts.map((p, i) => (i < 2 && p.startsWith('/') ? basePath + p : p)).join(' ');
  }).join('\n');
}

// Problems Cloudflare would skip silently: too many rules, too long a line.
export function headersLimitErrors(text) {
  const errors = [];
  const lines = text.split('\n');
  const rules = lines.filter((l) => l && !l.startsWith('#') && !/^\s/.test(l));
  if (rules.length > MAX_HEADER_RULES) errors.push(`${rules.length} rules (Cloudflare reads ${MAX_HEADER_RULES})`);
  lines.forEach((l, i) => {
    if (l.length > MAX_LINE_LENGTH) errors.push(`line ${i + 1} has ${l.length} characters (Cloudflare reads ${MAX_LINE_LENGTH})`);
  });
  return errors;
}

// The inline scripts that run, as Map<"'sha256-…'", [files]>. JSON-LD and
// other data blocks never run, so the policy does not need them. The HTML
// parser turns CRLF into LF before the browser hashes a script, so the text
// is hashed with LF line ends.
export function inlineScripts(files) {
  const found = new Map();
  for (const [file, html] of files) {
    for (const m of html.matchAll(/<script(\s[^>]*)?>([\s\S]*?)<\/script\s*>/gi)) {
      const attrs = m[1] || '';
      if (/\ssrc\s*=/i.test(attrs)) continue;
      const type = /\stype\s*=\s*["']?([^"'\s>]+)/i.exec(attrs);
      if (type && !/^(text\/javascript|module|application\/javascript)$/i.test(type[1])) continue;
      const code = m[2].replace(/\r\n?/g, '\n');
      const hash = `'sha256-${createHash('sha256').update(code, 'utf8').digest('base64')}'`;
      if (!found.has(hash)) found.set(hash, []);
      found.get(hash).push(file);
    }
  }
  return found;
}

export function inlineScriptHashes(htmlTexts) {
  return [...inlineScripts(htmlTexts.map((html, i) => [String(i), html])).keys()].sort();
}

// Compares the inline scripts of the build with the pinned list.
export function checkPinnedHashes(found, pinned) {
  const unknown = [...found.keys()].filter((h) => !Object.prototype.hasOwnProperty.call(pinned, h));
  const unused = Object.keys(pinned).filter((h) => !found.has(h));
  return { unknown, unused };
}

export function pinnedHashesJson(found) {
  const out = {};
  for (const hash of [...found.keys()].sort()) {
    const files = found.get(hash);
    out[hash] = files.length === 1 ? files[0] : `${files[0]} and ${files.length - 1} more`;
  }
  return `${JSON.stringify(out, null, 2)}\n`;
}

// The content security policy of every page under the base path. The site
// shares its origin with the MQGrader app, so scripts are limited to the
// site's own script folder, the exact KaTeX files (the pages also carry SRI
// hashes for them) and the pinned inline scripts.
export function buildCsp({ siteUrl, katexVersion, scriptHashes }) {
  const katex = `https://cdn.jsdelivr.net/npm/katex@${katexVersion}/dist/`;
  return [
    "default-src 'none'",
    // sitemap.xsl: browsers check an XSLT stylesheet against script-src.
    `script-src ${siteUrl}assets/js/ ${siteUrl}sitemap.xsl ${katex}katex.min.js ${katex}contrib/auto-render.min.js ${scriptHashes.join(' ')}`.trim(),
    // KaTeX output and the page scripts set inline styles.
    `style-src ${siteUrl} 'unsafe-inline' https://fonts.googleapis.com ${katex}katex.min.css`,
    `font-src ${siteUrl} https://fonts.gstatic.com ${katex}fonts/`,
    `img-src ${siteUrl} data: https://i.ytimg.com`,
    `connect-src ${siteUrl}`,
    'frame-src https://www.youtube-nocookie.com',
    `manifest-src ${siteUrl}`,
    `form-action ${siteUrl}`,
    "base-uri 'none'",
    "object-src 'none'",
    "frame-ancestors 'none'",
  ].join('; ');
}

// Takes the rule for one exact path out of a _headers text: { text, lines }
// with the rule's header lines, or no lines when the rule is not there.
export function takeRule(text, path) {
  const out = [];
  const lines = [];
  let inRule = false;
  for (const line of text.split('\n')) {
    if (line && !line.startsWith('#') && !/^\s/.test(line)) inRule = line === path;
    else if (line === '' || line.startsWith('#')) inRule = false;
    if (inRule) {
      if (line !== path) lines.push(line);
    } else {
      out.push(line);
    }
  }
  return { text: out.join('\n'), lines };
}

// The rules the Worker build adds after the prefixed Pages rules. Order
// matters: matching rules apply in file order, and Cloudflare merges two
// rules for the same path into the place of the first one. So the PDF rule
// comes here, after the site rule, holding the lines of the Pages PDF rule
// (pdfLines) too: its "! Content-Security-Policy" then removes the policy
// the site rule set.
export function workerHeaderRules({ basePath, noindex, csp, pdfLines = [] }) {
  return [
    '# Worker build: every address of the site.',
    `${basePath}/*`,
    ...(noindex ? ['  X-Robots-Tag: noindex'] : []),
    `  Content-Security-Policy: ${csp}`,
    '  X-Content-Type-Options: nosniff',
    '# The browser PDF viewer does not work under the page policy.',
    `${basePath}/materiale/pdf/*`,
    ...pdfLines,
    '  ! Content-Security-Policy',
    '',
  ].join('\n');
}

function listFiles(root, dir = '', out = []) {
  for (const name of readdirSync(join(root, dir))) {
    const rel = dir ? `${dir}/${name}` : name;
    if (statSync(join(root, rel)).isDirectory()) {
      if (!name.startsWith('.') && name !== 'node_modules') listFiles(root, rel, out);
    } else {
      out.push(rel);
    }
  }
  return out;
}

export function readPinnedHashes(root = ROOT) {
  return JSON.parse(readFileSync(join(root, ...HASHES_FILE.split('/')), 'utf8'));
}

// Builds the public copy in outDir. buildSite comes from build_pages.mjs,
// loaded with MATH_SITE_URL set to the Worker address. pinned: the
// hash -> file map of tools/worker-csp-hashes.json, or null to skip the check.
export function buildWorkerSite({ root, outDir, settings, siteUrl, buildSite, katexVersion, pinned }) {
  const out = resolve(outDir);
  if (out === resolve(root) || !out.startsWith(resolve(root) + sep)) {
    throw new Error(`refusing to write outside the repository folder: ${out}`);
  }
  rmSync(out, { recursive: true, force: true });
  const write = (path, content) => {
    const abs = join(out, ...path.split('/'));
    mkdirSync(dirname(abs), { recursive: true });
    if (content === undefined) copyFileSync(join(root, ...path.split('/')), abs);
    else writeFileSync(abs, content);
  };
  const files = listFiles(root).filter(isPublicPath).filter((p) => p !== '_headers' && p !== '_redirects');
  for (const file of files) write(file);
  const generated = buildSite(root);
  for (const [file, content] of generated) {
    if (file === '_headers' || file === '_redirects') continue;
    if (isPublicPath(file)) write(file, content);
  }
  const outFiles = listFiles(out);
  const admin = outFiles.filter(isAdminPath);
  if (admin.length) throw new Error(`admin files reached the Worker copy: ${admin.join(', ')}`);
  const html = outFiles.filter((p) => p.endsWith('.html')).map((p) => [p, readFileSync(join(out, ...p.split('/')), 'utf8')]);
  const scripts = inlineScripts(html);
  const check = pinned ? checkPinnedHashes(scripts, pinned) : { unknown: [], unused: [] };
  if (check.unknown.length) {
    const list = check.unknown.map((h) => `  ${h} in ${scripts.get(h).join(', ')}`).join('\n');
    throw new Error(`new inline script(s), not in ${HASHES_FILE}:\n${list}\nReview them, then run: node tools/build_worker.mjs --write-hashes`);
  }
  const scriptHashes = [...scripts.keys()].sort();
  const csp = buildCsp({ siteUrl, katexVersion, scriptHashes });
  const { basePath, noindex } = settings;
  const pdfRule = takeRule(prefixHeaders(generated.get('_headers'), basePath), `${basePath}/materiale/pdf/*`);
  const headers = pdfRule.text.replace(/\n*$/, '\n') + workerHeaderRules({ basePath, noindex, csp, pdfLines: pdfRule.lines });
  const limits = headersLimitErrors(headers);
  if (limits.length) throw new Error(`_headers is over Cloudflare's limits: ${limits.join('; ')}`);
  write('_headers', headers);
  write('_redirects', prefixRedirects(generated.get('_redirects'), basePath));
  const stale = listFiles(out).filter((p) => /\.(html|xml|txt|json)$/.test(p))
    .filter((p) => readFileSync(join(out, ...p.split('/')), 'utf8').includes('lauramiron.mqgrader.ro'));
  return { files: listFiles(out).length, scripts, scriptHashes, unused: check.unused, csp, stale };
}

function argValue(name) {
  const i = process.argv.indexOf(name);
  return i === -1 ? null : process.argv[i + 1];
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const settings = readWorkerSettings(ROOT);
  const siteUrl = argValue('--site-url') || settings.siteUrl;
  const writeHashes = process.argv.includes('--write-hashes');
  process.env.MATH_SITE_URL = siteUrl;
  const pages = await import('./build_pages.mjs');
  if (pages.SITE_URL !== siteUrl) throw new Error('build_pages.mjs did not take MATH_SITE_URL');
  const result = buildWorkerSite({
    root: ROOT,
    outDir: join(ROOT, OUT_DIR),
    settings,
    siteUrl,
    buildSite: pages.buildSite,
    katexVersion: pages.KATEX_VERSION,
    pinned: writeHashes ? null : readPinnedHashes(ROOT),
  });
  if (writeHashes) {
    writeFileSync(join(ROOT, ...HASHES_FILE.split('/')), pinnedHashesJson(result.scripts));
    console.log(`WROTE ${HASHES_FILE}: ${result.scriptHashes.length} inline script hashes`);
  }
  console.log(`WORKER BUILD: ${result.files} files in ${OUT_DIR}/ for ${siteUrl}`);
  console.log(`  base path ${settings.basePath}, noindex ${settings.noindex ? 'on' : 'off'}, ${result.scriptHashes.length} inline script hashes`);
  if (result.unused.length) console.log(`  NOTE: ${result.unused.length} pinned hash(es) no longer used; run --write-hashes to drop them`);
  if (result.stale.length) {
    console.log(`  NOTE: ${result.stale.length} file(s) still name lauramiron.mqgrader.ro (hand-written text):`);
    for (const f of result.stale) console.log(`    - ${f}`);
  }
}
