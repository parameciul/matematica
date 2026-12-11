// Tests for the Worker script (worker/index.mjs): the admin API under a base
// path of mqgrader.ro. The Access JWT checks use a test RSA key made by Node
// WebCrypto; global fetch is replaced by a stub for the Access certs and
// GitHub. Run: npm test (do not use node --test tests/ on this machine)
import { test, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import worker, { sameOriginWriteError } from '../worker/index.mjs';
import { clearCertCache } from '../functions/tm25mlg/api/_middleware.js';

const TEAM = 'team.cloudflareaccess.com';
const AUD = 'aud-tag-123';
const ORIGIN = 'https://mqgrader.ro';
const API = `${ORIGIN}/math-test/tm25mlg/api`;
const ADMIN_PAGE = `${ORIGIN}/math-test/tm25mlg/`;
const SOURCE = '{"materials":[]}';

let assetCalls;
let githubCalls;
let realFetch;

function env(over = {}) {
  return {
    ACCESS_TEAM_DOMAIN: TEAM,
    ACCESS_AUD: AUD,
    ADMIN_EMAILS: 'laura@example.ro',
    GITHUB_TOKEN: 'token-for-tests',
    DATA_BRANCH: 'main',
    ASSETS: {
      fetch: async (request) => {
        assetCalls.push(request.url);
        return new Response('static', { status: 200 });
      },
    },
    ...over,
  };
}

const b64urlJson = (obj) => Buffer.from(JSON.stringify(obj), 'utf8').toString('base64url');

let keys = null;
async function testKeys() {
  if (keys) return keys;
  const pair = await crypto.subtle.generateKey(
    { name: 'RSASSA-PKCS1-v1_5', modulusLength: 2048, publicExponent: new Uint8Array([1, 0, 1]), hash: 'SHA-256' },
    true,
    ['sign', 'verify'],
  );
  keys = {
    pub: { ...(await crypto.subtle.exportKey('jwk', pair.publicKey)), kid: 'test-key' },
    priv: pair.privateKey,
  };
  return keys;
}

async function token(over = {}) {
  const { priv } = await testKeys();
  const now = Math.floor(Date.now() / 1000);
  const payload = { iss: `https://${TEAM}`, aud: [AUD], exp: now + 300, email: 'laura@example.ro', ...over };
  const input = `${b64urlJson({ alg: 'RS256', kid: 'test-key', typ: 'JWT' })}.${b64urlJson(payload)}`;
  const sig = await crypto.subtle.sign('RSASSA-PKCS1-v1_5', priv, new TextEncoder().encode(input));
  return `${input}.${Buffer.from(sig).toString('base64url')}`;
}

beforeEach(() => {
  clearCertCache();
  assetCalls = [];
  githubCalls = [];
  realFetch = globalThis.fetch;
  globalThis.fetch = async (url, init) => {
    const href = String(url);
    if (href === `https://${TEAM}/cdn-cgi/access/certs`) {
      const { pub } = await testKeys();
      return new Response(JSON.stringify({ keys: [pub] }), { status: 200 });
    }
    if (href.startsWith('https://api.github.com/')) {
      githubCalls.push({ href, init });
      if (href.endsWith('/dispatches')) return new Response(null, { status: 204 });
      return new Response(SOURCE, { status: 200 });
    }
    throw new Error(`unexpected fetch ${href}`);
  };
});

afterEach(() => {
  globalThis.fetch = realFetch;
});

async function get(path, headers = {}) {
  return worker.fetch(new Request(`${API}/${path}`, { headers }), env());
}

async function save(headers, body = { changes: [{ uid: '1005', state: 'hidden' }] }, url = `${API}/save`, envOver = {}) {
  const request = new Request(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', ...headers },
    body: JSON.stringify(body),
  });
  return worker.fetch(request, env(envOver));
}

function assertApiHeaders(res) {
  assert.equal(res.headers.get('Cache-Control'), 'no-store');
  assert.equal(res.headers.get('X-Robots-Tag'), 'noindex');
  assert.equal(res.headers.get('X-Content-Type-Options'), 'nosniff');
  assert.match(res.headers.get('Content-Security-Policy'), /default-src 'none'/);
}

