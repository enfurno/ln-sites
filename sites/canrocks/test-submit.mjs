// Proves Canrocks job application and reservation writes go over the shared portal API client with
// exact allow-lists, validation and error mapping, never touch personal D1 or the old PORTAL hooks,
// and stay behind the module gate. No resume upload path exists for this site.
import assert from 'node:assert/strict';

globalThis.caches ??= { default: { match: async () => null, put: async () => {} } };
const realSetTimeout = globalThis.setTimeout;
let delays = [];
globalThis.setTimeout = (fn, ms) => {
  // Ignore the module gate's 2.5 s safety timer; only record submit-client retry delays.
  if (typeof ms === 'number' && ms !== 2500) delays.push(ms);
  return realSetTimeout(fn, 0);
};

const OUTAGE = 'We couldn’t send your form right now. Your information has not been submitted. Please try again.';
const ALREADY = 'We already have this submission. Please wait while we process it.';
const CHECK = 'Please check the form and try again.';
const APPLICATION_KEYS = ['availability', 'consent', 'elapsed', 'email', 'experience', 'location', 'name', 'notes', 'phone', 'position', 'start_date', 'website'];
const RESERVATION_KEYS = ['elapsed', 'email', 'location', 'name', 'notes', 'party_size', 'phone', 'res_date', 'res_time', 'website'];
const UUID_V4 = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

async function freshWorker() {
  return (await import(new URL('./worker.js', import.meta.url).href + '?submit=' + Math.random())).default;
}

const PUBLIC_MODULES = 'https://portal.example/api/public/modules/canrocks';
const EVENTS_CATERING = 'https://portal.example/api/site-events/v1/catering';
let portalCalls = [];
let envModules = {};
function envFor({ modules = {}, catering = false } = {}) {
  portalCalls = [];
  envModules = modules;
  const env = {
    SITE_SUBMIT_SECRET: JSON.stringify({ current: 'canrocks-secret', previous: '' }),
    SITE_SUBMIT_URL: 'https://portal.example',
  };
  Object.defineProperty(env, 'DB', { get() { throw new Error('env.DB must not be accessed'); } });
  Object.defineProperty(env, 'RESUMES', { get() { throw new Error('env.RESUMES must not be accessed'); } });
  Object.defineProperty(env, 'PORTAL', { get() { throw new Error('env.PORTAL must not be accessed'); } });
  return { env, portalCalls };
}

function mock(handler) {
  const calls = [];
  globalThis.fetch = async (url, init = {}) => {
    const rec = {
      url: String(url),
      method: init.method,
      headers: new Headers(init.headers || {}),
      body: init.body,
      signal: init.signal,
    };
    if (rec.url === PUBLIC_MODULES) {
      portalCalls.push({ url: rec.url, init: { method: rec.method, body: rec.body } });
      return new Response(JSON.stringify(envModules), { status: 200, headers: { 'content-type': 'application/json' } });
    }
    if (rec.url === EVENTS_CATERING) {
      const body = JSON.parse(rec.body);
      if (body.location !== 'norman') return new Response('{"ok":false,"error":"Pick an open location."}', { status: 400, headers: { 'content-type': 'application/json' } });
      if (body.service !== 'pickup') return new Response('{"ok":false,"error":"Pick pickup or delivery."}', { status: 400, headers: { 'content-type': 'application/json' } });
      portalCalls.push({ url: rec.url, init: { method: rec.method, body: rec.body }, headers: rec.headers, signal: rec.signal });
      return new Response('{"ok":true,"id":5}', { status: 200, headers: { 'content-type': 'application/json' } });
    }
    calls.push(rec);
    return handler(rec, calls.length);
  };
  return calls;
}

async function submit(path, payload, env) {
  const worker = await freshWorker();
  const tasks = [];
  const req = new Request('https://canrocks.loadednacho.com' + path, {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'cf-connecting-ip': '203.0.113.9', 'user-agent': 'test-agent' },
    body: JSON.stringify(payload),
  });
  const res = await worker.fetch(req, env, { waitUntil(p) { tasks.push(Promise.resolve(p).catch(() => {})); } });
  const body = await res.json();
  await Promise.all(tasks);
  return { status: res.status, body };
}

