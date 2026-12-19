// Proves Catfish Cove club signup, job application (with/without resume) and reservation writes
// go over the shared portal API client with exact allow-lists, validation, error mapping and
// retries, and never touch personal D1/R2 or the old PORTAL form hooks.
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
const SIGNUP_KEYS = ['elapsed', 'email', 'name', 'phone', 'website'];
const APPLICATION_KEYS = ['availability', 'consent', 'elapsed', 'email', 'experience', 'name', 'notes', 'phone', 'position', 'start_date', 'website'];
const RESERVATION_KEYS = ['elapsed', 'email', 'name', 'notes', 'party_size', 'phone', 'res_date', 'res_time', 'website'];
const UUID_V4 = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

async function freshWorker() {
  return (await import(new URL('./worker.js', import.meta.url).href + '?submit=' + Math.random())).default;
}

function hoursPayload() {
  const days = ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday'];
  return { locations: [{ slug: 'yukon', hours: days.map(day => ({ day, open: '11:00', close: '21:00' })) }] };
}

const PUBLIC_MODULES = 'https://portal.example/api/public/modules/catfishcove';
const PUBLIC_HOURS = 'https://portal.example/api/hours/catfishcove';
const EVENTS_JOBCALL = 'https://portal.example/api/site-events/v1/jobcheck';
let portalCalls = [];
function envFor() {
  portalCalls = [];
  const env = {
    SITE_SUBMIT_SECRET: JSON.stringify({ current: 'cove-secret', previous: '' }),
    SITE_SUBMIT_URL: 'https://portal.example',
  };
  Object.defineProperty(env, 'DB', { get() { throw new Error('env.DB must not be accessed'); } });
  Object.defineProperty(env, 'RESUMES', { get() { throw new Error('env.RESUMES must not be accessed'); } });
  Object.defineProperty(env, 'PORTAL', { get() { throw new Error('env.PORTAL must not be accessed'); } });
  return { env, portalCalls };
}

function assertPortalClean(portalCalls) {
  assert.ok(portalCalls.some(c => c.url === PUBLIC_MODULES), 'module gate read /api/public/modules/catfishcove');
  assert.ok(!portalCalls.some(c => c.url.includes('/internal/') || c.url.includes('/api/forms/') || c.url.includes('/api/modules/')), 'no old hooks, form rules or admin modules read');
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
      return new Response('{}', { status: 200, headers: { 'content-type': 'application/json' } });
    }
    if (rec.url === PUBLIC_HOURS) {
      portalCalls.push({ url: rec.url, init: { method: rec.method, body: rec.body } });
      return new Response(JSON.stringify(hoursPayload()), { status: 200, headers: { 'content-type': 'application/json' } });
    }
    if (rec.url === EVENTS_JOBCALL) {
      portalCalls.push({ url: rec.url, init: { method: rec.method, body: rec.body }, headers: rec.headers, signal: rec.signal });
      return new Response('{"ok":true,"job_id":"12","title":"Line Cook"}', { status: 200, headers: { 'content-type': 'application/json' } });
    }
    calls.push(rec);
    return handler(rec, calls.length);
  };
  return calls;
}

async function submit(path, payload, env, headers = {}) {
  const worker = await freshWorker();
  const tasks = [];
  const req = new Request('https://catfishcove.co' + path, {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'cf-connecting-ip': '203.0.113.9', 'user-agent': 'test-agent', ...headers },
    body: JSON.stringify(payload),
  });
  const res = await worker.fetch(req, env, { waitUntil(p) { tasks.push(Promise.resolve(p).catch(() => {})); } });
  const body = await res.json();
  await Promise.all(tasks);
  return { status: res.status, body };
}

