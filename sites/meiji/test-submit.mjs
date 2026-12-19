// Proves Meiji club, application and reservation form writes go over the shared portal
// API client with the exact allow-lists, validation and error mapping, and never touch
// personal D1 or the old PORTAL hooks/rules on POST.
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
const LOYALTY_KEYS = ['birthday', 'consent', 'elapsed', 'email', 'location', 'name', 'phone', 'website'];
const APPLICATION_KEYS = ['availability', 'consent', 'elapsed', 'email', 'experience', 'location', 'name', 'notes', 'phone', 'position', 'start_date', 'website'];
const RESERVATION_KEYS = ['elapsed', 'email', 'location', 'name', 'notes', 'party_size', 'phone', 'res_date', 'res_time', 'website'];
const UUID_V4 = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const PUBLIC_MODULES = 'https://portal.example/api/public/modules/meiji';

async function freshWorker() {
  return (await import(new URL('./worker.js', import.meta.url).href + '?submit=' + Math.random())).default;
}

let gateCalls = [];
function envFor() {
  gateCalls = [];
  const env = {
    SITE_SUBMIT_SECRET: JSON.stringify({ current: 'meiji-secret', previous: '' }),
    SITE_SUBMIT_URL: 'https://portal.example',
  };
  Object.defineProperty(env, 'DB', { get() { throw new Error('env.DB must not be accessed'); } });
  Object.defineProperty(env, 'PORTAL', { get() { throw new Error('env.PORTAL must not be accessed'); } });
  return { env, portalCalls: gateCalls };
}

function assertPortalClean(portalCalls) {
  assert.ok(portalCalls.length >= 1, 'module gate read /api/public/modules/meiji');
  assert.ok(portalCalls.every(u => u === PUBLIC_MODULES), 'only the public modules read is allowed, saw: ' + portalCalls.join(', '));
  assert.ok(!portalCalls.some(u => u.includes('/internal/') || u.includes('/api/forms/')), 'no old hooks or form rules on POST');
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
      gateCalls.push(rec.url);
      return new Response('{}', { status: 200, headers: { 'content-type': 'application/json' } });
    }
    calls.push(rec);
    return handler(rec, calls.length);
  };
  return calls;
}

async function submit(path, payload, env) {
  const worker = await freshWorker();
  const tasks = [];
  const req = new Request('https://meijiok.com' + path, {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'cf-connecting-ip': '203.0.113.9', 'user-agent': 'test-agent' },
    body: JSON.stringify(payload),
  });
  const res = await worker.fetch(req, env, { waitUntil(p) { tasks.push(Promise.resolve(p).catch(() => {})); } });
  const body = await res.json();
  await Promise.all(tasks);
  return { status: res.status, body };
}

function ok201(rec) {
  assert.equal(rec.url, 'https://portal.example/api/site-submit/v1/' + rec.kind);
  assert.equal(rec.method, 'POST');
  assert.equal(rec.headers.get('authorization'), 'Bearer meiji-secret');
  assert.equal(rec.headers.get('content-type'), 'application/json');
  assert.match(rec.headers.get('idempotency-key'), UUID_V4, 'idempotency key is a UUID v4');
  const body = JSON.parse(rec.body);
  assert.deepEqual(Object.keys(body).sort(), ['data', 'site', 'submitted_at']);
  assert.equal(body.site, 'meiji');
  assert.ok(/^\d{4}-\d{2}-\d{2}T/.test(body.submitted_at) && Number.isFinite(Date.parse(body.submitted_at)), 'submitted_at is ISO-8601');
  return body;
}

const club = {
  name: ' Aiko Tanaka ',
  email: 'Aiko@Example.com',
  phone: '405-555-0101',
  birthday: '1990-07-14',
  location: 'okc-memorial',
  consent: 'yes',
  website: '',
  elapsed: 900,
  ip: '198.51.100.7',
  user_agent: 'spoofed',
  source: 'bad',
};
const apply = {
  name: 'Jordan Lee',
  phone: '4055551234',
  email: 'Jordan@Example.com',
  position: 'Cook',
  location: 'okc-memorial',
  start: '2027-01-05',
  days: ['Mon', 'Wed', 'Bogus'],
  shifts: ['Lunch', 'Open (any)', 'Nope'],
  experience: 'E'.repeat(2500),
  notes: 'N'.repeat(1500),
  consent: true,
  website: '',
  elapsed: 1200,
  ip: '198.51.100.7',
  user_agent: 'spoofed',
  source: 'bad',
  job_id: '9',
  resume: 'z',
};
const reserve = {
  name: 'Sam Rivera',
  phone: '(405) 555-0101',
  email: 'Sam@Example.com',
  date: '2027-03-02',
  time: '18:15',
  party: '4',
  location: 'midwest-city',
  occasion: 'Birthday',
  notes: 'Window seat',
  website: '',
  elapsed: 1100,
  ip: '198.51.100.7',
  user_agent: 'spoofed',
  source: 'bad',
};

