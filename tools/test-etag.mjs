// HTML validation, without a network: each site worker must send a strong validator on an HTML 200,
// answer a matching If-None-Match with an empty 304, answer 200 for a stale tag, and still serve the
// injected contact / social / hours markup on the 200. Runs in the PR pre-checks.
//
// The tag is strong ("<hex>", no W/ prefix) because Cloudflare's "Respect Strong ETags" cache rule
// only validates byte-for-byte and does not restore a weak validator that a transform removed.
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
const realLog = console.log;
console.log = () => {};
globalThis.caches = { default: { match: async () => undefined, put: async () => {}, delete: async () => true } };

// ---- minimal HTMLRewriter stand-in -----------------------------------------------------------
// Only what the Mother Sauce injection needs: element handlers on attribute and tag selectors.
// It lets the injected markup be asserted here instead of only on the live site. Real workerd runs
// the real rewriter; this is a fixture, not a reimplementation of the parser.
const ATTR = /([a-zA-Z_:][-\w:.]*)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'=<>`]+)))?/g;
const parseAttrs = s => {
  const a = new Map(); let m;
  ATTR.lastIndex = 0;
  while ((m = ATTR.exec(s))) a.set(m[1].toLowerCase(), m[2] ?? m[3] ?? m[4] ?? '');
  return a;
};
const selMatch = (sel, tag, attrs) => {
  const m = /^([a-zA-Z][\w-]*)?\s*(?:\[\s*([\w:.-]+)\s*(?:=\s*"([^"]*)"|=\s*'([^']*)')?\s*\])?$/.exec(sel.trim());
  if (!m) return false;
  const [, want, attr, v1, v2] = m;
  if (want && want.toLowerCase() !== tag) return false;
  if (attr) {
    if (!attrs.has(attr.toLowerCase())) return false;
    const v = v1 ?? v2;
    if (v !== undefined && attrs.get(attr.toLowerCase()) !== v) return false;
  }
  return true;
};
class El {
  constructor(tag, attrs) { this.tagName = tag; this._a = attrs; this._inner = null; this._gone = false; }
  getAttribute(n) { const k = String(n).toLowerCase(); return this._a.has(k) ? this._a.get(k) : null; }
  hasAttribute(n) { return this._a.has(String(n).toLowerCase()); }
  setAttribute(n, v) { this._a.set(String(n).toLowerCase(), String(v)); }
  removeAttribute(n) { this._a.delete(String(n).toLowerCase()); }
  remove() { this._gone = true; }
  setInnerContent(h) { this._inner = String(h); }
  append(h) { this._inner = (this._inner === null ? '' : this._inner) + String(h); }
  open() { let s = '<' + this.tagName; for (const [k, v] of this._a) s += ' ' + k + '="' + v + '"'; return s + '>'; }
}
class Rewriter {
  constructor() { this.rules = []; }
  on(sel, handlers) { this.rules.push({ sel: String(sel).split(',').map(s => s.trim()), element: handlers && handlers.element }); return this; }
  // workerd's HTMLRewriter.transform() is synchronous, so this one is too: it rewrites the source
  // text the test stub attached to the Response (res._raw) instead of reading the stream. A Response
  // without _raw comes back untouched, which only matters for fixtures that are not HTML.
  transform(res) {
    const src = res && res._raw;
    if (typeof src !== 'string') return res;
    let html = src;
    for (const { sel, element } of this.rules) {
      if (!element) continue;
      let out = '', pos = 0, m;
      const re = /<([a-zA-Z][\w:-]*)((?:[^>"']|"[^"]*"|'[^']*')*)>/g;
      while ((m = re.exec(html))) {
        if (m.index < pos) continue;
        const tag = m[1].toLowerCase(), attrs = parseAttrs(m[2]);
        if (!sel.some(s => selMatch(s, tag, attrs))) continue;
        const el = new El(tag, attrs);
        element(el);
        const tagEnd = m.index + m[0].length;
        const closeIdx = html.indexOf('</' + tag + '>', tagEnd);
        out += html.slice(pos, m.index);
        if (el._gone) { pos = closeIdx < 0 ? tagEnd : closeIdx + tag.length + 3; continue }
        out += el.open();
        if (el._inner !== null && closeIdx >= 0) { out += el._inner; pos = closeIdx } else pos = tagEnd;
      }
      html = out + html.slice(pos);
    }
    // A plain Response spreads to nothing in node (`new Response(out.body, out)` in the workers),
    // so give status/statusText/headers own enumerable copies; workerd exposes them already.
    const result = new Response(html, { status: res.status, statusText: res.statusText, headers: res.headers });
    for (const k of ['status', 'statusText', 'headers']) Object.defineProperty(result, k, { value: result[k], enumerable: true });
    return result;
  }
}
globalThis.HTMLRewriter = Rewriter;
// ----------------------------------------------------------------------------------------------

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
  ASSETS: { fetch: async () => Object.assign(new Response(HTML, { status: 200, headers: { 'content-type': 'text/html; charset=utf-8' } }), { _raw: HTML }) },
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
const STALE = '"00000000000000000000000000000000"';

for (const site of SITES) {
  try {
    const mod = await import('file://' + path.join(ROOT, 'sites', site, 'worker.js') + '?t=' + Date.now());
    const first = await mod.default.fetch(new Request('https://example.com/', { headers: { accept: 'text/html' } }), env, ctx);
    const etag = first.headers.get('etag') || '';
    const body = await first.text();

    if (first.status !== 200) fails.push(`${site}: first response ${first.status}, expected 200`);
    // Strong on purpose: "Respect Strong ETags" will not restore a weak validator.
    if (!/^"[0-9a-f]{32}"$/.test(etag)) fails.push(`${site}: etag ${JSON.stringify(etag)} is not a strong 32-hex tag`);
    if (/^W\//.test(etag)) fails.push(`${site}: etag ${JSON.stringify(etag)} is weak`);
    const cc = first.headers.get('cache-control') || '';
    if (!/\bno-cache\b/.test(cc)) fails.push(`${site}: cache-control ${JSON.stringify(cc)} lost no-cache`);
    if (/no-transform/.test(cc)) fails.push(`${site}: cache-control ${JSON.stringify(cc)} disables edge compression`);
    if (!body.includes('<html')) fails.push(`${site}: first body is not the HTML page`);

    // Injection must still happen on the 200: a validator is worthless if it froze a bare page.
    if (site === 'loadednacho') {
      if (!body.includes('mailto:hello@example.com')) fails.push(`${site}: 200 body has no injected contact link`);
      if (!body.includes('data-social="facebook"')) fails.push(`${site}: 200 body has no injected social link`);
      if (!body.includes('v1.2.3')) fails.push(`${site}: 200 body has no injected version`);
      if (body.includes('data-ms-contact') || body.includes('data-ms-social')) fails.push(`${site}: 200 body kept the injection placeholders`);
    } else if (!/data-live="1"/.test(body) || body.includes('>hi<')) {
      fails.push(`${site}: 200 body has no injected hours`);
    }

    const second = await mod.default.fetch(new Request('https://example.com/', {
      headers: { accept: 'text/html', 'if-none-match': etag },
    }), env, ctx);
    const secondBody = await second.text();
    if (second.status !== 304) fails.push(`${site}: If-None-Match gave ${second.status}, expected 304`);
    if (secondBody.length !== 0) fails.push(`${site}: 304 carried ${secondBody.length} bytes of body`);
    if (second.headers.get('etag') !== etag) fails.push(`${site}: 304 etag differs from the 200 etag`);
    if ((second.headers.get('cache-control') || '') !== cc) fails.push(`${site}: 304 lost the 200 cache-control`);

    // A weak echo of the same opaqueness matches (RFC 9110 13.1.2, weak comparison).
    const weakEcho = await mod.default.fetch(new Request('https://example.com/', {
      headers: { accept: 'text/html', 'if-none-match': 'W/' + etag },
    }), env, ctx);
    if (weakEcho.status !== 304) fails.push(`${site}: a weak echo of the tag gave ${weakEcho.status}, expected 304`);

    // A stale tag must get the full page back, not a 304.
    const stale = await mod.default.fetch(new Request('https://example.com/', {
      headers: { accept: 'text/html', 'if-none-match': STALE },
    }), env, ctx);
    const staleBody = await stale.text();
    if (stale.status !== 200) fails.push(`${site}: a stale If-None-Match gave ${stale.status}, expected 200`);
    if (stale.headers.get('etag') !== etag) fails.push(`${site}: a 200 after a stale tag lost its etag`);
    if (!staleBody.includes('<html')) fails.push(`${site}: a 200 after a stale tag had no body`);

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
    const cssEnv = { ...env, ASSETS: { fetch: async () => Object.assign(new Response('body{}', { status: 200, headers: { 'content-type': 'text/css', etag: '"asset"' } }), { _raw: 'body{}' }) } };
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
process.stdout.write(`test-etag: ok (${SITES.length} sites, strong ETag on 200 with injection, empty 304, 200 on a stale tag)`);
