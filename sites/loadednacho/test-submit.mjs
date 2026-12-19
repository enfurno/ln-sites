// Proves Loaded Nacho contact and subscriber form writes go over the portal API client
// with the corrected contract and never touch personal D1 or the old PORTAL handoff.
import assert from 'node:assert/strict';

globalThis.caches ??= { default: { match: async () => null, put: async () => {} } };
const realSetTimeout = globalThis.setTimeout;
let delays = [];
globalThis.setTimeout = (fn, ms) => {
  if (typeof ms === 'number') delays.push(ms);
  return realSetTimeout(fn, 0);
};

const OUTAGE = 'We couldn’t send your form right now. Your information has not been submitted. Please try again.';
const ALREADY = 'We already have this submission. Please wait while we process it.';
const CHECK = 'Please check the form and try again.';
const CONTACT_KEYS = ['business', 'elapsed', 'email', 'location', 'message', 'name', 'phone', 'service', 'subscribe', 'website'];
const SUBSCRIBER_KEYS = ['elapsed', 'email', 'name', 'website'];
const UUID_V4 = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

const worker = (await import(new URL('./worker.js', import.meta.url).href + '?submit=' + Math.random())).default;

function envFor(extra = {}) {
  const env = {
    SITE_SUBMIT_SECRET: JSON.stringify({ current: 'ln-secret', previous: '' }),
    SITE_SUBMIT_URL: 'https://portal.example',
    ...extra,
  };
  Object.defineProperty(env, 'DB', { get() { throw new Error('env.DB must not be accessed'); } });
  Object.defineProperty(env, 'PORTAL', { get() { throw new Error('env.PORTAL must not be accessed'); } });
  return env;
}
function mock(handler) {
  const calls = [];
  globalThis.fetch = async (url, init = {}) => {
    const rec = {
      url: String(url),
      method: init.method,
      headers: new Headers(init.headers || {}),
      body: init.body,
    };
    calls.push(rec);
    return handler(rec, calls.length);
  };
  return calls;
}
async function submit(path, payload, env = envFor()) {
  const req = new Request('https://loadednacho.com' + path, {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'cf-connecting-ip': '203.0.113.9', 'user-agent': 'test-agent' },
    body: JSON.stringify(payload),
  });
  const res = await worker.fetch(req, env, { waitUntil() {} });
  return { status: res.status, body: await res.json() };
}
const contact = {
  name: 'Pat Doe',
  email: 'Pat@Example.com',
  phone: '4055550101',
  business: 'Acme',
  service: 'Website',
  message: 'Hello there',
  elapsed: 5000,
};

// Contact without subscribe: one contact call, parsed secret Bearer, allow-list data only.
{
  delays = [];
  const calls = mock(() => new Response('{"ok":true,"id":5,"duplicate":false}', { status: 201 }));
  const r = await submit('/api/contact', { ...contact, subscribe: false, ip: '198.51.100.7', user_agent: 'spoofed', source: 'bad' });
  assert.equal(r.status, 200);
  assert.deepEqual(r.body, { ok: true });
  assert.equal(calls.length, 1);
  assert.equal(calls[0].url, 'https://portal.example/api/site-submit/v1/contact');
  assert.equal(calls[0].method, 'POST');
  assert.equal(calls[0].headers.get('authorization'), 'Bearer ln-secret');
  assert.equal(calls[0].headers.get('content-type'), 'application/json');
  const key = calls[0].headers.get('idempotency-key');
  assert.match(key, UUID_V4, 'idempotency key is a UUID v4');
  const body = JSON.parse(calls[0].body);
  assert.deepEqual(Object.keys(body).sort(), ['data', 'site', 'submitted_at']);
  assert.equal(body.site, 'loadednacho');
  assert.ok(/^\d{4}-\d{2}-\d{2}T/.test(body.submitted_at) && Number.isFinite(Date.parse(body.submitted_at)), 'submitted_at is ISO-8601');
  assert.deepEqual(Object.keys(body.data).sort(), CONTACT_KEYS, 'contact data carries only allow-listed keys');
  assert.equal(body.data.email, 'pat@example.com');
  assert.equal(body.data.name, 'Pat Doe');
  assert.equal(body.data.phone, '4055550101');
  assert.equal(body.data.business, 'Acme');
  assert.equal(body.data.service, 'Website');
  assert.equal(body.data.message, 'Hello there');
  assert.equal(body.data.location, '');
  assert.equal(body.data.website, '');
  assert.equal(body.data.elapsed, 5000);
  assert.equal(body.data.subscribe, false);
  assert.equal(body.data.ip, undefined, 'ip is dropped');
  assert.equal(body.data.user_agent, undefined, 'user_agent is dropped');
  assert.equal(body.data.source, undefined, 'source is not sent');
}

