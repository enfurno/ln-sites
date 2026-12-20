// Guards the blog menu contract for Catfish Cove, Meiji and Canrocks:
//   - every HTML page carries a data-ln-mod="blog" link to /blog in its header nav and footer
//   - blog on + blog_nav true: links stay, /blog and /blog/<slug> answer 200, sitemap lists both
//   - blog on + blog_nav false: links are stripped from header/nav/footer/drawer, /blog and the
//     post still answer 200, sitemap still lists both, and no noindex header is added
//   - blog off: links are stripped, /blog and /blog/<slug> answer 404 (Cove no longer 301s /blog),
//     and the sitemap has no blog URLs
// Node lacks HTMLRewriter, so the selectors the module gate uses get a small shim here.
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

globalThis.caches ??= { default: { match: async () => null, put: async () => {} } };

const VOID = new Set(['area', 'base', 'br', 'col', 'embed', 'hr', 'img', 'input', 'link', 'meta', 'param', 'source', 'track', 'wbr']);

function parseSelector(sel) {
  let m = sel.match(/^\[data-ln-mod="([^"]+)"\]$/);
  if (m) return { mod: m[1], prefix: null };
  m = sel.match(/^(header|nav|footer|\.drawer|\.mnav)\s+\[data-ln-mod="([^"]+)"\]$/);
  if (m) return { mod: m[2], prefix: m[1].startsWith('.') ? { cls: m[1].slice(1) } : { tag: m[1] } };
  return null;
}

function removeMatches(html, parsed) {
  const { mod, prefix } = parsed;
  let removed = 0;
  for (;;) {
    const tokenRe = /<\/?([a-zA-Z][\w:-]*)([^>]*)>/g;
    const tokens = [];
    let m;
    while ((m = tokenRe.exec(html))) {
      tokens.push({ start: m.index, end: m.index + m[0].length, name: m[1].toLowerCase(), attrs: m[2], closing: m[0].startsWith('</'), selfClose: /\/\s*>$/.test(m[0]) });
    }
    let found = null;
    const stack = [];
    for (let i = 0; i < tokens.length; i++) {
      const t = tokens[i];
      if (t.closing) {
        for (let j = stack.length - 1; j >= 0; j--) if (stack[j].name === t.name) { stack.splice(j, 1); break; }
        continue;
      }
      const attr = t.attrs.match(/\bdata-ln-mod\s*=\s*"([^"]+)"/);
      let prefixOk = true;
      if (prefix && attr && attr[1] === mod) {
        if (prefix.tag) prefixOk = stack.some(s => s.name === prefix.tag);
        else prefixOk = stack.some(s => new RegExp('(?:^|\\s)' + prefix.cls + '(?:\\s|$)').test((s.attrs.match(/\bclass\s*=\s*"([^"]*)"/) || [])[1] || ''));
      }
      if (attr && attr[1] === mod && prefixOk) {
        let depth = 1, endIdx = t.end;
        if (!VOID.has(t.name) && !t.selfClose) {
          for (let j = i + 1; j < tokens.length; j++) {
            const u = tokens[j];
            if (u.name !== t.name) continue;
            if (u.closing) { depth--; if (depth === 0) { endIdx = u.end; break; } }
            else if (!VOID.has(u.name) && !u.selfClose) depth++;
          }
        }
        found = { start: t.start, end: endIdx };
        break;
      }
      if (!VOID.has(t.name) && !t.selfClose) stack.push(t);
    }
    if (!found) break;
    html = html.slice(0, found.start) + html.slice(found.end);
    removed++;
  }
  return { html, removed };
}

class MiniHTMLRewriter {
  constructor() { this.rules = []; }
  on(sel, handlers) { this.rules.push({ sel, handlers }); return this; }
  transform(res) {
    const rules = this.rules;
    return new Response(new ReadableStream({
      async start(controller) {
        let html = await res.text();
        for (const { sel, handlers } of rules) {
          const parsed = parseSelector(sel);
          if (!parsed || !handlers || typeof handlers.element !== 'function') continue;
          let out;
          do { out = removeMatches(html, parsed); if (out.removed) handlers.element({ remove() {} }); html = out.html; } while (out.removed);
        }
        controller.enqueue(new TextEncoder().encode(html));
        controller.close();
      },
    }), { status: res.status, statusText: res.statusText, headers: res.headers });
  }
}
globalThis.HTMLRewriter = MiniHTMLRewriter;

const MIME = { '.html': 'text/html; charset=utf-8', '.xml': 'application/xml; charset=utf-8', '.js': 'application/javascript', '.css': 'text/css' };
function assetsFor(pub) {
  return {
    fetch: async (req) => {
      let p = new URL(req.url).pathname;
      if (p === '/') p = '/index.html';
      else if (!path.extname(p)) p += '.html';
      try {
        const body = await fs.readFile(path.join(pub, p));
        return new Response(body, { headers: { 'content-type': MIME[path.extname(p)] || 'application/octet-stream' } });
      } catch {
        try { return new Response(await fs.readFile(path.join(pub, '404.html')), { status: 404, headers: { 'content-type': MIME['.html'] } }); }
        catch { return new Response('not found', { status: 404 }); }
      }
    },
  };
}

const SITES = [
  { key: 'cove', base: 'https://catfishcove.co', biz: 'catfishcove', client: 'Catfish Cove (Yukon)', sub: '/menu' },
  { key: 'meiji', base: 'https://meijiok.com', biz: 'meiji', client: 'Meiji', sub: '/contact' },
  { key: 'canrocks', base: 'https://canrocks.loadednacho.com', biz: 'canrocks', client: "Canrock's", sub: '/contact' },
];

const POST = { slug: 'hello-world', title: 'Hello World', excerpt: 'A test post.', publish_at: '2026-12-01T12:00:00Z', updated_at: '2026-12-02T12:00:00Z' };

async function walkHtml(dir) {
  const out = [];
  for (const e of await fs.readdir(dir, { withFileTypes: true })) {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) out.push(...await walkHtml(p));
    else if (e.name.endsWith('.html')) out.push(p);
  }
  return out;
}