test('a non-API address goes to the static assets untouched', async () => {
  const res = await worker.fetch(new Request(`${ORIGIN}/math-test/clasa-9`), env());
  assert.equal(await res.text(), 'static');
  assert.deepEqual(assetCalls, [`${ORIGIN}/math-test/clasa-9`]);
});

test('an encoded API address is not the API: it goes to the static assets', async () => {
  const res = await worker.fetch(new Request(`${ORIGIN}/math-test/tm25mlg/ap%69/materials`), env());
  assert.equal(await res.text(), 'static');
  assert.equal(githubCalls.length, 0);
});

test('materials: a valid login gets the source file, with the API headers', async () => {
  const res = await get('materials', { 'Cf-Access-Jwt-Assertion': await token() });
  assert.equal(res.status, 200);
  assert.equal(await res.text(), SOURCE);
  assertApiHeaders(res);
  assert.equal(githubCalls.length, 1);
  assert.match(githubCalls[0].href, /contents\/data\/materials\.source\.json\?ref=main$/);
});

test('no Access token: 403, and GitHub is never called', async () => {
  const res = await get('materials');
  assert.equal(res.status, 403);
  assert.equal(await res.text(), 'Missing Access login');
  assertApiHeaders(res);
  assert.equal(githubCalls.length, 0);
});

test('a wrong audience (another Access application) is refused', async () => {
  const res = await get('materials', { 'Cf-Access-Jwt-Assertion': await token({ aud: ['old-pages-app-aud'] }) });
  assert.equal(res.status, 403);
  assert.equal(await res.text(), 'Wrong login audience');
  assert.equal(githubCalls.length, 0);
});

test('a wrong email is refused', async () => {
  const res = await get('materials', { 'Cf-Access-Jwt-Assertion': await token({ email: 'teacher@example.ro' }) });
  assert.equal(res.status, 403);
  assert.equal(await res.text(), 'Unknown admin');
});

test('an expired or garbage token is refused', async () => {
  let res = await get('materials', { 'Cf-Access-Jwt-Assertion': await token({ exp: Math.floor(Date.now() / 1000) - 10 }) });
  assert.equal(res.status, 403);
  res = await get('materials', { 'Cf-Access-Jwt-Assertion': 'not.a.token' });
  assert.equal(res.status, 403);
});

test('missing settings refuse everything and name only the setting', async () => {
  const res = await worker.fetch(
    new Request(`${API}/materials`, { headers: { 'Cf-Access-Jwt-Assertion': await token() } }),
    env({ ACCESS_AUD: '' }),
  );
  assert.equal(res.status, 403);
  assert.equal(await res.text(), 'Access is not configured: ACCESS_AUD missing');
});

test('the login is checked before the route: no token on a bad route or method is 403', async () => {
  assert.equal((await get('nothing')).status, 403);
  const post = await worker.fetch(new Request(`${API}/materials`, { method: 'POST' }), env());
  assert.equal(post.status, 403);
});

test('with a login: unknown route 404, wrong method 405 with Allow', async () => {
  const auth = { 'Cf-Access-Jwt-Assertion': await token() };
  const unknown = await get('nothing', auth);
  assert.equal(unknown.status, 404);
  assertApiHeaders(unknown);
  const getSave = await get('save', auth);
  assert.equal(getSave.status, 405);
  assert.equal(getSave.headers.get('Allow'), 'POST');
  const postMaterials = await worker.fetch(new Request(`${API}/materials`, { method: 'POST', headers: auth }), env());
  assert.equal(postMaterials.status, 405);
  assert.equal(postMaterials.headers.get('Allow'), 'GET');
  const proto = await get('__proto__', auth);
  assert.equal(proto.status, 404);
  assert.equal(githubCalls.length, 0);
});