// Contact with opt-in subscribe: ONE contact call with subscribe:true, no second subscriber POST.
{
  const calls = mock(() => new Response('{"ok":true,"id":6,"duplicate":false}', { status: 201 }));
  const r = await submit('/api/contact', { ...contact, subscribe: '1' });
  assert.equal(r.status, 200);
  assert.deepEqual(r.body, { ok: true });
  assert.equal(calls.length, 1, 'contact opt-in makes one call');
  assert.equal(calls[0].url, 'https://portal.example/api/site-submit/v1/contact');
  const body = JSON.parse(calls[0].body);
  assert.equal(body.data.subscribe, true);
  assert.equal(body.data.ip, undefined);
  assert.equal(body.data.user_agent, undefined);
}

// Standalone subscribe: subscriber kind with its smaller allow-list and no source/ip/user_agent.
{
  const calls = mock(() => new Response('{"ok":true,"id":8,"duplicate":false}', { status: 201 }));
  const r = await submit('/api/subscribe', {
    name: ' Pat ',
    email: 'PAT@Example.com',
    elapsed: 4200,
    website: '',
    source: 'join-list',
    ip: '198.51.100.7',
    user_agent: 'spoofed',
  });
  assert.equal(r.status, 200);
  assert.deepEqual(r.body, { ok: true });
  assert.equal(calls.length, 1);
  assert.equal(calls[0].url, 'https://portal.example/api/site-submit/v1/subscriber');
  assert.equal(calls[0].headers.get('authorization'), 'Bearer ln-secret');
  const body = JSON.parse(calls[0].body);
  assert.deepEqual(Object.keys(body).sort(), ['data', 'site', 'submitted_at']);
  assert.equal(body.site, 'loadednacho');
  assert.deepEqual(Object.keys(body.data).sort(), SUBSCRIBER_KEYS, 'subscriber data carries only allow-listed keys');
  assert.equal(body.data.email, 'pat@example.com');
  assert.equal(body.data.name, 'Pat');
  assert.equal(body.data.website, '');
  assert.equal(body.data.elapsed, 4200);
  assert.equal(body.data.source, undefined);
  assert.equal(body.data.ip, undefined);
  assert.equal(body.data.user_agent, undefined);
}

// Replay response 200 duplicate:true still shows the existing success.
{
  const calls = mock(() => new Response('{"ok":true,"id":5,"duplicate":true}', { status: 200 }));
  const r = await submit('/api/contact', contact);
  assert.equal(r.status, 200);
  assert.deepEqual(r.body, { ok: true });
  assert.equal(calls.length, 1);
}

// 400 validation failure: no retry, check copy, raw server error not exposed.
{
  const calls = mock(() => new Response('{"ok":false,"error":"invalid_submission"}', { status: 400 }));
  const r = await submit('/api/contact', contact);
  assert.equal(r.status, 400);
  assert.deepEqual(r.body, { ok: false, error: CHECK });
  assert.equal(calls.length, 1);
  assert.ok(!JSON.stringify(r.body).includes('invalid_submission'));
}

// 401 bad secret: no retry, terminal outage, no secret or server error leaked.
{
  const calls = mock(() => new Response('{"ok":false,"error":"unauthorized"}', { status: 401 }));
  const r = await submit('/api/contact', contact);
  assert.equal(r.status, 503);
  assert.deepEqual(r.body, { ok: false, error: OUTAGE });
  assert.equal(calls.length, 1);
  const text = JSON.stringify(r.body);
  assert.ok(!text.includes('ln-secret'));
  assert.ok(!text.includes('unauthorized'));
}

// 403 forbidden kind: no retry, terminal outage.
{
  const calls = mock(() => new Response('{"ok":false,"error":"forbidden"}', { status: 403 }));
  const r = await submit('/api/contact', contact);
  assert.equal(r.status, 503);
  assert.deepEqual(r.body, { ok: false, error: OUTAGE });
  assert.equal(calls.length, 1);
}

// 409 duplicate/conflict: no retry, duplicate copy and 409.
{
  const calls = mock(() => new Response('{"ok":false,"error":"already_received"}', { status: 409 }));
  const r = await submit('/api/contact', contact);
  assert.equal(r.status, 409);
  assert.deepEqual(r.body, { ok: false, error: ALREADY });
  assert.equal(calls.length, 1);
}