// --- /api/club -> loyalty-member ---
{
  delays = [];
  const { env, portalCalls } = envFor();
  const calls = mock(() => new Response('{"ok":true,"id":42,"duplicate":false}', { status: 201 }));
  const r = await submit('/api/club', club, env);
  assert.equal(r.status, 200);
  assert.deepEqual(r.body, { ok: true }, 'worker returns only ok, never the portal id');
  assert.equal(calls.length, 1);
  const rec = { ...calls[0], kind: 'loyalty-member' };
  const body = ok201(rec);
  assert.deepEqual(Object.keys(body.data).sort(), LOYALTY_KEYS, 'loyalty data carries only allow-listed keys');
  assert.equal(body.data.name, 'Aiko Tanaka');
  assert.equal(body.data.email, 'aiko@example.com');
  assert.equal(body.data.phone, '405-555-0101');
  assert.equal(body.data.birthday, '1990-07-14');
  assert.equal(body.data.location, 'okc-memorial');
  assert.equal(body.data.consent, true);
  assert.equal(body.data.website, '');
  assert.equal(body.data.elapsed, 900, 'fast elapsed is forwarded, not rejected');
  assert.equal(body.data.ip, undefined, 'ip is dropped');
  assert.equal(body.data.user_agent, undefined, 'user_agent is dropped');
  assert.equal(body.data.source, undefined, 'source is not sent');
  assertPortalClean(portalCalls);
  assert.ok(!JSON.stringify(r.body).includes('42') && !JSON.stringify(r.body).includes('meiji-secret'));
}

// Club: invalid or missing location is rejected with 400 and no portal call (never defaulted).
{
  const { env, portalCalls } = envFor();
  const calls = mock(() => new Response('{"ok":true}', { status: 201 }));
  let r = await submit('/api/club', { ...club, location: 'tulsa' }, env);
  assert.equal(r.status, 400);
  assert.deepEqual(r.body, { ok: false, error: 'Please choose a location.' });
  r = await submit('/api/club', { ...club, location: undefined }, env);
  assert.equal(r.status, 400);
  assert.deepEqual(r.body, { ok: false, error: 'Please choose a location.' });
  assert.equal(calls.length, 0, 'invalid location never reaches the portal');
  assertPortalClean(portalCalls);
}

// Club: consent must be checked; missing/false is rejected with 0 calls. Boolean true also works.
{
  const { env } = envFor();
  const calls = mock(() => new Response('{"ok":true}', { status: 201 }));
  for (const consent of [undefined, false, 'no']) {
    const r = await submit('/api/club', { ...club, consent }, env);
    assert.equal(r.status, 400);
    assert.deepEqual(r.body, { ok: false, error: 'Please check the consent box.' });
  }
  assert.equal(calls.length, 0, 'missing consent never reaches the portal');
  const ok = await submit('/api/club', { ...club, consent: true }, env);
  assert.equal(ok.status, 200);
  assert.equal(calls.length, 1);
  assert.equal(JSON.parse(calls[0].body).data.consent, true);
}