async function submitMultipart(payload, file, env) {
  const worker = await freshWorker();
  const tasks = [];
  const fd = new FormData();
  fd.append('data', JSON.stringify(payload));
  if (file) fd.append('resume', file, file.name);
  const req = new Request('https://catfishcove.co/api/apply', {
    method: 'POST',
    headers: { 'cf-connecting-ip': '203.0.113.9', 'user-agent': 'test-agent' },
    body: fd,
  });
  const res = await worker.fetch(req, env, { waitUntil(p) { tasks.push(Promise.resolve(p).catch(() => {})); } });
  const body = await res.json();
  await Promise.all(tasks);
  return { status: res.status, body };
}

function ok201(rec, kind) {
  assert.equal(rec.url, 'https://portal.example/api/site-submit/v1/' + kind);
  assert.equal(rec.method, 'POST');
  assert.equal(rec.headers.get('authorization'), 'Bearer cove-secret');
  assert.equal(rec.headers.get('content-type'), 'application/json');
  assert.match(rec.headers.get('idempotency-key'), UUID_V4, 'idempotency key is a UUID v4');
  const body = JSON.parse(rec.body);
  assert.deepEqual(Object.keys(body).sort(), ['data', 'site', 'submitted_at']);
  assert.equal(body.site, 'catfishcove');
  assert.ok(/^\d{4}-\d{2}-\d{2}T/.test(body.submitted_at) && Number.isFinite(Date.parse(body.submitted_at)), 'submitted_at is ISO-8601');
  return body;
}

const signup = {
  name: ' Cove Fan ',
  email: 'Fan@Example.com',
  phone: '405-555-0101',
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
  start: '2030-03-02',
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
  location: '',
};
const reserve = {
  name: 'Sam Rivera',
  phone: '(405) 555-0101',
  email: 'Sam@Example.com',
  date: '2030-03-02',
  time: '18:00',
  party: '4',
  notes: 'Window seat',
  website: '',
  elapsed: 1100,
  ip: '198.51.100.7',
  user_agent: 'spoofed',
  source: 'bad',
};
const pdfBytes = new Uint8Array([0x25, 0x50, 0x44, 0x46, 0x2d, 0x31, 0x2e, 0x34, 0x0a, 0x25, 0xe2, 0xe3, 0xcf, 0xd3, 0x0a]);

// --- /api/subscribe -> cove-signup ---
{
  delays = [];
  const { env, portalCalls } = envFor();
  const calls = mock(() => new Response('{"ok":true,"id":42,"duplicate":false}', { status: 201 }));
  const r = await submit('/api/subscribe', signup, env);
  assert.equal(r.status, 200);
  assert.deepEqual(r.body, { ok: true }, 'worker returns only ok, never the portal id');
  assert.equal(calls.length, 1);
  const body = ok201(calls[0], 'cove-signup');
  assert.deepEqual(Object.keys(body.data).sort(), SIGNUP_KEYS, 'signup data carries only allow-listed keys');
  assert.equal(body.data.name, 'Cove Fan');
  assert.equal(body.data.email, 'fan@example.com');
  assert.equal(body.data.phone, '405-555-0101');
  assert.equal(body.data.website, '');
  assert.equal(body.data.elapsed, 900);
  assert.equal(body.data.ip, undefined, 'ip is dropped');
  assert.equal(body.data.user_agent, undefined, 'user_agent is dropped');
  assert.equal(body.data.source, undefined, 'source is not sent');
  assertPortalClean(portalCalls);
  assert.ok(!JSON.stringify(r.body).includes('42') && !JSON.stringify(r.body).includes('cove-secret'));
}

// Subscribe: invalid email rejected locally with no portal call; elapsed capped at 3,600,000.
{
  const { env } = envFor();
  const calls = mock(() => new Response('{"ok":true}', { status: 201 }));
  const bad = await submit('/api/subscribe', { ...signup, email: 'not-an-email' }, env);
  assert.equal(bad.status, 400);
  assert.deepEqual(bad.body, { ok: false, error: 'Please enter a valid email.' });
  assert.equal(calls.length, 0, 'invalid email never reaches the portal');
  const ok = await submit('/api/subscribe', { ...signup, elapsed: 3600001 }, env);
  assert.equal(ok.status, 200);
  assert.equal(JSON.parse(calls[0].body).data.elapsed, 3600000);
}