function envFor(site, modules, feed) {
  globalThis.fetch = async (url) => {
    const u = new URL(String(url));
    if (u.pathname === `/api/public/modules/${site.biz}`) return new Response(JSON.stringify(modules), { headers: { 'content-type': 'application/json' } });
    if (u.pathname === `/api/blog/${site.biz}`) {
      const slug = u.searchParams.get('post');
      if (slug) {
        if (slug === POST.slug && feed.on) return new Response(JSON.stringify({ client: site.client, on: true, post: POST }), { headers: { 'content-type': 'application/json' } });
        return new Response(JSON.stringify({ client: site.client, on: false }), { status: 404, headers: { 'content-type': 'application/json' } });
      }
      return new Response(JSON.stringify({ client: site.client, on: feed.on, posts: feed.on ? [POST] : [] }), { headers: { 'content-type': 'application/json' } });
    }
    return new Response('{}', { status: 404, headers: { 'content-type': 'application/json' } });
  };
  return { ASSETS: assetsFor(path.join(ROOT, 'sites', site.key, 'public')), SITE_SUBMIT_URL: 'https://portal.example' };
}

async function get(worker, env, site, p) {
  const res = await worker.fetch(new Request(site.base + p), env, { waitUntil() {} });
  const body = await res.text();
  return { status: res.status, headers: res.headers, body };
}