// Club: existing validation copy for name, email, phone; invalid birthday is emptied; elapsed capped.
{
  const { env } = envFor();
  const calls = mock(() => new Response('{"ok":true}', { status: 201 }));
  let r = await submit('/api/club', { ...club, name: '  ' }, env);
  assert.equal(r.status, 400);
  assert.deepEqual(r.body, { ok: false, error: 'Please enter your name.' });
  r = await submit('/api/club', { ...club, email: 'not-an-email' }, env);
  assert.equal(r.status, 400);
  assert.deepEqual(r.body, { ok: false, error: 'Please enter a valid email.' });
  r = await submit('/api/club', { ...club, phone: '123' }, env);
  assert.equal(r.status, 400);
  assert.equal(r.body.ok, false);
  assert.match(r.body.error, /phone number/i);
  assert.equal(calls.length, 0, 'local validation errors never reach the portal');
  r = await submit('/api/club', { ...club, birthday: '1990-07-14junk' }, env);
  assert.equal(r.status, 200);
  assert.equal(calls.length, 1);
  assert.equal(JSON.parse(calls[0].body).data.birthday, '', 'trailing characters in birthday are not truncated into a valid date');
  r = await submit('/api/club', { ...club, birthday: 'not-a-date', phone: '', elapsed: 3600001 }, env);
  assert.equal(r.status, 200);
  assert.equal(calls.length, 2);
  const data = JSON.parse(calls[1].body).data;
  assert.equal(data.birthday, '', 'invalid birthday is emptied');
  assert.equal(data.phone, '', 'phone is optional');
  assert.equal(data.elapsed, 3600000, 'elapsed capped at 3,600,000');
}

// Club: honeypot returns ok with no portal call.
{
  const { env } = envFor();
  const calls = mock(() => new Response('{"ok":true}', { status: 201 }));
  const r = await submit('/api/club', { ...club, website: 'http://spam.example' }, env);
  assert.equal(r.status, 200);
  assert.deepEqual(r.body, { ok: true });
  assert.equal(calls.length, 0);
}

// --- /api/apply -> application ---
{
  delays = [];
  const { env, portalCalls } = envFor();
  const calls = mock(() => new Response('{"ok":true,"id":77,"duplicate":false}', { status: 201 }));
  const r = await submit('/api/apply', apply, env);
  assert.equal(r.status, 200);
  assert.deepEqual(r.body, { ok: true });
  assert.equal(calls.length, 1);
  const body = ok201({ ...calls[0], kind: 'application' });
  assert.deepEqual(Object.keys(body.data).sort(), APPLICATION_KEYS, 'application data carries only allow-listed keys');
  assert.equal(body.data.name, 'Jordan Lee');
  assert.equal(body.data.phone, '4055551234');
  assert.equal(body.data.email, 'jordan@example.com');
  assert.equal(body.data.position, 'Cook');
  assert.equal(body.data.location, 'okc-memorial');
  assert.equal(body.data.start_date, '2027-01-05', 'form start maps to start_date');
  assert.equal(body.data.start, undefined, 'no raw start key');
  assert.equal(body.data.availability, 'Mon, Wed | Lunch, Open (any)');
  assert.equal(body.data.experience.length, 2000, 'experience capped at 2000');
  assert.equal(body.data.notes.length, 1000, 'notes capped at 1000');
  assert.equal(body.data.consent, true);
  assert.equal(body.data.website, '');
  assert.equal(body.data.elapsed, 1200);
  assert.equal(body.data.ip, undefined, 'ip is dropped');
  assert.equal(body.data.user_agent, undefined, 'user_agent is dropped');
  assert.equal(body.data.source, undefined, 'source is not sent');
  assert.equal(body.data.job_id, undefined, 'job_id is not sent');
  assert.equal(body.data.resume, undefined, 'resume is not sent');
  assertPortalClean(portalCalls);
}

// Apply: missing location defaults to midwest-city; invalid start date and empty email are accepted.
{
  const { env } = envFor();
  const calls = mock(() => new Response('{"ok":true}', { status: 201 }));
  const { location, start, email, ...rest } = apply;
  const r = await submit('/api/apply', { ...rest, start: '2027-02-30', email: '' }, env);
  assert.equal(r.status, 200);
  assert.equal(calls.length, 1);
  const data = JSON.parse(calls[0].body).data;
  assert.equal(data.location, 'midwest-city', 'missing location defaults to midwest-city');
  assert.equal(data.start_date, '', 'invalid start date is omitted');
  assert.equal(data.email, '');
}