// Subscribe: honeypot returns ok with no portal call.
{
  const { env, portalCalls } = envFor();
  const calls = mock(() => new Response('{"ok":true}', { status: 201 }));
  const r = await submit('/api/subscribe', { ...signup, website: 'http://spam.example' }, env);
  assert.equal(r.status, 200);
  assert.deepEqual(r.body, { ok: true });
  assert.equal(calls.length, 0);
  assertPortalClean(portalCalls);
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
  const body = ok201(calls[0], 'application');
  assert.deepEqual(Object.keys(body.data).sort(), APPLICATION_KEYS, 'application data carries only allow-listed keys');
  assert.equal(body.data.name, 'Jordan Lee');
  assert.equal(body.data.phone, '4055551234');
  assert.equal(body.data.email, 'jordan@example.com');
  assert.equal(body.data.position, 'Cook');
  assert.equal(body.data.start_date, '2030-03-02', 'form start maps to start_date');
  assert.equal(body.data.start, undefined, 'no raw start key');
  assert.equal(body.data.availability, 'Mon, Wed | Lunch, Open (any)');
  assert.equal(body.data.experience.length, 2000, 'experience capped at 2000');
  assert.equal(body.data.notes.length, 1000, 'notes capped at 1000');
  assert.equal(body.data.consent, true);
  assert.equal(body.data.website, '');
  assert.equal(body.data.elapsed, 1200);
  assert.equal(body.data.attachment_key, undefined, 'no resume metadata without a file');
  assert.equal(body.data.ip, undefined, 'ip is dropped');
  assert.equal(body.data.user_agent, undefined, 'user_agent is dropped');
  assert.equal(body.data.source, undefined, 'source is not sent');
  assertPortalClean(portalCalls);
}

// Apply: position Other maps to "Other: <text>", job_title carried; missing location omitted.
{
  const { env } = envFor();
  const calls = mock(() => new Response('{"ok":true}', { status: 201 }));
  const r = await submit('/api/apply', { ...apply, position: 'Other', position_other: '  Line   Cook  ', location: '' }, env);
  assert.equal(r.status, 200);
  assert.equal(calls.length, 1);
  const data = JSON.parse(calls[0].body).data;
  assert.equal(data.position, 'Other: Line Cook');
  assert.equal(data.job_title, 'Line Cook');
  assert.equal(data.location, undefined, 'empty location is not sent');
}

// Apply: job_id uses the portal jobcheck, then forwards job_id/job_title/position title.
{
  const { env, portalCalls } = envFor();
  const calls = mock(() => new Response('{"ok":true}', { status: 201 }));
  const r = await submit('/api/apply', { ...apply, position: '', job_id: '12' }, env);
  assert.equal(r.status, 200);
  assert.equal(calls.length, 1);
  const data = JSON.parse(calls[0].body).data;
  assert.equal(data.position, 'Line Cook');
  assert.equal(String(data.job_id), '12');
  assert.equal(data.job_title, 'Line Cook');
  const jc = portalCalls.find(c => c.url === EVENTS_JOBCALL);
  assert.ok(jc, 'jobcheck called on the site-events API');
  assert.equal(jc.headers.get('authorization'), 'Bearer cove-secret');
  assert.ok(jc.signal, 'jobcheck keeps a bounded timeout');
  assert.deepEqual(JSON.parse(jc.init.body), { client: 'catfishcove', job_id: 12, location: null });
  assertPortalClean(portalCalls);
}