function assertNoOldHooks(portalCalls) {
  assert.ok(portalCalls.some(c => c.url === PUBLIC_MODULES), 'module gate read /api/public/modules/canrocks');
  assert.ok(!portalCalls.some(c => c.url.includes('/internal/') || c.url.includes('/api/modules/')), 'no old hooks or admin modules read');
}

function ok201(rec, kind) {
  assert.equal(rec.url, 'https://portal.example/api/site-submit/v1/' + kind);
  assert.equal(rec.method, 'POST');
  assert.equal(rec.headers.get('authorization'), 'Bearer canrocks-secret');
  assert.equal(rec.headers.get('content-type'), 'application/json');
  assert.match(rec.headers.get('idempotency-key'), UUID_V4, 'idempotency key is a UUID v4');
  const body = JSON.parse(rec.body);
  assert.deepEqual(Object.keys(body).sort(), ['data', 'site', 'submitted_at']);
  assert.equal(body.site, 'canrocks');
  assert.ok(/^\d{4}-\d{2}-\d{2}T/.test(body.submitted_at) && Number.isFinite(Date.parse(body.submitted_at)), 'submitted_at is ISO-8601');
  return body;
}

const apply = {
  name: ' Jordan Lee ',
  phone: '405-555-1234',
  email: 'Jordan@Example.com',
  position: 'Cook',
  start: '2030-03-02',
  days: ['Mon', 'Wed', 'Bogus'],
  shifts: ['Lunch', 'Open (any)', 'Nope'],
  experience: 'E'.repeat(2500),
  notes: 'N'.repeat(1500),
  consent: true,
  location: 'norman',
  website: '',
  elapsed: 1200,
  ip: '198.51.100.7',
  user_agent: 'spoofed',
  source: 'bad',
  job_id: '12',
  job_title: 'Sneaky',
  position_other: 'Sneaky',
  attachment_key: 'catfishcove/applications/evil',
  resume_name: 'evil.pdf',
  resume_type: 'application/pdf',
  resume_size: 123,
};
const reserve = {
  name: ' Sam Rivera ',
  phone: '(405) 555-0101',
  email: 'Sam@Example.com',
  date: '2030-03-02',
  time: '18:00',
  party: '4',
  occasion: 'Birthday',
  notes: 'Window seat',
  location: 'norman',
  website: '',
  elapsed: 1100,
  ip: '198.51.100.7',
  user_agent: 'spoofed',
  source: 'bad',
};

// --- module gate stays in front of both form routes ---
{
  const { env, portalCalls } = envFor({ modules: { applications: false, reservations: false } });
  const calls = mock(() => new Response('{"ok":true}', { status: 201 }));
  for (const [path, payload] of [['/api/apply', apply], ['/api/reserve', reserve]]) {
    const r = await submit(path, payload, env);
    assert.equal(r.status, 403);
    assert.deepEqual(r.body, { ok: false, error: "This isn't available online right now. Please call us." });
  }
  assert.equal(calls.length, 0, 'module-off never calls the portal site-submit API');
  assertNoOldHooks(portalCalls);
}