// Apply: invalid position, invalid location, missing consent, invalid phone/email rejected with 0 calls.
{
  const { env } = envFor();
  const calls = mock(() => new Response('{"ok":true}', { status: 201 }));
  let r = await submit('/api/apply', { ...apply, position: 'Chef' }, env);
  assert.equal(r.status, 400);
  assert.deepEqual(r.body, { ok: false, error: 'Pick a position and check the box.' });
  r = await submit('/api/apply', { ...apply, position: '' }, env);
  assert.equal(r.status, 400);
  assert.deepEqual(r.body, { ok: false, error: 'Pick a position and check the box.' });
  r = await submit('/api/apply', { ...apply, consent: false }, env);
  assert.equal(r.status, 400);
  assert.deepEqual(r.body, { ok: false, error: 'Pick a position and check the box.' });
  r = await submit('/api/apply', { ...apply, location: 'tulsa' }, env);
  assert.equal(r.status, 400);
  assert.deepEqual(r.body, { ok: false, error: 'Please choose a location.' });
  r = await submit('/api/apply', { ...apply, phone: 'abc' }, env);
  assert.equal(r.status, 400);
  assert.match(r.body.error, /phone number/i);
  r = await submit('/api/apply', { ...apply, email: 'nope' }, env);
  assert.equal(r.status, 400);
  assert.deepEqual(r.body, { ok: false, error: 'Please enter a valid email.' });
  assert.equal(calls.length, 0, 'local validation errors never reach the portal');
}

// Apply: honeypot returns ok with no portal call.
{
  const { env } = envFor();
  const calls = mock(() => new Response('{"ok":true}', { status: 201 }));
  const r = await submit('/api/apply', { ...apply, website: 'spam' }, env);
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
  const body = ok201({ ...calls[0], kind: 'reservation' });
  assert.deepEqual(Object.keys(body.data).sort(), RESERVATION_KEYS, 'reservation data carries only allow-listed keys');
  assert.equal(body.data.name, 'Sam Rivera');
  assert.equal(body.data.phone, '(405) 555-0101');
  assert.equal(body.data.email, 'sam@example.com');
  assert.equal(body.data.res_date, '2027-03-02', 'form date maps to res_date');
  assert.equal(body.data.res_time, '18:15', 'form time maps to res_time');
  assert.equal(body.data.party_size, '4', 'form party maps to party_size string');
  assert.equal(body.data.notes, 'Birthday | Window seat', 'occasion and notes are combined');
  assert.equal(body.data.location, 'midwest-city');
  assert.equal(body.data.website, '');
  assert.equal(body.data.elapsed, 1100);
  assert.equal(body.data.date, undefined, 'no raw date key');
  assert.equal(body.data.time, undefined, 'no raw time key');
  assert.equal(body.data.party, undefined, 'no raw party key');
  assert.equal(body.data.occasion, undefined, 'occasion folded into notes');
  assert.equal(body.data.ip, undefined, 'ip is dropped');
  assert.equal(body.data.user_agent, undefined, 'user_agent is dropped');
  assert.equal(body.data.source, undefined, 'source is not sent');
  assertPortalClean(portalCalls);
}

// Reserve: missing location defaults to midwest-city; empty email/notes are accepted.
{
  const { env } = envFor();
  const calls = mock(() => new Response('{"ok":true}', { status: 201 }));
  const { location, email, occasion, notes, ...rest } = reserve;
  const r = await submit('/api/reserve', rest, env);
  assert.equal(r.status, 200);
  assert.equal(calls.length, 1);
  const data = JSON.parse(calls[0].body).data;
  assert.equal(data.location, 'midwest-city', 'missing location defaults to midwest-city');
  assert.equal(data.email, '');
  assert.equal(data.notes, '');
}

// Reserve: party 13+ is rejected locally with the call copy and no portal call.
{
  const { env } = envFor();
  const calls = mock(() => new Response('{"ok":true}', { status: 201 }));
  const r = await submit('/api/reserve', { ...reserve, party: '13+' }, env);
  assert.equal(r.status, 400);
  assert.deepEqual(r.body, { ok: false, error: 'For parties of 13 or more, please call (405) 931-3668.' });
  assert.equal(calls.length, 0, '13+ never reaches the portal');
}