// Apply with resume: raw bytes go to application-attachment first, then application references the key.
{
  delays = [];
  const { env, portalCalls } = envFor();
  const calls = mock((rec, n) => {
    if (n === 1) return new Response('{"ok":true,"id":"catfishcove/applications/att-abc","key":"catfishcove/applications/att-abc","duplicate":false}', { status: 201 });
    return new Response('{"ok":true,"id":77,"duplicate":false}', { status: 201 });
  });
  const file = new File([pdfBytes], 'Jordan Resume.pdf', { type: 'application/pdf' });
  const r = await submitMultipart(apply, file, env);
  assert.equal(r.status, 200);
  assert.deepEqual(r.body, { ok: true });
  assert.equal(calls.length, 2);
  const att = calls[0];
  assert.equal(att.url, 'https://portal.example/api/site-submit/v1/application-attachment');
  assert.equal(att.method, 'POST');
  assert.equal(att.headers.get('authorization'), 'Bearer cove-secret');
  assert.equal(att.headers.get('content-type'), 'application/pdf');
  assert.equal(att.headers.get('x-file-name'), encodeURIComponent('Jordan Resume.pdf'));
  assert.match(att.headers.get('idempotency-key'), UUID_V4);
  assert.ok(att.body instanceof ArrayBuffer, 'attachment body is raw bytes, not multipart');
  assert.deepEqual(new Uint8Array(att.body), pdfBytes);
  const body = ok201(calls[1], 'application');
  assert.equal(body.data.attachment_key, 'catfishcove/applications/att-abc');
  assert.equal(body.data.resume_name, 'Jordan Resume.pdf');
  assert.equal(body.data.resume_type, 'application/pdf');
  assert.equal(body.data.resume_size, pdfBytes.byteLength);
  assert.equal(body.data.start_date, '2030-03-02');
  assertPortalClean(portalCalls);
}

// Apply: resume validation failures never reach the portal.
{
  const { env, portalCalls } = envFor();
  const calls = mock(() => new Response('{"ok":true}', { status: 201 }));
  let r = await submitMultipart(apply, new File(['hello'], 'resume.txt', { type: 'text/plain' }), env);
  assert.equal(r.status, 400);
  assert.deepEqual(r.body, { ok: false, error: 'Resume must be a PDF, DOC or DOCX file.' });
  r = await submitMultipart(apply, new File(['hello'], 'resume.pdf', { type: 'application/pdf' }), env);
  assert.equal(r.status, 400);
  assert.equal(r.body.error, "That file doesn't look like a real PDF. Please attach a PDF, DOC or DOCX.");
  assert.equal(calls.length, 0, 'invalid resume never uploads or submits');
  assertPortalClean(portalCalls);
}

// Apply: attachment failure stops before the application call and surfaces exact copy.
{
  delays = [];
  const { env, portalCalls } = envFor();
  const calls = mock(() => new Response('{"ok":false,"error":"temporarily_unavailable"}', { status: 503 }));
  const file = new File([pdfBytes], 'Jordan.pdf', { type: 'application/pdf' });
  const r = await submitMultipart(apply, file, env);
  assert.equal(r.status, 503);
  assert.deepEqual(r.body, { ok: false, error: OUTAGE });
  assert.equal(calls.length, 4, 'attachment tried once plus three retries then stopped');
  assert.ok(calls.every(c => c.url.endsWith('/application-attachment')), 'no application call after attachment failure');
  assert.equal(new Set(calls.map(c => c.headers.get('idempotency-key'))).size, 1, 'retries reuse one idempotency key');
  assert.equal(delays.length, 3);
  [250, 750, 1500].forEach((base, i) => assert.ok(delays[i] >= base && delays[i] < base + 100, 'retry ' + (i + 1) + ' delay near ' + base + ' ms, got ' + delays[i]));
  assertPortalClean(portalCalls);
}

