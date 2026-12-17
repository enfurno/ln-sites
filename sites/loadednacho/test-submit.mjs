// Proves Loaded Nacho contact and subscriber form writes go over the portal API client
// and never touch personal D1.
import assert from 'node:assert/strict';

globalThis.caches ??= { default: { match: async () => null, put: async () => {} } };
const realSetTimeout = globalThis.setTimeout;
globalThis.setTimeout = (fn) => realSetTimeout(fn, 0);

const OUTAGE = 'We couldn’t send your form right now. Your information has not been submitted. Please try again.';
const worker = (await import(new URL('./worker.js', import.meta.url).href + '?submit=' + Math.random())).default;

function envFor() {
  return { SITE_SUBMIT_SECRET: 'ln-secret', SITE_SUBMIT_URL: 'https://portal.example' };
}
function mock(handler) {
  const calls = [];
  globalThis.fetch = async (url, init) => {
    const rec = { url: String(url), headers: new Headers((init && init.headers) || {}), body: init && init.body };
    calls.push(rec);
    return handler(rec, calls.length);
  };
  return calls;
}
async function submit(path, payload, env = envFor()) {
  const req = new Request('https://loadednacho.com' + path, { method: 'POST', headers: { 'content-type': 'application/json', 'cf-connecting-ip': '203.0.113.9' }, body: JSON.stringify(payload) });
  const res = await worker.fetch(req, env, { waitUntil() {} });
  return { status: res.status, body: await res.json() };
}
const contact = { name: 'Pat Doe', email: 'Pat@Example.com', phone: '4055550101', business: 'Acme', service: 'Website', message: 'Hello there', elapsed: 5000 };

// Contact without subscribe: one contacts write.
{
  const calls = mock(() => new Response('{"ok":true,"id":5}', { status: 201 }));
  const r = await submit('/api/contact', contact);
  assert.equal(r.status, 200);
  assert.deepEqual(r.body, { ok: true });
  assert.equal(calls.length, 1);
  assert.equal(calls[0].url, 'https://portal.example/api/site-submit/v1/contact');
  assert.equal(calls[0].headers.get('authorization'), 'Bearer ln-secret');
  const body = JSON.parse(calls[0].body);
  assert.equal(body.site, 'loadednacho');
  assert.equal(body.data.email, 'pat@example.com');
  assert.equal(body.data.subscribe, false);
  assert.equal(body.data.ip, '203.0.113.9');
}

// Contact with subscribe: contacts then subscriber, both over the API.
{
  const calls = mock((rec) => rec.url.endsWith('/contact')
    ? new Response('{"ok":true,"id":6}', { status: 201 })
    : new Response('{"ok":true,"id":7}', { status: 201 }));
  const r = await submit('/api/contact', { ...contact, subscribe: 'on' });
  assert.equal(r.body.ok, true);
  assert.equal(calls.length, 2);
  assert.equal(calls[0].url, 'https://portal.example/api/site-submit/v1/contact');
  assert.equal(calls[1].url, 'https://portal.example/api/site-submit/v1/subscriber');
  assert.equal(JSON.parse(calls[1].body).data.source, 'contact-form');
}

// Standalone subscribe: subscriber kind with join-list source.
{
  const calls = mock(() => new Response('{"ok":true,"id":8}', { status: 201 }));
  const r = await submit('/api/subscribe', { name: 'Pat', email: 'pat@example.com', elapsed: 5000 });
  assert.equal(r.body.ok, true);
  assert.equal(calls.length, 1);
  assert.equal(calls[0].url, 'https://portal.example/api/site-submit/v1/subscriber');
  assert.equal(JSON.parse(calls[0].body).data.source, 'join-list');
}

// Outage after retries: exact copy, no false success.
{
  const calls = mock(() => new Response('{"ok":false,"error":"temporarily_unavailable"}', { status: 503 }));
  const r = await submit('/api/contact', contact);
  assert.equal(r.status, 503);
  assert.deepEqual(r.body, { ok: false, error: OUTAGE });
  assert.equal(calls.length, 4);
  assert.equal(new Set(calls.map(c => c.headers.get('idempotency-key'))).size, 1);
}

// Honeypot is dropped before any portal call.
{
  const calls = mock(() => new Response('{"ok":true,"id":9}', { status: 201 }));
  const r = await submit('/api/contact', { ...contact, website: 'http://spam.example' });
  assert.equal(r.body.ok, true);
  assert.equal(calls.length, 0);
}

console.log('loadednacho submit client: all checks pass');