test('save: a same-origin write from the admin page sends one dispatch', async () => {
  const res = await save({ 'Cf-Access-Jwt-Assertion': await token(), Origin: ORIGIN, Referer: ADMIN_PAGE, 'Sec-Fetch-Site': 'same-origin' });
  assert.equal(res.status, 202);
  assertApiHeaders(res);
  assert.equal(githubCalls.length, 1);
  assert.match(githubCalls[0].href, /\/dispatches$/);
  const body = JSON.parse(githubCalls[0].init.body);
  assert.deepEqual(body.client_payload, { changes: [{ uid: '1005', state: 'hidden' }], branch: 'main' });
});

test('save: a page without a Referer still saves (the Origin check holds)', async () => {
  const res = await save({ 'Cf-Access-Jwt-Assertion': await token(), Origin: ORIGIN });
  assert.equal(res.status, 202);
});

test('save: a cross-origin write is refused before anything is sent', async () => {
  const res = await save({ 'Cf-Access-Jwt-Assertion': await token(), Origin: 'https://evil.example', Referer: 'https://evil.example/' });
  assert.equal(res.status, 403);
  assert.equal(await res.text(), 'Cross-site request');
  assert.equal(githubCalls.length, 0);
});

test('save: a write without an Origin header is refused', async () => {
  const res = await save({ 'Cf-Access-Jwt-Assertion': await token() });
  assert.equal(res.status, 403);
  assert.equal(githubCalls.length, 0);
});

test('save: Sec-Fetch-Site same-site (another subdomain) is refused', async () => {
  const res = await save({ 'Cf-Access-Jwt-Assertion': await token(), Origin: ORIGIN, 'Sec-Fetch-Site': 'same-site' });
  assert.equal(res.status, 403);
  assert.equal(githubCalls.length, 0);
});

test('save: a same-origin write from another app page (MQGrader /teacher/) is refused', async () => {
  const res = await save({ 'Cf-Access-Jwt-Assertion': await token(), Origin: ORIGIN, Referer: `${ORIGIN}/teacher/` });
  assert.equal(res.status, 403);
  assert.equal(await res.text(), 'Request not from the admin page');
  const sibling = await save({ 'Cf-Access-Jwt-Assertion': await token(), Origin: ORIGIN, Referer: `${ORIGIN}/math-test/clasa-9` });
  assert.equal(sibling.status, 403);
  assert.equal(githubCalls.length, 0);
});

test('save: a simple content type (a cross-site form could send it) is refused', async () => {
  const request = new Request(`${API}/save`, {
    method: 'POST',
    headers: { 'Content-Type': 'text/plain', 'Cf-Access-Jwt-Assertion': await token(), Origin: ORIGIN },
    body: JSON.stringify({ changes: [{ uid: '1005', state: 'hidden' }] }),
  });
  const res = await worker.fetch(request, env());
  assert.equal(res.status, 415);
  assert.equal(githubCalls.length, 0);
});

test('save: a bad payload is refused with 400 and nothing is sent', async () => {
  const res = await save({ 'Cf-Access-Jwt-Assertion': await token(), Origin: ORIGIN }, { changes: [{ uid: 'x', state: 'hidden' }] });
  assert.equal(res.status, 400);
  assert.equal(githubCalls.length, 0);
});

test('the base path is read from the address: /math works the same, with its own admin folder', async () => {
  const base = `${ORIGIN}/math/tm25mlg/api`;
  const ok = await save({ 'Cf-Access-Jwt-Assertion': await token(), Origin: ORIGIN, Referer: `${ORIGIN}/math/tm25mlg/` }, undefined, `${base}/save`);
  assert.equal(ok.status, 202);
  const wrongFolder = await save({ 'Cf-Access-Jwt-Assertion': await token(), Origin: ORIGIN, Referer: ADMIN_PAGE }, undefined, `${base}/save`);
  assert.equal(wrongFolder.status, 403);
});

test('sameOriginWriteError: a bad Referer URL is refused', () => {
  const request = new Request(`${API}/save`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Origin: ORIGIN, Referer: 'not a url' },
  });
  assert.deepEqual(sameOriginWriteError(request, '/math-test/tm25mlg/'), { status: 403, message: 'Cross-site request' });
});
