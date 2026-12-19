// Proves a disabled ordering module leaves no dead /order links on Meiji pages (raw HTML,
// 404 page and sitemap), and that the links stay when ordering is on.
// Node lacks HTMLRewriter, so the few remove handlers the module gate uses get a tiny shim here.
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
      let file = path.join(pub, p);
      let body;
      try { body = await fs.readFile(file); } catch {
        try { body = await fs.readFile(path.join(pub, '404.html')); } catch { return new Response('not found', { status: 404 }); }
        return new Response(body, { status: 404, headers: { 'content-type': MIME['.html'] } });
      }
      return new Response(body, { headers: { 'content-type': MIME[path.extname(p)] || 'application/octet-stream' } });
    },
  };
}

async function loadWorker(tag) {
  return (await import(new URL('./worker.js', import.meta.url).href + '?order=' + tag)).default;
}

function envFor(modules) {
  globalThis.fetch = async (url) => {
    const u = String(url);
    if (u === 'https://portal.example/api/public/modules/meiji') {
      return new Response(JSON.stringify(modules), { headers: { 'content-type': 'application/json' } });
    }
    return new Response('{}', { status: 404, headers: { 'content-type': 'application/json' } });
  };
  return { ASSETS: assets(), SITE_SUBMIT_URL: 'https://portal.example' };
}

async function get(worker, env, p) {
  return worker.fetch(new Request('https://meijiok.com' + p), env, { waitUntil() {} });
}

const ORDER_HREF = /href="\/order"/;
const ORDER_ATTR = /\bdata-ln-order(?![\w-])/;

// Static guard: any order link in source must be removed by the module gate when ordering is off.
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
  let tagged = 0;
  for (const f of await dir(pub)) {
    const html = await fs.readFile(f, 'utf8');
    for (const m of html.matchAll(/<[^>]*(?:href="\/order"|\bdata-ln-order(?![\w-]))[^>]*>/g)) {
      const tag = m[0];
      if (tag.includes('data-ln-mod="ordering"')) { tagged++; continue; }
      const before = html.slice(Math.max(0, m.index - 200), m.index);
      assert.match(before, /<li[^>]*data-ln-mod="ordering"[^>]*>\s*$/, `${path.relative(pub, f)}: order link missing data-ln-mod="ordering": ${tag.slice(0, 100)}`);
      tagged++;
    }
  }
  assert.ok(tagged > 20, 'expected Order Online markup across the Meiji pages');
}

// Ordering off: no dead /order links in any served HTML, and /order itself serves a clean 404.
{
  const modules = { applications: true, reservations: true, catering: true, loyalty: true, blog: false, ordering: false };
  const worker = await loadWorker('off');
  const env = envFor(modules);

  const home = await get(worker, env, '/');
  assert.equal(home.status, 200);
  const html = await home.text();
  assert.ok(!ORDER_HREF.test(html), 'home has no href="/order" while ordering is off');
  assert.ok(!ORDER_ATTR.test(html), 'home has no data-ln-order CTA while ordering is off');
  assert.ok(!html.includes('data-ln-mod="ordering"'), 'ordering blocks were removed');
  assert.ok(html.includes('href="/experience"'), 'nav still renders');
  assert.ok(html.includes('id="ln-order-card"'), 'phone pickup card stays when ordering is off');

  for (const page of ['/locations', '/contact', '/careers', '/reservations', '/catering', '/experience']) {
    const r = await get(worker, env, page);
    assert.equal(r.status, 200, `${page} status`);
    const body = await r.text();
    assert.ok(!ORDER_HREF.test(body), `${page} has no href="/order"`);
    assert.ok(!ORDER_ATTR.test(body), `${page} has no data-ln-order CTA`);
  }

  for (const page of ['/order', '/does-not-exist']) {
    const r = await get(worker, env, page);
    assert.equal(r.status, 404, `${page} is 404 while ordering is off`);
    const body = await r.text();
    assert.ok(!ORDER_HREF.test(body), `${page} 404 body has no href="/order"`);
    assert.ok(!ORDER_ATTR.test(body), `${page} 404 body has no data-ln-order CTA`);
  }

  const sm = await get(worker, env, '/sitemap.xml');
  assert.equal(sm.status, 200);
  assert.ok(!(await sm.text()).includes('/order'), 'sitemap drops /order while ordering is off');
}

// Ordering on: links and the /order page stay available.
{
  const modules = { applications: true, reservations: true, catering: true, loyalty: true, blog: false, ordering: true };
  const worker = await loadWorker('on');
  const env = envFor(modules);
  const home = await get(worker, env, '/');
  assert.equal(home.status, 200);
  const html = await home.text();
  assert.ok(ORDER_HREF.test(html), 'home keeps href="/order" while ordering is on');
  assert.ok(html.includes('data-ln-order'), 'home keeps data-ln-order for tuneup.js');
  assert.equal((await get(worker, env, '/order')).status, 200, '/order serves the page while ordering is on');
  assert.ok((await (await get(worker, env, '/sitemap.xml')).text()).includes('https://meijiok.com/order'), 'sitemap keeps /order while ordering is on');
}
