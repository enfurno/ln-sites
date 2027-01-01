// Proves the production Feast Buffet and Taste of China bundles are indexable (no noindex meta or
// header, robots.txt Allow, sitemap 200, default canonical without ?loc=okc), while preview bundles
// stay noindex. Builds the bundles first so it tests what upload-prod would actually ship.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath, pathToFileURL } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));
execFileSync(process.execPath, ['build.mjs'], { cwd: HERE, stdio: 'pipe' });

const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'ln-feast-toc-indexing-'));
const HOURS = {
  feastbuffet: {
    client: 'Feast Buffet',
    locations: [
      { slug: 'okc', name: 'Oklahoma City', status: 'open', address: '6512 NW Expressway, Oklahoma City, OK 73132', phone: '(405) 603-8668' },
      { slug: 'midwest-city', name: 'Midwest City', status: 'open', address: '5807 SE 15th St, Midwest City, OK 73110', phone: '(405) 931-2879' },
    ],
  },
  tasteofchina: {
    client: 'Taste of China',
    locations: [{ slug: 'okc', name: 'Oklahoma City', status: 'open', address: '1234 S Western Ave, Oklahoma City, OK 73109', phone: '(405) 555-0100' }],
  },
};

globalThis.fetch = async (url) => {
  const u = String(url);
  const m = u.match(/\/api\/hours\/(feastbuffet|tasteofchina)$/);
  if (m) return new Response(JSON.stringify(HOURS[m[1]]), { headers: { 'content-type': 'application/json' } });
  return new Response(JSON.stringify({ error: 'not found' }), { status: 404, headers: { 'content-type': 'application/json' } });
};

async function loadBundle(name) {
  const src = fs.readFileSync(path.join(HERE, 'dist', name + '.js'), 'utf8');
  const file = path.join(TMP, name + '.mjs');
  fs.writeFileSync(file, src);
  return (await import(pathToFileURL(file).href)).default;
}

async function get(worker, url) {
  const res = await worker.fetch(new Request(url), { PORTAL: { fetch: async () => new Response('{}') } }, { waitUntil() {} });
  return { res, body: await res.text() };
}

const canonicalOf = html => (html.match(/<link rel="canonical" href="([^"]+)">/) || [])[1];

const feastProd = await loadBundle('feast-loadednacho');
const tocProd = await loadBundle('tasteofchina-loadednacho');
const feastPreview = await loadBundle('feast-preview');
const tocPreview = await loadBundle('toc-preview');

for (const [worker, host] of [[feastProd, 'feastbuffetok.com'], [tocProd, 'tasteofchinaok.com']]) {
  const home = await get(worker, 'https://' + host + '/');
  assert.equal(home.res.status, 200, host + ' home 200');
  assert.ok(!/name="robots"[^>]*noindex/i.test(home.body), host + ' has no noindex meta');
  assert.ok(!home.body.includes('noindex,nofollow'), host + ' HTML has no noindex string');
  assert.equal(home.res.headers.get('x-robots-tag'), null, host + ' has no x-robots-tag header');
  assert.match(home.res.headers.get('x-ms-live') || '', /^hours:\d;location:1;/, host + ' still reports live data');

  const robots = await get(worker, 'https://' + host + '/robots.txt');
  assert.equal(robots.res.status, 200, host + ' robots 200');
  assert.match(robots.body, /^User-agent: \*$/m);
  assert.match(robots.body, /^Allow: \/$/m, host + ' robots Allow: /');
  assert.ok(!/^Disallow: \/$/m.test(robots.body), host + ' robots has no Disallow: /');
  assert.match(robots.body, new RegExp('^Sitemap: https://' + host.replace(/\./g, '\\.') + '/sitemap\\.xml$', 'm'));

  const sitemap = await get(worker, 'https://' + host + '/sitemap.xml');
  assert.equal(sitemap.res.status, 200, host + ' sitemap 200');
  assert.match(sitemap.res.headers.get('content-type') || '', /application\/xml/);
  assert.match(sitemap.body, /^<\?xml /);
  assert.match(sitemap.body, new RegExp('<loc>https://' + host.replace(/\./g, '\\.') + '/</loc>'));
  assert.ok(!sitemap.body.includes('?loc=okc'), host + ' sitemap omits the default ?loc=okc');

  const notFound = await get(worker, 'https://' + host + '/nope');
  assert.equal(notFound.res.status, 404);
  assert.match(notFound.res.headers.get('x-robots-tag') || '', /noindex/);
}

// Feast: default canonical is the bare host, ?loc= only for the non-default location, www folds to apex.
for (const [url, want] of [
  ['https://feastbuffetok.com/', 'https://feastbuffetok.com/'],
  ['https://feastbuffetok.com/?loc=okc', 'https://feastbuffetok.com/'],
  ['https://feastbuffetok.com/?loc=midwest-city', 'https://feastbuffetok.com/?loc=midwest-city'],
  ['https://www.feastbuffetok.com/?loc=midwest-city', 'https://feastbuffetok.com/?loc=midwest-city'],
]) {
  const r = await get(feastProd, url);
  assert.equal(canonicalOf(r.body), want, url + ' canonical');
}

const feastSitemap = await get(feastProd, 'https://feastbuffetok.com/sitemap.xml');
assert.match(feastSitemap.body, /<loc>https:\/\/feastbuffetok\.com\/\?loc=midwest-city<\/loc>/);

// Taste of China: one location, bare-host canonical.
assert.equal(canonicalOf((await get(tocProd, 'https://tasteofchinaok.com/')).body), 'https://tasteofchinaok.com/');
assert.equal(canonicalOf((await get(tocProd, 'https://www.tasteofchinaok.com/')).body), 'https://tasteofchinaok.com/');

// Previews stay out of search.
for (const [worker, host] of [[feastPreview, 'feast-preview.loadednacho-agency.workers.dev'], [tocPreview, 'toc-preview.loadednacho-agency.workers.dev']]) {
  const home = await get(worker, 'https://' + host + '/');
  assert.match(home.body, /<meta name="robots" content="noindex,nofollow">/, host + ' preview keeps noindex meta');
  assert.match(home.res.headers.get('x-robots-tag') || '', /noindex, nofollow/, host + ' preview keeps noindex header');
  const robots = await get(worker, 'https://' + host + '/robots.txt');
  assert.match(robots.body, /^Disallow: \/$/m, host + ' preview robots Disallow: /');
}

console.log('feast/toc indexing ok: production indexable + sitemap + canonical, previews noindex');
