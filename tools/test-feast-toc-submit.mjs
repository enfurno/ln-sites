// Proves the Feast and Taste of China production bundles send reservations through the
// portal API client with the right site slug and never touch personal D1.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const realSetTimeout = globalThis.setTimeout;
globalThis.setTimeout = (fn) => realSetTimeout(fn, 0);
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
// dist/ is generated and not committed; build the current template before importing it.
execFileSync(process.execPath, ['build.mjs'], { cwd: path.join(ROOT, 'sites/feast-toc-src'), stdio: 'ignore' });
const mods = [
  ['feast-loadednacho.js', 'feastbuffet'],
  ['tasteofchina-loadednacho.js', 'tasteofchina'],
];
const payload = { name: 'Pat Doe', phone: '4055550101', email: 'pat@example.com', date: '2026-12-25', time: '18:00', party: '4', notes: 'Window seat', elapsed: 5000 };

for (const [file, slug] of mods) {
  const calls = [];
  globalThis.fetch = async (url, init) => {
    calls.push({ url: String(url), headers: new Headers((init && init.headers) || {}), body: init && init.body });
    return new Response('{"ok":true,"id":31}', { status: 201 });
  };
  const full = path.join(ROOT, 'sites/feast-toc-src/dist', file);
  const worker = (await import(pathToFileURL(full).href + '?t=' + Math.random())).default;
  const req = new Request('https://example.com/api/reserve', { method: 'POST', headers: { 'content-type': 'application/json', 'cf-connecting-ip': '203.0.113.9' }, body: JSON.stringify(payload) });
  const res = await worker.fetch(req, { SITE_SUBMIT_SECRET: 'x', SITE_SUBMIT_URL: 'https://portal.example' }, { waitUntil() {} });
  const body = await res.json();
  assert.equal(res.status, 200);
  assert.equal(body.ok, true);
  assert.equal(body.id, 31);
  assert.equal(calls.length, 1);
  assert.equal(calls[0].url, 'https://portal.example/api/site-submit/v1/reservation');
  const sent = JSON.parse(calls[0].body);
  assert.equal(sent.site, slug);
  assert.equal(sent.data.date, '2026-12-25');
  assert.equal(sent.data.party, '4');
  assert.equal(sent.data.ip, '203.0.113.9');
}

console.log('feast/toc submit client: all checks pass');
