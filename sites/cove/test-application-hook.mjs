// Proves the Cove worker sends signups and applications through the portal API client,
// including the resume-attachment route, and never writes personal D1.
import assert from 'node:assert/strict';

globalThis.caches ??= { default: { match: async () => null, put: async () => {} } };
const realSetTimeout = globalThis.setTimeout;
globalThis.setTimeout = (fn) => realSetTimeout(fn, 0);

const OUTAGE = 'We couldn’t send your form right now. Your information has not been submitted. Please try again.';
const worker = (await import(new URL('./worker.js', import.meta.url).href + '?submit=' + Math.random())).default;

function envFor() {
  return { SITE_SUBMIT_SECRET: 'cove-secret', SITE_SUBMIT_URL: 'https://portal.example' };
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
async function submit(path, payload, env = envFor(), form = null) {
  const init = form
    ? { method: 'POST', body: form, headers: { 'cf-connecting-ip': '203.0.113.9' } }
    : { method: 'POST', headers: { 'content-type': 'application/json', 'cf-connecting-ip': '203.0.113.9' }, body: JSON.stringify(payload) };
  const req = new Request('https://catfishcove.co' + path, init);
  const res = await worker.fetch(req, env, { waitUntil() {} });
  return { status: res.status, body: await res.json() };
}

// Cove club signup -> cove-signup kind.
{
  const calls = mock(() => new Response('{"ok":true,"id":3}', { status: 201 }));
  const r = await submit('/api/subscribe', { name: 'Pat', email: 'pat@example.com', phone: '4055550101', elapsed: 5000 });
  assert.equal(r.status, 200);
  assert.equal(r.body.ok, true);
  assert.equal(calls.length, 1);
  assert.equal(calls[0].url, 'https://portal.example/api/site-submit/v1/cove-signup');
  assert.equal(calls[0].headers.get('authorization'), 'Bearer cove-secret');
  const body = JSON.parse(calls[0].body);
  assert.equal(body.site, 'catfishcove');
  assert.equal(body.data.email, 'pat@example.com');
  assert.equal(body.data.source, 'club-cove');
}

// Application with a PDF resume: attachment route first, then application referencing the key.
{
  const calls = mock((rec) => rec.url.endsWith('/application-attachment')
    ? new Response('{"ok":true,"key":"catfishcove/applications/opaque1"}', { status: 201 })
    : new Response('{"ok":true,"id":77}', { status: 201 }));
  const payload = { name: 'Jordan Lee', phone: '4055551234', email: 'jordan@example.com', position: 'Cook', days: ['Mon'], shifts: ['Lunch'], consent: true, elapsed: 5000 };
  const fd = new FormData();
  fd.append('data', JSON.stringify(payload));
  fd.append('resume', new File([new Uint8Array([0x25, 0x50, 0x44, 0x46, 0x2d, 0x31, 0x2e, 0x34])], 'resume.pdf', { type: 'application/pdf' }));
  const r = await submit('/api/apply', null, envFor(), fd);
  assert.equal(r.status, 200);
  assert.equal(r.body.ok, true);
  assert.equal(calls.length, 2);
  assert.equal(calls[0].url, 'https://portal.example/api/site-submit/v1/application-attachment');
  assert.equal(calls[1].url, 'https://portal.example/api/site-submit/v1/application');
  const body = JSON.parse(calls[1].body);
  assert.equal(body.site, 'catfishcove');
  assert.equal(body.data.resume_key, 'catfishcove/applications/opaque1');
  assert.equal(body.data.resume_name, 'resume.pdf');
  assert.equal(body.data.resume_size, 8);
}

// Exhausted attachment failure never reaches the application route.
{
  const calls = mock(() => new Response('{"ok":false,"error":"temporarily_unavailable"}', { status: 503 }));
  const payload = { name: 'Jordan Lee', phone: '4055551234', email: 'jordan@example.com', position: 'Cook', days: ['Mon'], shifts: ['Lunch'], consent: true, elapsed: 5000 };
  const fd = new FormData();
  fd.append('data', JSON.stringify(payload));
  fd.append('resume', new File([new Uint8Array([0x25, 0x50, 0x44, 0x46, 0x2d, 0x31, 0x2e, 0x34])], 'resume.pdf', { type: 'application/pdf' }));
  const r = await submit('/api/apply', null, envFor(), fd);
  assert.equal(r.status, 503);
  assert.deepEqual(r.body, { ok: false, error: OUTAGE });
  assert.equal(calls.length, 4);
}

// Reservation -> reservation kind, no personal D1.
{
  const calls = mock(() => new Response('{"ok":true,"id":88}', { status: 201 }));
  const env = envFor();
  env.PORTAL = { fetch: async () => new Response('{"error":"not found"}', { status: 404 }) };
  const r = await submit('/api/reserve', { name: 'Pat Doe', phone: '4055550101', email: 'pat@example.com', date: '2026-12-25', time: '18:00', party: '4', notes: 'Window', elapsed: 5000 }, env);
  assert.equal(r.status, 200);
  assert.equal(r.body.ok, true);
  assert.equal(calls.length, 1);
  assert.equal(calls[0].url, 'https://portal.example/api/site-submit/v1/reservation');
  const body = JSON.parse(calls[0].body);
  assert.equal(body.site, 'catfishcove');
  assert.equal(body.data.date, '2026-12-25');
}

console.log('cove submit client: all checks pass');
