// Proves the Meiji worker sends applications and reservations to the portal API client
// (bounded retries, one idempotency key, exact visitor copy) and never writes personal D1.
import assert from 'node:assert/strict';

globalThis.caches ??= { default: { match: async () => null, put: async () => {} } };
const realSetTimeout = globalThis.setTimeout;
globalThis.setTimeout = (fn) => realSetTimeout(fn, 0);

const OUTAGE = 'We couldn’t send your form right now. Your information has not been submitted. Please try again.';
const ALREADY = 'We already have this submission. Please wait while we process it.';
const worker = (await import(new URL('./worker.js', import.meta.url).href + '?submit=' + Math.random())).default;

function envFor() {
  return { SITE_SUBMIT_SECRET: 'meiji-secret', SITE_SUBMIT_URL: 'https://portal.example' };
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
async function submit(path, payload, env = envFor()) {
  const workerModule = worker;
  const tasks = [];
  const ctx = { waitUntil(p) { tasks.push(Promise.resolve(p)); } };
  const req = new Request('https://meijiok.com' + path, { method: 'POST', headers: { 'content-type': 'application/json', 'cf-connecting-ip': '203.0.113.9' }, body: JSON.stringify(payload) });
  const res = await workerModule.fetch(req, env, ctx);
  const body = await res.json();
  await Promise.all(tasks);
  return { status: res.status, body };
}
const base = {
  name: 'Jordan Lee', phone: '4055551234', email: 'jordan@example.com',
  position: 'Cook', days: ['Mon'], shifts: ['Lunch'], consent: true, elapsed: 5000,
};

// Success: one POST to the contract route with auth, idempotency key and data.
{
  const calls = mock(() => new Response('{"ok":true,"id":4242,"duplicate":false}', { status: 201, headers: { 'content-type': 'application/json' } }));
  const r = await submit('/api/apply', base);
  assert.equal(r.status, 200);
  assert.deepEqual(r.body, { ok: true, id: 4242 });
  assert.equal(calls.length, 1);
  assert.equal(calls[0].url, 'https://portal.example/api/site-submit/v1/application');
  assert.equal(calls[0].method, 'POST');
  assert.equal(calls[0].headers.get('authorization'), 'Bearer meiji-secret');
  assert.match(calls[0].headers.get('idempotency-key'), /^[0-9a-f-]{36}$/i);
  const body = JSON.parse(calls[0].body);
  assert.equal(body.site, 'meiji');
  assert.ok(!Number.isNaN(Date.parse(body.submitted_at)));
  assert.equal(body.data.name, base.name);
  assert.equal(body.data.position, 'Cook');
  assert.deepEqual(body.data.days, ['Mon']);
  assert.equal(body.data.ip, '203.0.113.9');
}

// 503 then 201: retried with the same key and payload.
{
  const calls = mock((_, n) => n === 1
    ? new Response('{"ok":false,"error":"temporarily_unavailable"}', { status: 503 })
    : new Response('{"ok":true,"id":11}', { status: 201 }));
  const r = await submit('/api/apply', base);
  assert.equal(r.body.ok, true);
  assert.equal(calls.length, 2);
  assert.equal(calls[0].headers.get('idempotency-key'), calls[1].headers.get('idempotency-key'));
  assert.equal(calls[0].body, calls[1].body);
}

// Network error then 200 replay.
{
  const calls = mock((_, n) => { if (n === 1) throw new Error('offline'); return new Response('{"ok":true,"id":11,"duplicate":true}', { status: 200 }); });
  const r = await submit('/api/apply', base);
  assert.equal(r.body.ok, true);
  assert.equal(calls.length, 2);
  assert.equal(calls[0].headers.get('idempotency-key'), calls[1].headers.get('idempotency-key'));
}

// Exhausted 503: four total attempts, same key, exact visitor copy, no success.
{
  const calls = mock(() => new Response('{"ok":false,"error":"temporarily_unavailable"}', { status: 503 }));
  const r = await submit('/api/apply', base);
  assert.equal(r.status, 503);
  assert.deepEqual(r.body, { ok: false, error: OUTAGE });
  assert.equal(calls.length, 4);
  assert.equal(new Set(calls.map(c => c.headers.get('idempotency-key'))).size, 1);
}

// 409 is not retried and carries the exact copy.
{
  const calls = mock(() => new Response('{"ok":false,"error":"already_received"}', { status: 409 }));
  const r = await submit('/api/apply', base);
  assert.equal(r.status, 409);
  assert.deepEqual(r.body, { ok: false, error: ALREADY });
  assert.equal(calls.length, 1);
}

// 400 is not retried.
{
  const calls = mock(() => new Response('{"ok":false,"error":"invalid_submission"}', { status: 400 }));
  const r = await submit('/api/apply', base);
  assert.equal(r.status, 400);
  assert.equal(r.body.ok, false);
  assert.equal(calls.length, 1);
}

// Honeypot: dropped before any portal call.
{
  const calls = mock(() => new Response('{"ok":true,"id":1}', { status: 201 }));
  const r = await submit('/api/apply', { ...base, website: 'http://spam.example' });
  assert.equal(r.body.ok, true);
  assert.equal(calls.length, 0);
}

// Loyalty club uses loyalty-member kind and never personal D1.
{
  const calls = mock(() => new Response('{"ok":true,"id":7}', { status: 201 }));
  const r = await submit('/api/club', { name: 'Pat', email: 'pat@example.com', phone: '4055550101', location: 'okc-memorial', consent: 'yes', elapsed: 5000 });
  assert.equal(r.body.ok, true);
  assert.equal(calls.length, 1);
  assert.equal(calls[0].url, 'https://portal.example/api/site-submit/v1/loyalty-member');
  const body = JSON.parse(calls[0].body);
  assert.equal(body.site, 'meiji');
  assert.equal(body.data.location, 'okc-memorial');
}

console.log('meiji submit client: all checks pass');
