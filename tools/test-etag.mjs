// HTML validation, without a network: each site worker must send a strong ETag on an HTML 200
// and answer a matching If-None-Match with an empty 304. Runs in the PR pre-checks.
import path from 'path';
import { fileURLToPath } from 'url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const SITES = ['loadednacho', 'cove', 'meiji', 'canrocks'];
const HTML = '<!doctype html><html><head><title>t</title></head><body><h1 data-ln-hours>hi</h1></body></html>';

// The workers run on workerd, not node: stub the few globals they touch on a plain request.
// The workers log a harmless line where HTMLRewriter is missing in node; keep CI output clean.
console.log = () => {};
globalThis.caches = { default: { match: async () => undefined, put: async () => {}, delete: async () => true } };
globalThis.fetch = async () => new Response('{}', { status: 404, headers: { 'content-type': 'application/json' } });

const env = {
  ASSETS: { fetch: async () => new Response(HTML, { status: 200, headers: { 'content-type': 'text/html; charset=utf-8' } }) },
  DB: { prepare: () => ({ bind: () => ({ first: async () => null, run: async () => ({}) }) }) },
  PORTAL: { fetch: async () => new Response('{}', { status: 200, headers: { 'content-type': 'application/json' } }) },
};
const ctx = { waitUntil() {} };
const fails = [];

for (const site of SITES) {
  try {
    const mod = await import('file://' + path.join(ROOT, 'sites', site, 'worker.js') + '?t=' + Date.now());
    const first = await mod.default.fetch(new Request('https://example.com/', { headers: { accept: 'text/html' } }), env, ctx);
    const etag = first.headers.get('etag') || '';
    const body = await first.text();
    const second = await mod.default.fetch(new Request('https://example.com/', {
      headers: { accept: 'text/html', 'if-none-match': etag },
    }), env, ctx);
    const secondBody = await second.text();

    if (first.status !== 200) fails.push(`${site}: first response ${first.status}, expected 200`);
    if (!/^"[0-9a-f]{32}"$/.test(etag)) fails.push(`${site}: etag ${JSON.stringify(etag)} is not a strong 32-hex tag`);
    if (first.headers.get('cache-control') !== 'no-cache') fails.push(`${site}: cache-control ${first.headers.get('cache-control')}, expected no-cache`);
    if (!body.includes('<html')) fails.push(`${site}: first body is not the HTML page`);
    if (second.status !== 304) fails.push(`${site}: If-None-Match gave ${second.status}, expected 304`);
    if (secondBody.length !== 0) fails.push(`${site}: 304 carried ${secondBody.length} bytes of body`);
    if (second.headers.get('etag') !== etag) fails.push(`${site}: 304 etag differs from the 200 etag`);

    // If-None-Match: * means "any stored representation", so it must 304 as well.
    const star = await mod.default.fetch(new Request('https://example.com/', {
      headers: { accept: 'text/html', 'if-none-match': '*' },
    }), env, ctx);
    if (star.status !== 304) fails.push(`${site}: If-None-Match * gave ${star.status}, expected 304`);

    // HEAD has no body to hash, so it must not advertise an ETag that would not match the GET.
    const head = await mod.default.fetch(new Request('https://example.com/', {
      method: 'HEAD', headers: { accept: 'text/html' },
    }), env, ctx);
    if (head.headers.get('etag')) fails.push(`${site}: HEAD advertised an ETag`);

    // A non-HTML asset must keep whatever validator the asset layer gave it.
    const cssEnv = { ...env, ASSETS: { fetch: async () => new Response('body{}', { status: 200, headers: { 'content-type': 'text/css', etag: '"asset"' } }) } };
    const css = await mod.default.fetch(new Request('https://example.com/assets/style.css'), cssEnv, ctx).catch(() => null);
    if (css && css.headers.get('etag') !== '"asset"') fails.push(`${site}: CSS etag was rewritten`);
  } catch (e) {
    fails.push(`${site}: threw ${e && e.message}`);
  }
}

if (fails.length) {
  for (const f of fails) console.error('FAIL ' + f);
  console.error(`test-etag: ${fails.length} failure(s)`);
  process.exit(1);
}
process.stdout.write(`test-etag: ok (${SITES.length} sites, 200 with ETag then empty 304)`);