// Apply: invalid position, missing consent, no availability, malformed/past start date rejected with 0 calls.
{
  const { env } = envFor();
  const calls = mock(() => new Response('{"ok":true}', { status: 201 }));
  const cases = [
    [{ position: 'Chef' }, 'Please choose a position.'],
    [{ position: 'Other', position_other: ' X ' }, "Please type the position you're applying for."],
    [{ consent: false }, 'Please check the box at the bottom to confirm.'],
    [{ days: [], shifts: [] }, 'Please check at least one day or shift you can work.'],
    [{ start: '2027-02-30' }, 'Please pick today or a future start date (or leave it blank).'],
    [{ start: '2030-03-02x' }, 'Please pick today or a future start date (or leave it blank).'],
    [{ start: '2020-01-01' }, 'Please pick today or a future start date (or leave it blank).'],
    [{ name: '' }, 'Please enter your name.'],
    [{ phone: '123' }, 'Please enter a phone number we can call or text.'],
    [{ email: 'bad' }, "That email doesn't look right (or leave it blank)."],
  ];
  for (const [patch, error] of cases) {
    const r = await submit('/api/apply', { ...apply, ...patch }, env);
    assert.equal(r.status, 400, JSON.stringify(patch));
    assert.equal(r.body.error, error, JSON.stringify(patch));
  }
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
  const body = ok201(calls[0], 'reservation');
  assert.deepEqual(Object.keys(body.data).sort(), RESERVATION_KEYS, 'reservation data carries only allow-listed keys');
  assert.equal(body.data.name, 'Sam Rivera');
  assert.equal(body.data.phone, '(405) 555-0101');
  assert.equal(body.data.email, 'sam@example.com');
  assert.equal(body.data.res_date, '2030-03-02', 'form date maps to res_date');
  assert.equal(body.data.res_time, '18:00', 'form time maps to res_time');
  assert.equal(body.data.party_size, '4', 'form party maps to party_size string');
  assert.equal(body.data.notes, 'Window seat');
  assert.equal(body.data.location, undefined, 'no location field sent when absent (wildcard comes from portal config)');
  assert.equal(body.data.date, undefined, 'no raw date key');
  assert.equal(body.data.time, undefined, 'no raw time key');
  assert.equal(body.data.party, undefined, 'no raw party key');
  assert.equal(body.data.ip, undefined, 'ip is dropped');
  assert.equal(body.data.user_agent, undefined, 'user_agent is dropped');
  assert.equal(body.data.source, undefined, 'source is not sent');
  assertPortalClean(portalCalls);
}

// Reserve: a provided location is forwarded with no enum restriction; '*' means wildcard/omitted.
{
  const { env } = envFor();
  const calls = mock(() => new Response('{"ok":true}', { status: 201 }));
  let r = await submit('/api/reserve', { ...reserve, location: 'yukon' }, env);
  assert.equal(r.status, 200);
  assert.equal(JSON.parse(calls[0].body).data.location, 'yukon');
  r = await submit('/api/reserve', { ...reserve, location: 'anywhere-else' }, env);
  assert.equal(r.status, 200);
  assert.equal(JSON.parse(calls[1].body).data.location, 'anywhere-else');
  r = await submit('/api/reserve', { ...reserve, location: '*' }, env);
  assert.equal(r.status, 200);
  assert.equal(JSON.parse(calls[2].body).data.location, undefined);
}