// --- /api/apply -> application ---
{
  delays = [];
  const { env, portalCalls } = envFor();
  const calls = mock(() => new Response('{"ok":true,"id":77,"duplicate":false}', { status: 201 }));
  const r = await submit('/api/apply', apply, env);
  assert.equal(r.status, 200);
  assert.deepEqual(r.body, { ok: true }, 'worker returns only ok, never the portal id');
  assert.equal(calls.length, 1);
  const body = ok201(calls[0], 'application');
  assert.deepEqual(Object.keys(body.data).sort(), APPLICATION_KEYS, 'application data carries only allow-listed keys');
  assert.equal(body.data.name, 'Jordan Lee');
  assert.equal(body.data.phone, '405-555-1234');
  assert.equal(body.data.email, 'jordan@example.com');
  assert.equal(body.data.position, 'Cook');
  assert.equal(body.data.start_date, '2030-03-02', 'form start maps to start_date');
  assert.equal(body.data.start, undefined, 'no raw start key');
  assert.equal(body.data.availability, 'Mon, Wed | Lunch, Open (any)');
  assert.equal(body.data.experience.length, 2000, 'experience capped at 2000');
  assert.equal(body.data.notes.length, 1000, 'notes capped at 1000');
  assert.equal(body.data.consent, true);
  assert.equal(body.data.location, 'norman');
  assert.equal(body.data.website, '');
  assert.equal(body.data.elapsed, 1200);
  for (const k of ['attachment_key', 'resume_name', 'resume_type', 'resume_size', 'job_id', 'job_title', 'position_other', 'ip', 'user_agent', 'source']) {
    assert.equal(body.data[k], undefined, k + ' is not forwarded');
    assert.equal(k in body.data, false, k + ' key is absent');
  }
  assert.ok(!portalCalls.some(c => c.url.includes('/site-events/v1/jobcheck') || c.url.includes('/internal/jobcheck')), 'no jobcheck route for Canrocks');
  assert.ok(!calls.some(c => c.url.includes('application-attachment')), 'no resume attachment upload exists for Canrocks');
  assertNoOldHooks(portalCalls);
  assert.ok(!JSON.stringify(r.body).includes('77') && !JSON.stringify(r.body).includes('canrocks-secret'));
}

// Apply: missing/blank location defaults to norman; invalid location is rejected locally.
{
  const { env } = envFor();
  const calls = mock(() => new Response('{"ok":true}', { status: 201 }));
  let r = await submit('/api/apply', { ...apply, location: '' }, env);
  assert.equal(r.status, 200);
  assert.equal(JSON.parse(calls[0].body).data.location, 'norman');
  r = await submit('/api/apply', { ...apply, location: undefined }, env);
  assert.equal(r.status, 200);
  assert.equal(JSON.parse(calls[1].body).data.location, 'norman');
  const before = calls.length;
  r = await submit('/api/apply', { ...apply, location: 'yukon' }, env);
  assert.equal(r.status, 400);
  assert.deepEqual(r.body, { ok: false, error: 'Please choose a location.' });
  assert.equal(calls.length, before, 'invalid location never reaches the portal');
}

// Apply: Other position is accepted as-is (no position_other / attachment fields exist for this site).
{
  const { env } = envFor();
  const calls = mock(() => new Response('{"ok":true}', { status: 201 }));
  const r = await submit('/api/apply', { ...apply, position: 'Other' }, env);
  assert.equal(r.status, 200);
  assert.equal(calls.length, 1);
  const data = JSON.parse(calls[0].body).data;
  assert.equal(data.position, 'Other');
  assert.equal(data.job_title, undefined);
  assert.equal(data.attachment_key, undefined);
}

// Apply: optional start blank is allowed; malformed start is rejected locally.
{
  const { env } = envFor();
  const calls = mock(() => new Response('{"ok":true}', { status: 201 }));
  let r = await submit('/api/apply', { ...apply, start: '' }, env);
  assert.equal(r.status, 200);
  assert.equal(JSON.parse(calls[0].body).data.start_date, '');
  r = await submit('/api/apply', { ...apply, start: undefined }, env);
  assert.equal(r.status, 200);
  assert.equal(JSON.parse(calls[1].body).data.start_date, '');
  for (const bad of ['2030-02-30', '2030-03-02x', '03/02/2030']) {
    r = await submit('/api/apply', { ...apply, start: bad }, env);
    assert.equal(r.status, 400, bad);
    assert.deepEqual(r.body, { ok: false, error: 'Please pick a valid start date.' }, bad);
  }
  assert.equal(calls.length, 2, 'malformed start dates never reach the portal');
}

