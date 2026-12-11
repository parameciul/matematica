// The Worker script of the site under a folder of mqgrader.ro (wrangler.jsonc).
// Static assets answer every request by themselves; this script runs only
// for <folder>/tm25mlg/api/* (assets.run_worker_first) and serves the admin
// API. It reuses the Pages Functions code in functions/tm25mlg/api/, so the
// Pages project and the Worker share one implementation until the move.
// Plain JavaScript, no npm dependencies; Wrangler bundles the imports.
import { authorize } from '../functions/tm25mlg/api/_middleware.js';
import { onRequestGet as materialsGet } from '../functions/tm25mlg/api/materials.js';
import { onRequestPost as savePost, crossSiteError } from '../functions/tm25mlg/api/save.js';

// "<folder>/tm25mlg/api/<route>": the folder part is whatever base path the
// route has (/math-test now, /math later), so the folder is not written here.
const API_RE = /^((?:\/[^/]+)*)\/tm25mlg\/api\/([^/]*)$/;

const ROUTES = {
  materials: { method: 'GET', handler: materialsGet },
  save: { method: 'POST', handler: savePost },
};

// _headers does not reach responses made by this script, so the API sets its
// own: never cached, never indexed, never rendered as a page.
const API_HEADERS = {
  'Cache-Control': 'no-store',
  'X-Robots-Tag': 'noindex',
  'X-Content-Type-Options': 'nosniff',
  'Content-Security-Policy': "default-src 'none'; frame-ancestors 'none'",
};

function withApiHeaders(response) {
  const out = new Response(response.body, response);
  for (const [name, value] of Object.entries(API_HEADERS)) out.headers.set(name, value);
  return out;
}

function text(message, status, extra) {
  return new Response(message, { status, headers: { 'Content-Type': 'text/plain; charset=utf-8', ...(extra || {}) } });
}

// A write must come from the admin page itself. On mqgrader.ro the site shares
// its origin with the MQGrader app, so on top of the Pages checks
// (crossSiteError: JSON only, no cross-site Sec-Fetch-Site or Origin):
// - the Origin header must be there and be this origin (every browser sends
//   it on a fetch POST, so a missing one is not a browser on the admin page);
// - a Referer, when the browser sends one, must be a page of the admin folder.
// Limit: a script that already runs on the same origin can send both headers
// as it likes. The content security policy of both sites is the lock against
// that; this check stops other sites and plain mistakes.
export function sameOriginWriteError(request, adminDir) {
  const basic = crossSiteError(request);
  if (basic) return basic;
  const own = new URL(request.url).origin;
  const origin = request.headers.get('Origin');
  if (!origin || origin !== own) return { status: 403, message: 'Cross-site request' };
  const referer = request.headers.get('Referer');
  if (referer) {
    let ref;
    try {
      ref = new URL(referer);
    } catch (e) {
      return { status: 403, message: 'Cross-site request' };
    }
    if (ref.origin !== own || !ref.pathname.startsWith(adminDir)) {
      return { status: 403, message: 'Request not from the admin page' };
    }
  }
  return null;
}

export async function handleApi(request, env, match) {
  // The Access token first, for every API address: a wrong method or an
  // unknown route tells nothing to a caller without a login.
  const verdict = await authorize(request, env);
  if (!verdict.ok) return text(verdict.message, 403);
  const route = Object.prototype.hasOwnProperty.call(ROUTES, match[2]) ? ROUTES[match[2]] : null;
  if (!route) return text('Not found', 404);
  if (request.method !== route.method) return text('Method not allowed', 405, { Allow: route.method });
  if (route.method === 'POST') {
    const blocked = sameOriginWriteError(request, `${match[1]}/tm25mlg/`);
    if (blocked) return text(blocked.message, blocked.status);
  }
  return route.handler({ request, env });
}

export default {
  async fetch(request, env) {
    const match = API_RE.exec(new URL(request.url).pathname);
    // run_worker_first sends only API addresses here. Anything else that
    // still arrives goes to the static assets, as if the script were not there.
    if (!match) return env.ASSETS.fetch(request);
    return withApiHeaders(await handleApi(request, env || {}, match));
  },
};
