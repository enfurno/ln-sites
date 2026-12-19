// Proves the Feast Buffet and Taste of China HTML carries a content-derived Last-Modified (and weak
// ETag) and answers a matching If-Modified-Since / If-None-Match with 304 and no body, while a
// different date or tag gets the full page and HEAD stays untagged. Builds the bundles first so it
// tests what upload-prod would actually ship.
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath, pathToFileURL } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));
execFileSync(process.execPath, ['build.mjs'], { cwd: HERE, stdio: 'pipe' });

const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'ln-feast-toc-validators-'));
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

const workerEnv = { PORTAL: { fetch: async () => new Response('{}') } };
const ctx = { waitUntil() {} };
async function get(worker, url, headers = {}, method = 'GET') {
  const res = await worker.fetch(new Request(url, { method, headers }), workerEnv, ctx);
  return { res, body: method === 'HEAD' ? '' : await res.text() };
}

const contentDate = body => {
  const d = crypto.createHash('sha256').update(Buffer.from(body, 'utf8')).digest();
  return 788918400 + (d.readUInt32BE(0) % 1000000000);
};

for (const [name, host] of [['feast-loadednacho', 'feastbuffetok.com'], ['tasteofchina-loadednacho', 'tasteofchinaok.com']]) {
  const worker = await loadBundle(name);
  const home = await get(worker, 'https://' + host + '/');
  assert.equal(home.res.status, 200, host + ' home 200');
  assert.match(home.res.headers.get('content-type') || '', /^text\/html/i, host + ' home is HTML');

  const cc = home.res.headers.get('cache-control') || '';
  assert.match(cc, /\bno-cache\b/, host + ' keeps cache-control no-cache');
  assert.ok(!/no-transform/.test(cc), host + ' does not use no-transform');

  const etag = home.res.headers.get('etag') || '';
  assert.match(etag, /^W\/"[0-9a-f]{32}"$/, host + ' etag is a weak 32-hex tag');
  const lm = home.res.headers.get('last-modified') || '';
  const lmMs = Date.parse(lm);
  assert.ok(Number.isFinite(lmMs), host + ' last-modified is a date');
  assert.ok(lmMs <= Date.now(), host + ' last-modified is not in the future');
  assert.equal(Math.floor(lmMs / 1000), contentDate(home.body), host + ' last-modified comes from the served bytes');

  const ims = await get(worker, 'https://' + host + '/', { 'if-modified-since': lm });
  assert.equal(ims.res.status, 304, host + ' matching If-Modified-Since gets 304');
  assert.equal(ims.body.length, 0, host + ' 304 has no body');
  assert.equal(ims.res.headers.get('last-modified'), lm, host + ' 304 repeats last-modified');
  assert.equal(ims.res.headers.get('etag'), etag, host + ' 304 repeats etag');

  const stale = await get(worker, 'https://' + host + '/', { 'if-modified-since': new Date(lmMs - 86400000).toUTCString() });
  assert.equal(stale.res.status, 200, host + ' a different date gets the full page');
  assert.ok(stale.body.length > 1000, host + ' full page has its body');

  const inm = await get(worker, 'https://' + host + '/', { 'if-none-match': etag });
  assert.equal(inm.res.status, 304, host + ' matching If-None-Match gets 304');
  assert.equal(inm.body.length, 0, host + ' If-None-Match 304 has no body');
  const badInm = await get(worker, 'https://' + host + '/', { 'if-none-match': '"deadbeefdeadbeefdeadbeefdeadbeef"' });
  assert.equal(badInm.res.status, 200, host + ' a different tag gets the full page');

  const head = await get(worker, 'https://' + host + '/', {}, 'HEAD');
  assert.equal(head.res.headers.get('last-modified'), null, host + ' HEAD stays untagged (no last-modified)');
  assert.equal(head.res.headers.get('etag'), null, host + ' HEAD stays untagged (no etag)');

  const nf = await get(worker, 'https://' + host + '/nope');
  assert.equal(nf.res.status, 404);
  assert.equal(nf.res.headers.get('last-modified'), null, host + ' 404 has no validator');
  const robots = await get(worker, 'https://' + host + '/robots.txt');
  assert.equal(robots.res.headers.get('last-modified'), null, host + ' robots.txt has no validator');
  assert.equal(robots.res.headers.get('etag'), null, host + ' robots.txt has no etag');
}

// The second Feast location is a different page with its own content date.
const feast = await loadBundle('feast-loadednacho');
const mw = await get(feast, 'https://feastbuffetok.com/?loc=midwest-city');
assert.equal(mw.res.status, 200);
const mwMs = Date.parse(mw.res.headers.get('last-modified') || '');
assert.equal(Math.floor(mwMs / 1000), contentDate(mw.body), 'midwest-city last-modified comes from its own bytes');
const mwIms = await get(feast, 'https://feastbuffetok.com/?loc=midwest-city', { 'if-modified-since': mw.res.headers.get('last-modified') || '' });
assert.equal(mwIms.res.status, 304, 'midwest-city revalidates with 304');

console.log('feast/toc validators ok: content-derived last-modified + weak etag, 304 on match, full page otherwise, HEAD untagged');