// Reserve: invalid date, time, party, location, phone, email rejected with 0 calls.
{
  const { env } = envFor();
  const calls = mock(() => new Response('{"ok":true}', { status: 201 }));
  for (const [field, value] of [['date', '2027-02-30'], ['date', 'soon'], ['date', '2027-03-02x'], ['time', '25:00'], ['time', '9:00'], ['time', '19:300'], ['time', '19:30x']]) {
    const r = await submit('/api/reserve', { ...reserve, [field]: value }, env);
    assert.equal(r.status, 400, field + '=' + value);
    assert.deepEqual(r.body, { ok: false, error: 'Pick a date and time.' });
  }
  for (const party of ['0', '51', 'abc', '']) {
    const r = await submit('/api/reserve', { ...reserve, party }, env);
    assert.equal(r.status, 400, 'party=' + party);
    assert.equal(r.body.ok, false);
  }
  let r = await submit('/api/reserve', { ...reserve, location: 'tulsa' }, env);
  assert.equal(r.status, 400);
  assert.deepEqual(r.body, { ok: false, error: 'Please choose a location.' });
  r = await submit('/api/reserve', { ...reserve, phone: '123' }, env);
  assert.equal(r.status, 400);
  assert.match(r.body.error, /phone number/i);
  r = await submit('/api/reserve', { ...reserve, email: 'bad' }, env);
  assert.equal(r.status, 400);
  assert.deepEqual(r.body, { ok: false, error: 'Please enter a valid email.' });
  assert.equal(calls.length, 0, 'local validation errors never reach the portal');
}

// Reserve: honeypot returns ok with no portal call.
{
  const { env } = envFor();
  const calls = mock(() => new Response('{"ok":true}', { status: 201 }));
  const r = await submit('/api/reserve', { ...reserve, website: 'x' }, env);
  assert.equal(r.status, 200);
  assert.deepEqual(r.body, { ok: true });
  assert.equal(calls.length, 0);
}

// --- shared client responses and retries ---

// 503 then 201: one retry with the same key and body; success.
{
  delays = [];
  const { env } = envFor();
  const calls = mock((rec, n) => n === 1
    ? new Response('{"ok":false,"error":"temporarily_unavailable"}', { status: 503 })
    : new Response('{"ok":true,"id":1,"duplicate":false}', { status: 201 }));
  const r = await submit('/api/club', club, env);
  assert.equal(r.status, 200);
  assert.deepEqual(r.body, { ok: true });
  assert.equal(calls.length, 2);
  assert.equal(new Set(calls.map(c => c.headers.get('idempotency-key'))).size, 1, 'retry reuses the idempotency key');
  assert.equal(new Set(calls.map(c => c.body)).size, 1, 'retry reuses the envelope and data');
  assert.equal(delays.length, 1);
  assert.ok(delays[0] >= 250 && delays[0] < 350, 'first retry delay near 250 ms, got ' + delays[0]);
}

// Apply 503 then 201: same retry behaviour through the module-gated route.
{
  delays = [];
  const { env } = envFor();
  const calls = mock((rec, n) => n === 1
    ? new Response('{"ok":false,"error":"temporarily_unavailable"}', { status: 503 })
    : new Response('{"ok":true,"id":2,"duplicate":false}', { status: 201 }));
  const r = await submit('/api/apply', apply, env);
  assert.equal(r.status, 200);
  assert.equal(calls.length, 2);
  assert.equal(new Set(calls.map(c => c.headers.get('idempotency-key'))).size, 1);
}

// Broken 201 stream then 200 replay: retried with the same key and succeeds.
{
  delays = [];
  const { env } = envFor();
  const calls = mock((rec, n) => n === 1
    ? new Response(new ReadableStream({ start(c) { c.error(new Error('body stream broke')); } }), { status: 201 })
    : new Response('{"ok":true,"id":5,"duplicate":true}', { status: 200 }));
  const r = await submit('/api/reserve', reserve, env);
  assert.equal(r.status, 200);
  assert.deepEqual(r.body, { ok: true });
  assert.equal(calls.length, 2, 'broken 201 stream retried');
  assert.equal(new Set(calls.map(c => c.headers.get('idempotency-key'))).size, 1, 'replay reuses the key');
}