// Apply: local validation copy and zero portal calls.
{
  const { env } = envFor();
  const calls = mock(() => new Response('{"ok":true}', { status: 201 }));
  const cases = [
    [{ name: '' }, 'Name and phone are required.'],
    [{ phone: '' }, 'Name and phone are required.'],
    [{ phone: '123' }, 'Please enter a valid phone number.'],
    [{ phone: '405-555-0101-ext' }, 'Please enter a valid phone number.'],
    [{ phone: 'abcdefghij' }, 'Please enter a valid phone number.'],
    [{ email: 'not-an-email' }, 'Please enter a valid email.'],
    [{ position: 'Chef' }, 'Pick a position and check the box.'],
    [{ position: '' }, 'Pick a position and check the box.'],
    [{ consent: false }, 'Pick a position and check the box.'],
    [{ consent: undefined }, 'Pick a position and check the box.'],
  ];
  for (const [patch, error] of cases) {
    const r = await submit('/api/apply', { ...apply, ...patch }, env);
    assert.equal(r.status, 400, JSON.stringify(patch));
    assert.deepEqual(r.body, { ok: false, error }, JSON.stringify(patch));
  }
  assert.equal(calls.length, 0, 'local validation errors never reach the portal');
}

// Apply: honeypot returns ok with no portal call.
{
  const { env } = envFor();
  const calls = mock(() => new Response('{"ok":true}', { status: 201 }));
  const r = await submit('/api/apply', { ...apply, website: 'http://spam.example' }, env);
  assert.equal(r.status, 200);
  assert.deepEqual(r.body, { ok: true });
  assert.equal(calls.length, 0);
}

// --- /api/reserve -> reservation ---
{
  delays = [];
  const { env, portalCalls } = envFor();
  const calls = mock(() => new Response('{"ok":true,"id":88,"duplicate":false}', { status: 201 }));
  const r = await submit('/api/reserve', reserve, env);
  assert.equal(r.status, 200);
  assert.deepEqual(r.body, { ok: true });
  assert.equal(calls.length, 1);
  const body = ok201(calls[0], 'reservation');
  assert.deepEqual(Object.keys(body.data).sort(), RESERVATION_KEYS, 'reservation data carries only allow-listed keys');
  assert.equal(body.data.name, 'Sam Rivera');
  assert.equal(body.data.phone, '(405) 555-0101');
  assert.equal(body.data.email, 'sam@example.com');
  assert.equal(body.data.res_date, '2030-03-02', 'form date maps to res_date');
  assert.equal(body.data.res_time, '18:00', 'form time maps to res_time');
  assert.equal(body.data.party_size, '4', 'form party maps to party_size string');
  assert.equal(body.data.notes, 'Birthday | Window seat', 'occasion + notes map to notes');
  assert.equal(body.data.location, 'norman');
  assert.equal(body.data.website, '');
  assert.equal(body.data.elapsed, 1100);
  for (const k of ['date', 'time', 'party', 'occasion', 'ip', 'user_agent', 'source']) {
    assert.equal(body.data[k], undefined, k + ' is not forwarded');
    assert.equal(k in body.data, false, k + ' key is absent');
  }
  assertNoOldHooks(portalCalls);
}

// Reserve: location defaults to norman, invalid is rejected; notes combine and cap at 1000.
{
  const { env } = envFor();
  const calls = mock(() => new Response('{"ok":true}', { status: 201 }));
  let r = await submit('/api/reserve', { ...reserve, location: '' }, env);
  assert.equal(r.status, 200);
  assert.equal(JSON.parse(calls[0].body).data.location, 'norman');
  r = await submit('/api/reserve', { ...reserve, location: undefined, notes: 'N'.repeat(1200) }, env);
  assert.equal(r.status, 200);
  const data = JSON.parse(calls[1].body).data;
  assert.equal(data.location, 'norman');
  assert.equal(data.notes.length, 1000);
  const before = calls.length;
  r = await submit('/api/reserve', { ...reserve, location: 'midwest-city' }, env);
  assert.equal(r.status, 400);
  assert.deepEqual(r.body, { ok: false, error: 'Please choose a location.' });
  assert.equal(calls.length, before);
}