// Reserve: invalid date/time/party/phone/email rejected locally with 0 calls.
{
  const { env } = envFor();
  const calls = mock(() => new Response('{"ok":true}', { status: 201 }));
  for (const [field, value, error] of [
    ['date', '2030-02-30', 'Please pick today or a future date.'],
    ['date', '2030-03-02x', 'Please pick today or a future date.'],
    ['date', '2020-01-01', 'Please pick today or a future date.'],
    ['time', '18:17', 'Please choose a time from the list for that day.'],
    ['time', '18:00x', 'Please choose a time from the list for that day.'],
    ['party', '0', 'Please choose your party size.'],
    ['party', '21', 'Please choose your party size.'],
    ['party', '13+', 'Please choose your party size.'],
    ['phone', '123', 'Please enter a phone number we can call or text.'],
    ['email', 'bad', "That email doesn't look right (or leave it blank)."],
    ['name', '', 'Please enter your name.'],
  ]) {
    const r = await submit('/api/reserve', { ...reserve, [field]: value }, env);
    assert.equal(r.status, 400, field + '=' + value);
    assert.equal(r.body.error, error, field + '=' + value);
  }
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

// 409 duplicate keeps its own copy; 400 validation maps to the check copy; 401 is masked as outage.
{
  const { env } = envFor();
  let calls = mock(() => new Response('{"ok":false,"error":"already_received"}', { status: 409 }));
  let r = await submit('/api/reserve', reserve, env);
  assert.equal(r.status, 409);
  assert.deepEqual(r.body, { ok: false, error: ALREADY });
  assert.equal(calls.length, 1, '409 is never retried');
  calls = mock(() => new Response('{"ok":false,"error":"invalid_submission"}', { status: 400 }));
  r = await submit('/api/reserve', reserve, env);
  assert.equal(r.status, 400);
  assert.deepEqual(r.body, { ok: false, error: CHECK });
  assert.equal(calls.length, 1, '400 is never retried');
  calls = mock(() => new Response('{"ok":false,"error":"unauthorized"}', { status: 401 }));
  r = await submit('/api/reserve', reserve, env);
  assert.equal(r.status, 503);
  assert.deepEqual(r.body, { ok: false, error: OUTAGE });
  assert.equal(calls.length, 1, '401 is never retried');
}

// --- site-events API: visit beacon, catering and reservation capacity over HTTPS with the site secret ---
{
  const { env } = envFor();
  const calls = mock(() => new Response(null, { status: 204 }));
  const tasks = [];
  const w = await freshWorker();
  const res = await w.fetch(new Request('https://catfishcove.co/api/hit', {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'user-agent': 'ua-test' },
    body: JSON.stringify({ p: '/menu?x', r: 'https://x.test/', q: '?utm_source=a', t: 0 }),
  }), env, { waitUntil(p) { tasks.push(Promise.resolve(p)); } });
  assert.equal(res.status, 204);
  await Promise.all(tasks);
  const hit = calls.find(c => c.url === 'https://portal.example/api/site-events/v1/hit');
  assert.ok(hit, 'visit beacon posts to the site-events API');
  assert.equal(hit.headers.get('authorization'), 'Bearer cove-secret');
  const hb = JSON.parse(hit.body);
  assert.equal(hb.host, 'catfishcove.co');
  assert.equal(hb.path, '/menu?x');
  assert.equal(hb.t, 0);
  assert.equal(calls.length, 1);
}
{
  // Mock follows the portal rule: a brand with locations only accepts an exact open slug.
  const { env } = envFor();
  const calls = mock((rec) => {
    if (rec.url === 'https://portal.example/api/site-events/v1/catering') {
      const body = JSON.parse(rec.body);
      if (body.location !== 'yukon') return new Response('{"ok":false,"error":"Pick an open location."}', { status: 400, headers: { 'content-type': 'application/json' } });
      return new Response('{"ok":true,"id":7,"notice":"sent"}', { status: 200, headers: { 'content-type': 'application/json' } });
    }
    return new Response('{}', { status: 404, headers: { 'content-type': 'application/json' } });
  });
  const w = await freshWorker();
  const res = await w.fetch(new Request('https://catfishcove.co/api/catering', {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'cf-connecting-ip': '203.0.113.5' },
    body: JSON.stringify({ name: 'Pat', phone: '4055550101', email: 'pat@example.com', event_date: '2027-02-10', event_time: '12:00', guests: '20', service: 'pickup', location: '*', notes: 'hi', elapsed: 5000 }),
  }), env, { waitUntil() {} });
  assert.equal(res.status, 200, 'wildcard location from the form is mapped to the open Yukon slug');
  assert.deepEqual(await res.json(), { ok: true, id: 7 });
  const cats = calls.filter(c => c.url === 'https://portal.example/api/site-events/v1/catering');
  const first = cats[0];
  assert.ok(first, 'catering posts to the site-events API');
  assert.equal(first.headers.get('authorization'), 'Bearer cove-secret');
  assert.equal(first.signal, undefined, 'catering has no short client deadline that could report failure after the portal saved it');
  assert.equal(JSON.parse(first.body).ip, '203.0.113.5');
  assert.equal(JSON.parse(first.body).location, 'yukon');
  const res2 = await w.fetch(new Request('https://catfishcove.co/api/catering', {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'cf-connecting-ip': '203.0.113.6' },
    body: JSON.stringify({ name: 'Sam', phone: '4055550102', email: 'sam@example.com', event_date: '2027-02-11', event_time: '12:00', guests: '20', service: 'pickup', location: 'yukon', notes: '', elapsed: 5000 }),
  }), env, { waitUntil() {} });
  assert.equal(res2.status, 200, 'explicit Yukon location succeeds');
  assert.equal(JSON.parse(calls.filter(c => c.url.endsWith('/catering'))[1].body).location, 'yukon');
}
{
  const { env } = envFor();
  const calls = mock((rec) => {
    if (rec.url.startsWith('https://portal.example/api/forms/catfishcove?module=reservations')) return new Response(JSON.stringify({ module: 'reservations', config: { rules: { pacing: { on: true, mode: 'guests', max: 20, slot: 60 } } } }), { status: 200, headers: { 'content-type': 'application/json' } });
    if (rec.url === 'https://portal.example/api/site-events/v1/resv-slots?date=2027-03-02') return new Response(JSON.stringify({ used: { '18:00': { n: 1, g: 4 } } }), { status: 200, headers: { 'content-type': 'application/json' } });
    if (rec.url.includes('/resv-slots')) return new Response('{}', { status: 400, headers: { 'content-type': 'application/json' } });
    return new Response('{}', { status: 404, headers: { 'content-type': 'application/json' } });
  });
  const w = await freshWorker();
  const plain = await w.fetch(new Request('https://catfishcove.co/api/resv-slots?date=2027-03-02'), env, { waitUntil() {} });
  assert.equal(plain.status, 200);
  const plainBody = await plain.json();
  assert.deepEqual(plainBody, { used: { '18:00': { n: 1, g: 4 } } });
  const wild = await w.fetch(new Request('https://catfishcove.co/api/resv-slots?date=2027-03-02&loc=*'), env, { waitUntil() {} });
  assert.equal(wild.status, 200);
  assert.deepEqual(await wild.json(), plainBody, 'wildcard location returns the same counts as no location');
  const slots = calls.filter(c => c.url.startsWith('https://portal.example/api/site-events/v1/resv-slots'));
  assert.equal(slots.length, 2, 'both reads reached the site-events API');
  assert.ok(slots.every(c => c.url === 'https://portal.example/api/site-events/v1/resv-slots?date=2027-03-02'), 'wildcard is omitted from the capacity request: ' + slots.map(c => c.url).join(', '));
  assert.equal(slots[0].headers.get('authorization'), 'Bearer cove-secret');
}
// Non-object JSON bodies: hit still answers 204, catering is rejected with 400 and no portal write.
{
  const { env } = envFor();
  const calls = mock(() => new Response(null, { status: 204 }));
  const tasks = [];
  const w = await freshWorker();
  const res = await w.fetch(new Request('https://catfishcove.co/api/hit', { method: 'POST', headers: { 'content-type': 'application/json' }, body: 'null' }), env, { waitUntil(p) { tasks.push(Promise.resolve(p)); } });
  assert.equal(res.status, 204);
  await Promise.all(tasks);
  assert.equal(calls.length, 1);
  assert.equal(JSON.parse(calls[0].body).path, '/');
  const c = await w.fetch(new Request('https://catfishcove.co/api/catering', { method: 'POST', headers: { 'content-type': 'application/json' }, body: 'null' }), env, { waitUntil() {} });
  assert.equal(c.status, 400);
  assert.equal(calls.length, 1, 'null catering body never reaches the site-events API');
}

console.log('cove form submit: all checks pass');
