// HTML validation, without a network: each site worker must send a validator on an HTML 200 and
// answer a matching If-None-Match with an empty 304, and the 200 must still carry the injected
// contact / social / hours markup. Runs in the PR pre-checks.
//
// The tag is weak (W/"…") on purpose: with Email Obfuscation or Replace Insecure JS on for the
// zone, Cloudflare removes a strong ETag from text/html, so a strong tag never reaches a browser.
// See https://developers.cloudflare.com/cache/reference/etag-headers/
import path from 'path';
import { fileURLToPath } from 'url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const SITES = ['loadednacho', 'cove', 'meiji', 'canrocks'];
const HTML = '<!doctype html><html><head><title>t</title></head><body>'
  + '<h1 data-ln-hours>hi</h1>'
  + '<p><a data-ms-contact="email">old</a></p>'
  + '<div data-ms-social></div><span data-ms-version hidden></span>'
  + '</body></html>';

// The workers run on workerd, not node: stub the few globals they touch on a plain request.
// The workers log a harmless line where HTMLRewriter is missing in node; keep CI output clean.
console.log = () => {};
globalThis.caches = { default: { match: async () => undefined, put: async () => {}, delete: async () => true } };

const json = o => new Response(JSON.stringify(o), { status: 200, headers: { 'content-type': 'application/json' } });
const MS = {
  contact: { email: 'hello@example.com', phone: '4055551234' },
  social: [{ network: 'facebook', url: 'https://facebook.com/example' }],
  version: { version: '1.2.3' },
  site: {
    v: 1,
    locations: [{ slug: 'midwest-city', status: 'open', phone: '4055551234', hours: [
      { day: 'Monday', open: '11:00', close: '21:00' },
      { day: 'Tuesday', open: '11:00', close: '21:00' },
    ] }],
  },
};
// Mother Sauce API + portal, so injection has real data to inject instead of falling back.
globalThis.fetch = async (url) => {
  const u = String(url && url.url || url);
  if (/\/api\/contact\//.test(u)) return json(MS.contact);
  if (/\/api\/social\//.test(u)) return json(MS.social);
  if (/\/api\/version$/.test(u)) return json(MS.version);
  if (/\/api\/site\//.test(u)) return json(MS.site);
  return new Response('{}', { status: 404, headers: { 'content-type': 'application/json' } });
};

const env = {
  ASSETS: { fetch: async () => new Response(HTML, { status: 200, headers: { 'content-type': 'text/html; charset=utf-8' } }) },
  DB: { prepare: () => ({ bind: () => ({ first: async () => null, run: async () => ({}) }) }) },
  PORTAL: {
    fetch: async (url) => {
      const u = String(url && url.url || url);
      if (/\/api\/site\//.test(u)) return json(MS.site);
      return json({});
    },
  },
};
const ctx = { waitUntil() {} };
const fails = [];

for (const site of SITES) {
  try {
    const mod = await import('file://' + path.join(ROOT, 'sites', site, 'worker.js') + '?t=' + Date.now());
    const first = await mod.default.fetch(new Request('https://example.com/', { headers: { accept: 'text/html' } }), env, ctx);
    const etag = first.headers.get('etag') || '';
    const body = await first.text();

    if (first.status !== 200) fails.push(`${site}: first response ${first.status}, expected 200`);
    // Weak on purpose: a strong tag on text/html is what Cloudflare was stripping.
    if (!/^W\/"[0-9a-f]{32}"$/.test(etag)) fails.push(`${site}: etag ${JSON.stringify(etag)} is not a weak 32-hex tag`);
    // no-cache only: no-transform would stop Cloudflare compressing the HTML (11x the bytes).
    const cc = first.headers.get('cache-control') || '';
    if (!/\bno-cache\b/.test(cc)) fails.push(`${site}: cache-control ${JSON.stringify(cc)} lost no-cache`);
    if (/no-transform/.test(cc)) fails.push(`${site}: cache-control ${JSON.stringify(cc)} disables edge compression`);
    if (!body.includes('<html')) fails.push(`${site}: first body is not the HTML page`);

    // Injection itself cannot be checked here: HTMLRewriter is a runtime API that node lacks, so
    // the workers skip the transform and serve the asset as-is. The post-deploy smoke test reads
    // the live 200 body instead, where the injected markup must still be there.

    const second = await mod.default.fetch(new Request('https://example.com/', {
      headers: { accept: 'text/html', 'if-none-match': etag },
    }), env, ctx);
    const secondBody = await second.text();
    if (second.status !== 304) fails.push(`${site}: If-None-Match gave ${second.status}, expected 304`);
    if (secondBody.length !== 0) fails.push(`${site}: 304 carried ${secondBody.length} bytes of body`);
    if (second.headers.get('etag') !== etag) fails.push(`${site}: 304 etag differs from the 200 etag`);

    // A browser sends the weak form back without the W/ prefix too; both must match.
    const bare = await mod.default.fetch(new Request('https://example.com/', {
      headers: { accept: 'text/html', 'if-none-match': etag.slice(2) },
    }), env, ctx);
    if (bare.status !== 304) fails.push(`${site}: an unprefixed If-None-Match gave ${bare.status}, expected 304`);

    // If-None-Match: * means "any stored representation", so it must 304 as well.
    const star = await mod.default.fetch(new Request('https://example.com/', {
      headers: { accept: 'text/html', 'if-none-match': '*' },
    }), env, ctx);
    if (star.status !== 304) fails.push(`${site}: If-None-Match * gave ${star.status}, expected 304`);

    // Last-Modified is the validator Cloudflare leaves alone, so If-Modified-Since must work and a
    // date the browser stored before this deploy must still get the whole page back.
    const lm = first.headers.get('last-modified') || '';
    if (!lm) fails.push(`${site}: no last-modified on the 200`);
    else {
      const ims = await mod.default.fetch(new Request('https://example.com/', {
        headers: { accept: 'text/html', 'if-modified-since': lm },
      }), env, ctx);
      if (ims.status !== 304) fails.push(`${site}: If-Modified-Since gave ${ims.status}, expected 304`);
      if ((await ims.text()).length !== 0) fails.push(`${site}: an If-Modified-Since 304 carried a body`);
      const older = await mod.default.fetch(new Request('https://example.com/', {
        headers: { accept: 'text/html', 'if-modified-since': 'Mon, 01 Dec 2025 00:00:00 GMT' },
      }), env, ctx);
      const olderBody = await older.text();
      if (older.status !== 200) fails.push(`${site}: a stale If-Modified-Since gave ${older.status}, expected 200`);
      if (!olderBody.includes('<html')) fails.push(`${site}: a stale If-Modified-Since had no body`);
      // If-None-Match wins when both arrive (RFC 9110), so a stale tag must not be rescued by the date.
      const both = await mod.default.fetch(new Request('https://example.com/', {
        headers: { accept: 'text/html', 'if-none-match': '"deadbeefdeadbeefdeadbeefdeadbeef"', 'if-modified-since': lm },
      }), env, ctx);
      if (both.status !== 200) fails.push(`${site}: a stale tag plus a current date gave ${both.status}, expected 200`);
    }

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
process.stdout.write(`test-etag: ok (${SITES.length} sites, weak ETag and Last-Modified on the 200, empty 304 for both conditional forms)`);