// Reserve: party 1..50 and 21+ accepted as strings; form value 13+ gets the explicit call-us copy.
{
  const { env } = envFor();
  const calls = mock(() => new Response('{"ok":true}', { status: 201 }));
  for (const party of ['1', '12', '50', '21+', 4]) {
    const r = await submit('/api/reserve', { ...reserve, party }, env);
    assert.equal(r.status, 200, String(party));
    assert.equal(JSON.parse(calls[calls.length - 1].body).data.party_size, String(party));
  }
  let r = await submit('/api/reserve', { ...reserve, party: '13+' }, env);
  assert.equal(r.status, 400);
  assert.deepEqual(r.body, { ok: false, error: 'For parties of 13 or more, please call us.' });
  const before = calls.length;
  for (const party of ['0', '51', '4x', '', undefined]) {
    r = await submit('/api/reserve', { ...reserve, party }, env);
    assert.equal(r.status, 400, String(party));
    assert.deepEqual(r.body, { ok: false, error: 'Please choose a valid party size.' }, String(party));
  }
  assert.equal(calls.length, before, 'invalid party sizes never reach the portal');
}

// Reserve: local validation copy and zero portal calls.
{
  const { env } = envFor();
  const calls = mock(() => new Response('{"ok":true}', { status: 201 }));
  const cases = [
    [{ name: '' }, 'Name and phone are required.'],
    [{ phone: '' }, 'Name and phone are required.'],
    [{ phone: '123' }, 'Please enter a valid phone number.'],
    [{ email: 'bad' }, 'Please enter a valid email.'],
    [{ date: '2030-02-30' }, 'Pick a date and time.'],
    [{ date: '2030-03-02x' }, 'Pick a date and time.'],
    [{ date: '' }, 'Pick a date and time.'],
    [{ time: '18:00x' }, 'Pick a date and time.'],
    [{ time: '24:00' }, 'Pick a date and time.'],
    [{ time: '9:00' }, 'Pick a date and time.'],
  ];
  for (const [patch, error] of cases) {
    const r = await submit('/api/reserve', { ...reserve, ...patch }, env);
    assert.equal(r.status, 400, JSON.stringify(patch));
    assert.deepEqual(r.body, { ok: false, error }, JSON.stringify(patch));
  }
  assert.equal(calls.length, 0, 'local validation errors never reach the portal');
}

// Reserve: honeypot returns ok with no portal call.
{
  const { env } = envFor();
  const calls = mock(() => new Response('{"ok":true}', { status: 201 }));
  const r = await submit('/api/reserve', { ...reserve, website: 'spam' }, env);
  assert.equal(r.status, 200);
  assert.deepEqual(r.body, { ok: true });
  assert.equal(calls.length, 0);
}

// --- shared client responses and retries ---
{
  delays = [];
  const { env } = envFor();
  const calls = mock((rec, n) => n === 1
    ? new Response('{"ok":false,"error":"temporarily_unavailable"}', { status: 503 })
    : new Response('{"ok":true,"id":88,"duplicate":false}', { status: 201 }));
  const r = await submit('/api/reserve', reserve, env);
  assert.equal(r.status, 200);
  assert.deepEqual(r.body, { ok: true });
  assert.equal(calls.length, 2);
  assert.equal(calls[0].headers.get('idempotency-key'), calls[1].headers.get('idempotency-key'), 'retry reuses one idempotency key');
  assert.equal(calls[0].body, calls[1].body, 'retry reuses the same body');
  assert.equal(delays.length, 1);
  assert.ok(delays[0] >= 250 && delays[0] < 350, 'first retry delay near 250 ms, got ' + delays[0]);
}

// 503 exhausted: 4 calls, same key, 250/750/1500 ms backoff, outage copy after retries.
{
  delays = [];
  const { env } = envFor();
  const calls = mock(() => new Response('{"ok":false,"error":"temporarily_unavailable"}', { status: 503 }));
  const r = await submit('/api/apply', apply, env);
  assert.equal(r.status, 503);
  assert.deepEqual(r.body, { ok: false, error: OUTAGE });
  assert.equal(calls.length, 4);
  assert.equal(new Set(calls.map(c => c.headers.get('idempotency-key'))).size, 1, 'all attempts reuse one idempotency key');
  assert.equal(delays.length, 3);
  [250, 750, 1500].forEach((base, i) => assert.ok(delays[i] >= base && delays[i] < base + 100, 'retry ' + (i + 1) + ' delay near ' + base + ' ms, got ' + delays[i]));
}