// 503 exhausted: 4 calls, same idempotency key, 250/750/1500 ms backoff, outage copy after retries.
{
  delays = [];
  const calls = mock(() => new Response('{"ok":false,"error":"temporarily_unavailable"}', { status: 503 }));
  const r = await submit('/api/contact', contact);
  assert.equal(r.status, 503);
  assert.deepEqual(r.body, { ok: false, error: OUTAGE });
  assert.equal(calls.length, 4);
  const keys = calls.map(c => c.headers.get('idempotency-key'));
  assert.equal(new Set(keys).size, 1, 'one idempotency key reused across retries');
  assert.match(keys[0], UUID_V4);
  assert.equal(new Set(calls.map(c => c.body)).size, 1, 'same envelope and data reused across retries');
  assert.equal(delays.length, 3);
  [250, 750, 1500].forEach((base, i) => {
    assert.ok(delays[i] >= base && delays[i] < base + 100, 'retry ' + (i + 1) + ' delay near ' + base + ' ms, got ' + delays[i]);
  });
}

// 429 rate limiting: retries reuse the key and succeed when the portal recovers.
{
  delays = [];
  const calls = mock((rec, n) => n <= 2
    ? new Response('{"ok":false,"error":"rate_limited","retry_after":1}', { status: 429 })
    : new Response('{"ok":true,"id":9,"duplicate":false}', { status: 201 }));
  const r = await submit('/api/contact', contact);
  assert.equal(r.status, 200);
  assert.deepEqual(r.body, { ok: true });
  assert.equal(calls.length, 3);
  assert.equal(new Set(calls.map(c => c.headers.get('idempotency-key'))).size, 1);
}

// 429 exhausted: after retries the visitor sees the outage copy with status 503, not retry_after.
{
  delays = [];
  const calls = mock(() => new Response('{"ok":false,"error":"rate_limited","retry_after":5}', { status: 429 }));
  const r = await submit('/api/contact', contact);
  assert.equal(r.status, 503);
  assert.deepEqual(r.body, { ok: false, error: OUTAGE });
  assert.equal(calls.length, 4);
}

// Network failure: retries with the same key, then outage copy.
{
  delays = [];
  const calls = [];
  globalThis.fetch = async (url, init = {}) => {
    calls.push({ url: String(url), headers: new Headers(init.headers || {}) });
    throw new Error('network down ' + 'ln-secret');
  };
  const r = await submit('/api/contact', contact);
  assert.equal(r.status, 503);
  assert.deepEqual(r.body, { ok: false, error: OUTAGE });
  assert.equal(calls.length, 4);
  assert.equal(new Set(calls.map(c => c.headers.get('idempotency-key'))).size, 1);
  assert.ok(!JSON.stringify(r.body).includes('ln-secret'));
  assert.ok(!JSON.stringify(r.body).includes('network down'));
}

// Elapsed is capped at the portal maximum (3,600,000 ms) before both contact and subscriber calls;
// fast timings are preserved.
{
  const calls = mock(() => new Response('{"ok":true,"id":11,"duplicate":false}', { status: 201 }));
  let r = await submit('/api/contact', { ...contact, elapsed: 3600001 });
  assert.equal(r.status, 200);
  r = await submit('/api/contact', { ...contact, elapsed: 800 });
  assert.equal(r.status, 200);
  r = await submit('/api/subscribe', { name: 'Pat', email: 'pat@example.com', elapsed: 3600001, website: '' });
  assert.equal(r.status, 200);
  assert.equal(calls.length, 3);
  assert.equal(JSON.parse(calls[0].body).data.elapsed, 3600000, 'contact elapsed capped');
  assert.equal(JSON.parse(calls[1].body).data.elapsed, 800, 'fast contact timing preserved');
  assert.equal(JSON.parse(calls[2].body).data.elapsed, 3600000, 'subscriber elapsed capped');
}

// Invalid phone text is rejected before any portal call; portal-valid punctuation still passes.
{
  const calls = mock(() => new Response('{"ok":true,"id":12,"duplicate":false}', { status: 201 }));
  let r = await submit('/api/contact', { ...contact, phone: '405-555-0101 ext 2' });
  assert.equal(r.status, 400);
  assert.equal(r.body.ok, false);
  assert.match(r.body.error, /phone number/i);
  assert.equal(calls.length, 0, 'invalid phone never reaches the portal');
  r = await submit('/api/contact', { ...contact, phone: '123' });
  assert.equal(r.status, 400);
  assert.equal(calls.length, 0, 'too-short phone never reaches the portal');
  r = await submit('/api/contact', { ...contact, phone: '+1 (405) 555.0101' });
  assert.equal(r.status, 200);
  assert.equal(calls.length, 1);
  assert.equal(JSON.parse(calls[0].body).data.phone, '+1 (405) 555.0101');
}