for (const site of SITES) {
  const pub = path.join(ROOT, 'sites', site.key, 'public');
  const pages = await walkHtml(pub);

  // 1. Static pages: every HTML page has the Blog link in the header nav area and in the footer.
  for (const file of pages) {
    const rel = path.relative(ROOT, file);
    const html = await fs.readFile(file, 'utf8');
    const beforeMain = html.split(/<main\b/i)[0];
    const footer = (html.match(/<footer\b[\s\S]*?<\/footer>/i) || [''])[0];
    assert.match(beforeMain, /data-ln-mod="blog"[\s\S]{0,160}href="\/blog"|href="\/blog"[\s\S]{0,160}data-ln-mod="blog"/, `${rel}: header/nav has a data-ln-mod="blog" link to /blog`);
    assert.match(footer, /data-ln-mod="blog"[\s\S]{0,160}href="\/blog"|href="\/blog"[\s\S]{0,160}data-ln-mod="blog"/, `${rel}: footer has a data-ln-mod="blog" link to /blog`);
  }

  const common = { applications: true, reservations: true, catering: true, loyalty: true, ordering: true };
  const load = (tag) => import(new URL(`../sites/${site.key}/worker.js`, import.meta.url).href + `?blognav=${site.key}-${tag}-${Math.random()}`);

  // 2. blog on + blog_nav true: links shown, pages + sitemap live.
  {
    const worker = (await load('visible')).default;
    const env = envFor(site, { ...common, blog: true, blog_nav: true }, { on: true });
    const home = await get(worker, env, site, '/');
    assert.equal(home.status, 200, `${site.key}: home 200`);
    assert.match(home.body, /data-ln-mod="blog"/, `${site.key}: home shows Blog link`);
    assert.match(home.body, /href="\/blog"/, `${site.key}: home has /blog href`);
    const sub = await get(worker, env, site, site.sub);
    assert.equal(sub.status, 200, `${site.key}: ${site.sub} 200`);
    assert.match(sub.body, /href="\/blog"/, `${site.key}: ${site.sub} shows Blog link`);
    const idx = await get(worker, env, site, '/blog');
    assert.equal(idx.status, 200, `${site.key}: /blog 200 when blog on (no Wix redirect)`);
    assert.match(idx.body, /id="ln-main"/, `${site.key}: /blog serves the blog template`);
    assert.ok(!/^https?:/i.test(idx.headers.get('location') || ''), `${site.key}: /blog is not redirected`);
    const post = await get(worker, env, site, '/blog/' + POST.slug);
    assert.equal(post.status, 200, `${site.key}: post 200 when blog on`);
    assert.match(post.body, /id="ln-main"/, `${site.key}: post serves the blog template`);
    const map = await get(worker, env, site, '/sitemap.xml');
    assert.equal(map.status, 200, `${site.key}: sitemap 200`);
    assert.ok(map.body.includes(`${site.base}/blog/${POST.slug}`), `${site.key}: sitemap lists the post`);
    assert.ok(map.body.includes(`${site.base}/blog<`), `${site.key}: sitemap lists /blog`);
  }

  // 3. blog on + blog_nav false: links removed, pages + sitemap stay live, no noindex added.
  {
    const worker = (await load('hidden')).default;
    const env = envFor(site, { ...common, blog: true, blog_nav: false }, { on: true });
    const home = await get(worker, env, site, '/');
    assert.equal(home.status, 200, `${site.key}: home 200 when nav hidden`);
    assert.ok(!home.body.includes('data-ln-mod="blog"'), `${site.key}: home has no blog menu link when blog_nav false`);
    assert.ok(!/href="\/blog"/.test(home.body), `${site.key}: home has no /blog link when blog_nav false`);
    const sub = await get(worker, env, site, site.sub);
    assert.equal(sub.status, 200, `${site.key}: ${site.sub} 200 when nav hidden`);
    assert.ok(!sub.body.includes('data-ln-mod="blog"'), `${site.key}: ${site.sub} has no blog menu link when blog_nav false`);
    assert.ok(!/href="\/blog"/.test(sub.body), `${site.key}: ${site.sub} has no /blog link when blog_nav false`);
    // Other modules stay untouched: blog_nav is not an off module.
    assert.match(sub.body, /data-ln-mod="reservations"/, `${site.key}: reservations link stays when only blog_nav is false`);
    const idx = await get(worker, env, site, '/blog');
    assert.equal(idx.status, 200, `${site.key}: /blog still 200 when blog_nav false`);
    assert.match(idx.body, /id="ln-main"/, `${site.key}: hidden /blog still serves the blog template`);
    assert.ok(!idx.body.includes('data-ln-mod="blog"'), `${site.key}: /blog nav/footer links hidden when blog_nav false`);
    assert.ok(!/noindex/i.test(idx.headers.get('x-robots-tag') || ''), `${site.key}: hidden blog adds no noindex header`);
    const post = await get(worker, env, site, '/blog/' + POST.slug);
    assert.equal(post.status, 200, `${site.key}: hidden post still 200`);
    assert.ok(!/noindex/i.test(post.headers.get('x-robots-tag') || ''), `${site.key}: hidden post adds no noindex header`);
    const map = await get(worker, env, site, '/sitemap.xml');
    assert.equal(map.status, 200, `${site.key}: hidden sitemap 200`);
    assert.ok(map.body.includes(`${site.base}/blog/${POST.slug}`), `${site.key}: hidden sitemap still lists the post`);
    assert.ok(map.body.includes(`${site.base}/blog<`), `${site.key}: hidden sitemap still lists /blog`);
  }

  // 4. blog off: links removed, /blog and post 404, sitemap has no blog URLs.
  {
    const worker = (await load('off')).default;
    const env = envFor(site, { ...common, blog: false, blog_nav: false }, { on: false });
    const home = await get(worker, env, site, '/');
    assert.equal(home.status, 200, `${site.key}: home 200 when blog off`);
    assert.ok(!home.body.includes('data-ln-mod="blog"'), `${site.key}: home has no blog link when blog off`);
    assert.ok(!/href="\/blog"/.test(home.body), `${site.key}: home has no /blog link when blog off`);
    const idx = await get(worker, env, site, '/blog');
    assert.equal(idx.status, 404, `${site.key}: /blog 404 when blog off`);
    const post = await get(worker, env, site, '/blog/' + POST.slug);
    assert.equal(post.status, 404, `${site.key}: post 404 when blog off`);
    const map = await get(worker, env, site, '/sitemap.xml');
    assert.equal(map.status, 200, `${site.key}: off sitemap 200`);
    assert.ok(!map.body.includes(`${site.base}/blog`), `${site.key}: off sitemap has no blog URLs`);
  }
}

console.log('blog nav: cove, meiji and canrocks links, on/hidden/off routes, noindex and sitemap states verified');