// 503 exhausted: 4 calls, same key, 250/750/1500 ms backoff, outage copy after retries.
{
  delays = [];
  const { env } = envFor();
  const calls = mock(() => new Response('{"ok":false,"error":"temporarily_unavailable"}', { status: 503 }));
  const r = await submit('/api/club', club, env);
  assert.equal(r.status, 503);
  assert.deepEqual(r.body, { ok: false, error: OUTAGE });
  assert.equal(calls.length, 4);
  assert.equal(new Set(calls.map(c => c.headers.get('idempotency-key'))).size, 1, 'one idempotency key reused across retries');
  assert.equal(new Set(calls.map(c => c.body)).size, 1);
  assert.equal(delays.length, 3);
  [250, 750, 1500].forEach((base, i) => {
    assert.ok(delays[i] >= base && delays[i] < base + 100, 'retry ' + (i + 1) + ' delay near ' + base + ' ms, got ' + delays[i]);
  });
}

// 401 bad secret: no retry, terminal outage copy, no secret or server error leaked.
{
  delays = [];
  const { env } = envFor();
  const calls = mock(() => new Response('{"ok":false,"error":"unauthorized"}', { status: 401 }));
  const r = await submit('/api/apply', apply, env);
  assert.equal(r.status, 503);
  assert.deepEqual(r.body, { ok: false, error: OUTAGE });
  assert.equal(calls.length, 1, '401 is terminal');
  const text = JSON.stringify(r.body);
  assert.ok(!text.includes('meiji-secret'));
  assert.ok(!text.includes('unauthorized'));
}

// 403 forbidden: no retry, terminal outage copy.
{
  delays = [];
  const { env } = envFor();
  const calls = mock(() => new Response('{"ok":false,"error":"forbidden"}', { status: 403 }));
  const r = await submit('/api/reserve', reserve, env);
  assert.equal(r.status, 503);
  assert.deepEqual(r.body, { ok: false, error: OUTAGE });
  assert.equal(calls.length, 1, '403 is terminal');
}

// 409 duplicate: no retry, exact duplicate copy with 409.
{
  delays = [];
  const { env } = envFor();
  const calls = mock(() => new Response('{"ok":false,"error":"already_received"}', { status: 409 }));
  const r = await submit('/api/club', club, env);
  assert.equal(r.status, 409);
  assert.deepEqual(r.body, { ok: false, error: ALREADY });
  assert.equal(calls.length, 1, '409 is terminal');
}

// 400 validation failure: no retry, check copy, raw server error not exposed.
{
  delays = [];
  const { env } = envFor();
  const calls = mock(() => new Response('{"ok":false,"error":"invalid_submission"}', { status: 400 }));
  const r = await submit('/api/apply', apply, env);
  assert.equal(r.status, 400);
  assert.deepEqual(r.body, { ok: false, error: CHECK });
  assert.equal(calls.length, 1, '400 is terminal');
  assert.ok(!JSON.stringify(r.body).includes('invalid_submission'));
}

// Malformed JSON on a 201 is terminal, not a transport retry.
{
  delays = [];
  const { env } = envFor();
  const calls = mock(() => new Response('not json', { status: 201 }));
  const r = await submit('/api/reserve', reserve, env);
  assert.equal(r.status, 503);
  assert.deepEqual(r.body, { ok: false, error: OUTAGE });
  assert.equal(calls.length, 1, 'malformed JSON is terminal');
}