// A broken 201 response stream is retried with the same key; the 200 replay succeeds.
{
  delays = [];
  const calls = [];
  globalThis.fetch = async (url, init = {}) => {
    calls.push({ url: String(url), headers: new Headers(init.headers || {}) });
    if (calls.length === 1) {
      return new Response(new ReadableStream({ start(c) { c.error(new Error('body stream broke')); } }), { status: 201 });
    }
    return new Response('{"ok":true,"id":5,"duplicate":true}', { status: 200 });
  };
  const r = await submit('/api/contact', contact);
  assert.equal(r.status, 200);
  assert.deepEqual(r.body, { ok: true });
  assert.equal(calls.length, 2, 'broken 201 stream retried');
  assert.equal(new Set(calls.map(c => c.headers.get('idempotency-key'))).size, 1, 'replay reuses the key');
}

// Malformed JSON on a 201 is terminal, not a transport retry.
{
  const calls = mock(() => new Response('not json', { status: 201 }));
  const r = await submit('/api/contact', contact);
  assert.equal(r.status, 503);
  assert.deepEqual(r.body, { ok: false, error: OUTAGE });
  assert.equal(calls.length, 1);
}

// Honeypot is dropped before any portal call.
{
  const calls = mock(() => new Response('{"ok":true,"id":10,"duplicate":false}', { status: 201 }));
  const r = await submit('/api/contact', { ...contact, website: 'http://spam.example' });
  assert.equal(r.status, 200);
  assert.deepEqual(r.body, { ok: true });
  assert.equal(calls.length, 0);
  const s = await submit('/api/subscribe', { name: 'Pat', email: 'pat@example.com', website: 'http://spam.example', elapsed: 5000 });
  assert.equal(s.status, 200);
  assert.deepEqual(s.body, { ok: true });
  assert.equal(calls.length, 0);
}

// Visit beacon goes to the Mother Sauce site-events API over HTTPS with the site secret, never env.PORTAL.
{
  const calls = mock(() => new Response(null, { status: 204 }));
  const tasks = [];
  const req = new Request('https://loadednacho.com/api/hit', {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'user-agent': 'test-agent' },
    body: JSON.stringify({ p: '/pricing?x=1', r: 'https://google.com/', q: '?utm_source=fb', t: 1 }),
  });
  const res = await worker.fetch(req, envFor(), { waitUntil(p) { tasks.push(Promise.resolve(p)); } });
  assert.equal(res.status, 204);
  await Promise.all(tasks);
  assert.equal(calls.length, 1);
  assert.equal(calls[0].url, 'https://portal.example/api/site-events/v1/hit');
  assert.equal(calls[0].method, 'POST');
  assert.equal(calls[0].headers.get('authorization'), 'Bearer ln-secret');
  assert.equal(calls[0].headers.get('content-type'), 'application/json');
  const hit = JSON.parse(calls[0].body);
  assert.deepEqual(Object.keys(hit).sort(), ['city', 'country', 'host', 'path', 'q', 'ref', 't', 'ua']);
  assert.equal(hit.host, 'loadednacho.com');
  assert.equal(hit.path, '/pricing?x=1');
  assert.equal(hit.ref, 'https://google.com/');
  assert.equal(hit.q, '?utm_source=fb');
  assert.equal(hit.t, 1);
  assert.equal(hit.ua, 'test-agent');
}

// A failed beacon fetch never breaks the 204 and a GET is refused without calling the portal.
{
  const calls = mock(() => { throw new Error('network down'); });
  const tasks = [];
  const res = await worker.fetch(new Request('https://loadednacho.com/api/hit', { method: 'POST', body: '{}' }), envFor(), { waitUntil(p) { tasks.push(Promise.resolve(p)); } });
  assert.equal(res.status, 204);
  await Promise.all(tasks);
  assert.equal(calls.length, 1);
  const g = await worker.fetch(new Request('https://loadednacho.com/api/hit'), envFor(), { waitUntil() {} });
  assert.equal(g.status, 405);
  assert.equal(calls.length, 1);
}

// JSON null and arrays normalize to {} so /api/hit still answers 204.
{
  const calls = mock(() => new Response(null, { status: 204 }));
  const tasks = [];
  for (const body of ['null', '[]']) {
    const res = await worker.fetch(new Request('https://loadednacho.com/api/hit', { method: 'POST', headers: { 'content-type': 'application/json' }, body }), envFor(), { waitUntil(p) { tasks.push(Promise.resolve(p)); } });
    assert.equal(res.status, 204);
  }
  await Promise.all(tasks);
  assert.equal(calls.length, 2);
  assert.ok(calls.every(c => JSON.parse(c.body).path === '/'));
}

console.log('loadednacho submit client: all checks pass');
