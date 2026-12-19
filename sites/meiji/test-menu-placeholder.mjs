// Proves the Meiji "Full menu coming soon" placeholder is gone (card meiji-menu-placeholder):
// no page links to /menu, no placeholder copy or menu-live script remains, /menu redirects to
// /experience, and the sitemap no longer lists /menu.
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const pub = path.dirname(fileURLToPath(import.meta.url)) + '/public';

globalThis.caches ??= { default: { match: async () => null, put: async () => {} } };

class MiniHTMLRewriter {
  constructor() { this.rules = []; }
  on(sel, handlers) { this.rules.push({ sel, handlers }); return this; }
  transform(res) {
    const rules = this.rules;
    return new Response(new ReadableStream({
      async start(controller) {
        let html = await res.text();
        for (const { sel, handlers } of rules) {
          const m = sel.match(/^\[data-ln-mod="([^"]+)"\]$/);
          if (!m || !handlers || typeof handlers.element !== 'function') continue;
          const re = new RegExp('<([a-zA-Z][\\w-]*)([^>]*\\bdata-ln-mod="' + m[1] + '"[^>]*)>[\\s\\S]*?<\\/\\1>', 'g');
          html = html.replace(re, (all) => { handlers.element({ remove() {} }); return ''; });
        }
        controller.enqueue(new TextEncoder().encode(html));
        controller.close();
      },
    }), { status: res.status, statusText: res.statusText, headers: res.headers });
  }
}
globalThis.HTMLRewriter = MiniHTMLRewriter;

const MIME = { '.html': 'text/html; charset=utf-8', '.xml': 'application/xml; charset=utf-8', '.js': 'application/javascript' };
function assets() {
  return {
    fetch: async (req) => {
      let p = new URL(req.url).pathname;
      if (p === '/') p = '/index.html';
      else if (!path.extname(p)) p += '.html';
      const file = path.join(pub, p);
      let body;
      try { body = await fs.readFile(file); } catch {
        try { body = await fs.readFile(path.join(pub, '404.html')); } catch { return new Response('not found', { status: 404 }); }
        return new Response(body, { status: 404, headers: { 'content-type': MIME['.html'] } });
      }
      return new Response(body, { headers: { 'content-type': MIME[path.extname(p)] || 'application/octet-stream' } });
    },
  };
}

const worker = (await import(new URL('./worker.js', import.meta.url).href + '?menu=' + Date.now())).default;
const modules = { applications: true, reservations: true, catering: true, loyalty: true, blog: false, ordering: false };
globalThis.fetch = async (url) => {
  if (String(url) === 'https://portal.example/api/public/modules/meiji') {
    return new Response(JSON.stringify(modules), { headers: { 'content-type': 'application/json' } });
  }
  return new Response('{}', { status: 404, headers: { 'content-type': 'application/json' } });
};
const env = { ASSETS: assets(), SITE_SUBMIT_URL: 'https://portal.example' };
const get = (p) => worker.fetch(new Request('https://meijiok.com' + p), env, { waitUntil() {} });

// Static guard: placeholder page, data and script are gone, and no page links to /menu.
assert.equal(await fs.stat(path.join(pub, 'menu.html')).then(() => true, () => false), false, 'menu.html is removed');
assert.equal(await fs.stat(path.join(pub, 'menu.json')).then(() => true, () => false), false, 'menu.json is removed');
assert.equal(await fs.stat(path.join(pub, 'assets/menu-live.js')).then(() => true, () => false), false, 'menu-live.js is removed');

{
  const dir = async (d) => {
    const out = [];
    for (const e of await fs.readdir(d, { withFileTypes: true })) {
      const full = path.join(d, e.name);
      if (e.isDirectory()) out.push(...await dir(full));
      else if (e.name.endsWith('.html')) out.push(full);
    }
    return out;
  };
  const pages = await dir(pub);
  assert.ok(pages.length >= 10, 'expected the Meiji pages');
  for (const f of pages) {
    const html = await fs.readFile(f, 'utf8');
    const name = path.relative(pub, f);
    assert.ok(!html.includes('href="/menu"'), `${name} has no /menu link`);
    assert.ok(!html.includes('"hasMenu"'), `${name} has no hasMenu schema`);
    assert.ok(!html.includes('menu-live.js'), `${name} does not load menu-live.js`);
    assert.ok(!/full menu (is on its way|coming soon)/i.test(html), `${name} has no placeholder menu copy`);
  }
}

// /menu redirects to /experience; the live pages render with no placeholder copy.
for (const p of ['/menu', '/menu/', '/menu.html']) {
  const r = await get(p);
  assert.equal(r.status, 301, `${p} is a 301`);
  assert.equal(r.headers.get('location'), 'https://meijiok.com/experience', `${p} redirects to /experience`);
}
{
  const r = await get('/menu?utm_source=x');
  assert.equal(r.status, 301, '/menu?query is a 301');
  assert.equal(r.headers.get('location'), 'https://meijiok.com/experience?utm_source=x', '/menu keeps the query string');
}
for (const p of ['/', '/experience']) {
  const r = await get(p);
  assert.equal(r.status, 200, `${p} status`);
  const body = await r.text();
  assert.ok(!body.includes('href="/menu"'), `${p} has no /menu link`);
  assert.ok(!/full menu (is on its way|coming soon)/i.test(body), `${p} has no placeholder menu copy`);
  assert.ok(!body.includes('View Menu'), `${p} has no View Menu button`);
}
{
  const sm = await get('/sitemap.xml');
  assert.equal(sm.status, 200);
  const xml = await sm.text();
  assert.ok(!xml.includes('https://meijiok.com/menu'), 'sitemap drops /menu');
  assert.ok(xml.includes('https://meijiok.com/experience'), 'sitemap keeps /experience');
}
console.log('test-menu-placeholder ok');