// --- site-events API: visit beacon, catering and reservation capacity over HTTPS with the site secret ---
{
  const { env } = envFor();
  const calls = mock(() => new Response(null, { status: 204 }));
  const tasks = [];
  const w = await freshWorker();
  const res = await w.fetch(new Request('https://meijiok.com/api/hit', {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'user-agent': 'ua-test' },
    body: JSON.stringify({ p: '/menu?x', r: 'https://x.test/', q: '?utm_source=a', t: 1 }),
  }), env, { waitUntil(p) { tasks.push(Promise.resolve(p)); } });
  assert.equal(res.status, 204);
  await Promise.all(tasks);
  const hit = calls.find(c => c.url === 'https://portal.example/api/site-events/v1/hit');
  assert.ok(hit, 'visit beacon posts to the site-events API');
  assert.equal(hit.method, 'POST');
  assert.equal(hit.headers.get('authorization'), 'Bearer meiji-secret');
  const hb = JSON.parse(hit.body);
  assert.deepEqual(Object.keys(hb).sort(), ['city', 'country', 'host', 'path', 'q', 'ref', 't', 'ua']);
  assert.equal(hb.host, 'meijiok.com');
  assert.equal(hb.path, '/menu?x');
  assert.equal(hb.ref, 'https://x.test/');
  assert.equal(hb.q, '?utm_source=a');
  assert.equal(hb.t, 1);
  assert.equal(hb.ua, 'ua-test');
  assert.equal(calls.length, 1, 'beacon makes no other portal call');
}
{
  const { env } = envFor();
  const calls = mock((rec) => {
    if (rec.url === 'https://portal.example/api/site-events/v1/catering') return new Response('{"ok":true,"id":9,"notice":"sent"}', { status: 200, headers: { 'content-type': 'application/json' } });
    return new Response('{}', { status: 404, headers: { 'content-type': 'application/json' } });
  });
  const w = await freshWorker();
  const res = await w.fetch(new Request('https://meijiok.com/api/catering', {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'cf-connecting-ip': '203.0.113.5' },
    body: JSON.stringify({ name: 'Pat', phone: '4055550101', email: 'pat@example.com', event_date: '2027-02-10', event_time: '12:00', guests: '20', service: 'pickup', location: 'okc-memorial', notes: 'hi', elapsed: 5000 }),
  }), env, { waitUntil() {} });
  assert.equal(res.status, 200);
  const j = await res.json();
  assert.deepEqual(j, { ok: true, id: 9 }, 'notice is stripped and portal body/status pass through');
  const cat = calls.find(c => c.url === 'https://portal.example/api/site-events/v1/catering');
  assert.ok(cat, 'catering posts to the site-events API');
  assert.equal(cat.method, 'POST');
  assert.equal(cat.headers.get('authorization'), 'Bearer meiji-secret');
  assert.equal(cat.signal, undefined, 'catering has no short client deadline that could report failure after the portal saved it');
  const cb = JSON.parse(cat.body);
  assert.equal(cb.client, 'meiji');
  assert.equal(cb.ip, '203.0.113.5');
  assert.ok(!cb.spam, 'a normal-speed catering request is not flagged spam');
  assert.equal(cb.name, 'Pat');
  assert.equal(cb.location, 'okc-memorial');
}
{
  const { env } = envFor();
  const calls = mock((rec) => {
    if (rec.url.startsWith('https://portal.example/api/forms/meiji?module=reservations')) return new Response(JSON.stringify({ module: 'reservations', config: { rules: { pacing: { on: true, mode: 'guests', max: 20, slot: 60 } } } }), { status: 200, headers: { 'content-type': 'application/json' } });
    if (rec.url === 'https://portal.example/api/site-events/v1/resv-slots?date=2027-03-02&loc=okc-memorial') return new Response(JSON.stringify({ used: { '18:00': { n: 2, g: 6 } } }), { status: 200, headers: { 'content-type': 'application/json' } });
    return new Response('{}', { status: 404, headers: { 'content-type': 'application/json' } });
  });
  const w = await freshWorker();
  const res = await w.fetch(new Request('https://meijiok.com/api/resv-slots?date=2027-03-02&loc=okc-memorial'), env, { waitUntil() {} });
  assert.equal(res.status, 200);
  assert.deepEqual(await res.json(), { used: { '18:00': { n: 2, g: 6 } } });
  const slots = calls.find(c => c.url.startsWith('https://portal.example/api/site-events/v1/resv-slots'));
  assert.ok(slots, 'capacity read goes to the site-events API');
  assert.equal(slots.headers.get('authorization'), 'Bearer meiji-secret');
}

// Non-object JSON bodies: hit still answers 204, catering is rejected with 400 and no portal write.
{
  const { env } = envFor();
  const calls = mock(() => new Response(null, { status: 204 }));
  const tasks = [];
  const w = await freshWorker();
  const res = await w.fetch(new Request('https://meijiok.com/api/hit', { method: 'POST', headers: { 'content-type': 'application/json' }, body: 'null' }), env, { waitUntil(p) { tasks.push(Promise.resolve(p)); } });
  assert.equal(res.status, 204);
  await Promise.all(tasks);
  assert.equal(calls.length, 1);
  assert.equal(JSON.parse(calls[0].body).path, '/');
  const c = await w.fetch(new Request('https://meijiok.com/api/catering', { method: 'POST', headers: { 'content-type': 'application/json' }, body: 'null' }), env, { waitUntil() {} });
  assert.equal(c.status, 400);
  assert.equal(calls.length, 1, 'null catering body never reaches the site-events API');
}

console.log('meiji submit client: all checks pass');