// 409 duplicate keeps its own copy; 400 validation maps to the check copy; 401/403 mask as outage; none retried.
{
  const { env } = envFor();
  const checks = [
    [409, '{"ok":false,"error":"already_received"}', 409, ALREADY],
    [400, '{"ok":false,"error":"invalid_submission"}', 400, CHECK],
    [401, '{"ok":false,"error":"unauthorized"}', 503, OUTAGE],
    [403, '{"ok":false,"error":"forbidden"}', 503, OUTAGE],
  ];
  for (const [status, body, wantStatus, wantError] of checks) {
    const calls = mock(() => new Response(body, { status }));
    const r = await submit('/api/reserve', reserve, env);
    assert.equal(r.status, wantStatus, 'portal ' + status);
    assert.deepEqual(r.body, { ok: false, error: wantError }, 'portal ' + status);
    assert.equal(calls.length, 1, 'portal ' + status + ' is never retried');
  }
}

// --- catering goes to the site-events API with the open location slug, never the form submit API ---
{
  const { env, portalCalls } = envFor({ catering: true });
  const calls = mock(() => new Response('{"ok":true}', { status: 201 }));
  const r = await submit('/api/catering', { name: 'Pat', phone: '4055550101', email: 'pat@example.com', event_date: '2030-03-02', event_time: '12:00', guests: '30', service: 'pickup', notes: '', location: 'norman', elapsed: 900 }, env);
  assert.equal(r.status, 200);
  assert.equal(calls.length, 0, 'catering does not call /api/site-submit/v1');
  const cat = portalCalls.find(c => c.url === EVENTS_CATERING);
  assert.ok(cat, 'catering posts to the site-events API');
  assert.equal(cat.headers.get('authorization'), 'Bearer canrocks-secret');
  assert.equal(cat.signal, undefined, 'catering has no short client deadline');
  const body = JSON.parse(cat.init.body);
  assert.equal(body.client, 'canrocks');
  assert.equal(body.name, 'Pat');
  assert.equal(body.location, 'norman');
  assert.equal(body.service, 'pickup', 'service reaches the portal unchanged');
  // A missing location defaults to the open Norman slug.
  const r2 = await submit('/api/catering', { name: 'Sam', phone: '4055550102', email: 'sam@example.com', event_date: '2030-03-03', event_time: '12:00', guests: '30', service: 'pickup', notes: '', elapsed: 900 }, env);
  assert.equal(r2.status, 200);
  assert.equal(JSON.parse(portalCalls.filter(c => c.url === EVENTS_CATERING)[1].init.body).location, 'norman');
}
// Visit beacon goes to the site-events API with the site secret and never env.PORTAL.
{
  const { env } = envFor();
  const calls = mock(() => new Response(null, { status: 204 }));
  const tasks = [];
  const w = await freshWorker();
  const res = await w.fetch(new Request('https://canrocks.loadednacho.com/api/hit', {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'user-agent': 'ua-test' },
    body: JSON.stringify({ p: '/menu?x', r: 'https://x.test/', q: '?utm_source=a', t: 0 }),
  }), env, { waitUntil(p) { tasks.push(Promise.resolve(p)); } });
  assert.equal(res.status, 204);
  await Promise.all(tasks);
  const hit = calls.find(c => c.url === 'https://portal.example/api/site-events/v1/hit');
  assert.ok(hit, 'visit beacon posts to the site-events API');
  assert.equal(hit.headers.get('authorization'), 'Bearer canrocks-secret');
  assert.equal(JSON.parse(hit.body).host, 'canrocks.loadednacho.com');
  assert.equal(calls.length, 1);
  const nul = await w.fetch(new Request('https://canrocks.loadednacho.com/api/hit', { method: 'POST', headers: { 'content-type': 'application/json' }, body: 'null' }), env, { waitUntil() {} });
  assert.equal(nul.status, 204);
}

console.log('canrocks form submit: all checks pass');
