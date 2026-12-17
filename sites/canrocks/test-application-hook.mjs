// Proves the CanRocks worker sends applications through the portal API client and never
// writes personal D1.
import assert from 'node:assert/strict';

globalThis.caches ??= { default: { match: async () => null, put: async () => {} } };
const realSetTimeout = globalThis.setTimeout;
globalThis.setTimeout = (fn) => realSetTimeout(fn, 0);

const OUTAGE = 'We couldn’t send your form right now. Your information has not been submitted. Please try again.';
const worker = (await import(new URL('./worker.js', import.meta.url).href + '?submit=' + Math.random())).default;

function envFor() {
  return { SITE_SUBMIT_SECRET: 'canrocks-secret', SITE_SUBMIT_URL: 'https://portal.example' };
}
function mock(handler) {
  const calls = [];
  globalThis.fetch = async (url, init) => {
    const rec = { url: String(url), method: init && init.method, headers: new Headers((init && init.headers) || {}), body: init && init.body };
    calls.push(rec);
    return handler(rec, calls.length);
  };
  return calls;
}
async function submit(payload, env = envFor()) {
  const req = new Request('https://canrocks.loadednacho.com/api/apply', { method: 'POST', headers: { 'content-type': 'application/json', 'cf-connecting-ip': '203.0.113.9' }, body: JSON.stringify(payload) });
  const res = await worker.fetch(req, env, { waitUntil() {} });
  return { status: res.status, body: await res.json() };
}
const base = { name: 'Jordan Lee', phone: '4055551234', email: 'jordan@example.com', position: 'Cook', days: ['Mon'], shifts: ['Lunch'], consent: true, elapsed: 5000 };

{
  const calls = mock(() => new Response('{"ok":true,"id":4242,"duplicate":false}', { status: 201 }));
  const r = await submit(base);
  assert.equal(r.status, 200);
  assert.deepEqual(r.body, { ok: true, id: 4242 });
  assert.equal(calls.length, 1);
  assert.equal(calls[0].url, 'https://portal.example/api/site-submit/v1/application');
  assert.equal(calls[0].headers.get('authorization'), 'Bearer canrocks-secret');
  const body = JSON.parse(calls[0].body);
  assert.equal(body.site, 'canrocks');
  assert.equal(body.data.name, base.name);
  assert.equal(body.data.ip, '203.0.113.9');
}

{
  const calls = mock((_, n) => n === 1 ? new Response('{"ok":false}', { status: 503 }) : new Response('{"ok":true,"id":9}', { status: 201 }));
  const r = await submit(base);
  assert.equal(r.body.ok, true);
  assert.equal(calls.length, 2);
  assert.equal(calls[0].headers.get('idempotency-key'), calls[1].headers.get('idempotency-key'));
}

{
  const calls = mock(() => new Response('{"ok":false,"error":"temporarily_unavailable"}', { status: 503 }));
  const r = await submit(base);
  assert.equal(r.status, 503);
  assert.deepEqual(r.body, { ok: false, error: OUTAGE });
  assert.equal(calls.length, 4);
}

{
  const calls = mock(() => new Response('{"ok":true,"id":1}', { status: 201 }));
  const r = await submit({ ...base, website: 'http://spam.example' });
  assert.equal(r.body.ok, true);
  assert.equal(calls.length, 0);
}

console.log('canrocks submit client: all checks pass');
