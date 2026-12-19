// Proves the Feast Buffet and Taste of China shared worker template posts reservations to the
// Mother Sauce portal API with exact allow-lists, location slugs, validation, retries and error
// copy, stays behind the reservations module gate, never writes personal D1 or calls the old
// reservation hook, and sends catering to the site-events API over HTTPS.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { pathToFileURL, fileURLToPath } from 'node:url';
import { execFileSync } from 'node:child_process';
const HERE = path.dirname(fileURLToPath(import.meta.url));
execFileSync(process.execPath, ['build.mjs'], { cwd: HERE, stdio: 'pipe' });

globalThis.caches ??= { default: { match: async () => null, put: async () => {} } };
const delays = [];
const realSetTimeout = globalThis.setTimeout;
globalThis.setTimeout = (fn, ms) => {
  if (typeof ms === 'number') delays.push(ms);
  return realSetTimeout(fn, 0);
};

const TPL = fs.readFileSync(new URL('./worker.tpl.js', import.meta.url), 'utf8');
const UPLOAD_PROD = fs.readFileSync(new URL('./upload-prod.mjs', import.meta.url), 'utf8');
const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'ln-feast-toc-test-'));
let seq = 0;

async function realWorker(slug) {
  const name = slug === 'feastbuffet' ? 'feast-loadednacho' : 'tasteofchina-loadednacho';
  return (await import(pathToFileURL(path.join(HERE, 'dist', name + '.js')).href + '?real=' + Math.random())).default;
}

async function freshWorker(slug, locs) {
  const cfg = { slug, locs, name: slug };
  const src = TPL
    .replace('__CFG__', JSON.stringify(cfg))
    .replace('__IMG__', '{}')
    .replace('__PVBANNER__', '')
    .replaceAll('__PVH__', '0px')
    .replace('__INDEXABLE__', 'true');
  const file = path.join(TMP, 'w' + (++seq) + '.mjs');
  fs.writeFileSync(file, src);
  return (await import(pathToFileURL(file).href)).default;
}

const OUTAGE = 'We couldn’t send your form right now. Your information has not been submitted. Please try again.';
const ALREADY = 'We already have this submission. Please wait while we process it.';
const CHECK = 'Please check the form and try again.';
const RES_KEYS = ['elapsed', 'email', 'location', 'name', 'notes', 'party_size', 'phone', 'res_date', 'res_time', 'website'];
const UUID_V4 = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const json = (o, status = 200) => new Response(typeof o === 'string' ? o : JSON.stringify(o), { status, headers: { 'content-type': 'application/json' } });

function mockFetch({ modules, submit, hoursOutage } = {}) {
  const calls = [];
  globalThis.fetch = async (url, init = {}) => {
    const rec = { url: String(url), method: init.method || 'GET', headers: new Headers(init.headers || {}), body: init.body, signal: init.signal };
    calls.push(rec);
    if (rec.url.startsWith('https://mothersauce.app/api/public/modules/')) return json(modules ?? { reservations: true });
    { const m = rec.url.match(/\/api\/hours\/(feastbuffet|tasteofchina)$/); if (m) return hoursOutage ? json({ error: 'unavailable' }, 503) : json(HOURS[m[1]]); }
    if (rec.url === 'https://portal.example/api/site-events/v1/catering') {
      const body = JSON.parse(rec.body);
      if (!CFG_LOCS_OK || !CFG_LOCS_OK.includes(body.location)) return json({ ok: false, error: 'Pick an open location.' }, 400);
      if (!['pickup', 'delivery'].includes(body.service)) return json({ ok: false, error: 'Pick pickup or delivery.' }, 400);
      return json({ ok: true, id: 5 });
    }
    if (rec.url.startsWith('https://portal.example/api/site-submit/v1/')) {
      if (submit) return submit(rec, calls.filter(c => c.url.startsWith('https://portal.example/api/site-submit/v1/')).length);
      return json({ ok: true, id: 1, duplicate: false }, 201);
    }
    return json({ error: 'not found' }, 404);
  };
  return calls;
}
let CFG_LOCS_OK = null;
const HOURS = {
  feastbuffet: { client: 'Feast Buffet', locations: [{ slug: 'okc', name: 'Oklahoma City', status: 'open', address: '6512 NW Expressway, Oklahoma City, OK 73132', phone: '(405) 603-8668' }, { slug: 'midwest-city', name: 'Midwest City', status: 'open', address: '5807 SE 15th St, Midwest City, OK 73110', phone: '(405) 931-2879' }] },
  tasteofchina: { client: 'Taste of China', locations: [{ slug: 'okc', name: 'Oklahoma City', status: 'open', address: '1234 S Western Ave, Oklahoma City, OK 73109', phone: '(405) 555-0100' }] },
};

const submitCalls = calls => calls.filter(c => c.url.startsWith('https://portal.example/api/site-submit/'));

function envFor(slug, secret) {
  const env = {
    SITE_SUBMIT_SECRET: JSON.stringify({ current: secret, previous: '' }),
    SITE_SUBMIT_URL: 'https://portal.example',
  };
  Object.defineProperty(env, 'DB', { get() { throw new Error('env.DB must not be accessed'); } });
  Object.defineProperty(env, 'PORTAL', { get() { throw new Error('env.PORTAL must not be accessed'); } });
  return { env };
}

async function post(slug, locs, pathname, payload, env, { form = false } = {}) {
  const worker = await freshWorker(slug, locs);
  const tasks = [];
  const init = { method: 'POST', headers: { 'cf-connecting-ip': '203.0.113.9', 'user-agent': 'test-agent' } };
  if (form) {
    init.headers['content-type'] = 'application/x-www-form-urlencoded';
    init.body = new URLSearchParams(payload).toString();
  } else {
    init.headers['content-type'] = 'application/json';
    init.body = JSON.stringify(payload);
  }
  const req = new Request('https://' + slug + '.test' + pathname, init);
  const res = await worker.fetch(req, env, { waitUntil(p) { tasks.push(Promise.resolve(p).catch(() => {})); } });
  const body = await res.json();
  await Promise.all(tasks);
  return { status: res.status, body };
}

function ok201(rec, slug, secret) {
  assert.equal(rec.url, 'https://portal.example/api/site-submit/v1/reservation');
  assert.equal(rec.method, 'POST');
  assert.equal(rec.headers.get('authorization'), 'Bearer ' + secret);
  assert.equal(rec.headers.get('content-type'), 'application/json');
  assert.match(rec.headers.get('idempotency-key'), UUID_V4, 'idempotency key is a UUID v4');
  const body = JSON.parse(rec.body);
  assert.deepEqual(Object.keys(body).sort(), ['data', 'site', 'submitted_at']);
  assert.equal(body.site, slug);
  assert.ok(/^\d{4}-\d{2}-\d{2}T/.test(body.submitted_at) && Number.isFinite(Date.parse(body.submitted_at)), 'submitted_at is ISO-8601');
  return body;
}

const brands = [
  { slug: 'feastbuffet', locs: ['okc', 'midwest-city'], location: 'midwest-city', secret: 'feast-secret' },
  { slug: 'tasteofchina', locs: ['okc'], location: 'okc', secret: 'taste-secret' },
];

const base = {
  name: ' Sam Rivera ',
  phone: '(405) 555-0101',
  email: 'Sam@Example.com',
  date: '2030-03-02',
  time: '18:00',
  party: '4',
  occasion: 'Birthday',
  notes: 'Window seat',
  website: '',
  elapsed: 1100,
  ip: '198.51.100.7',
  user_agent: 'spoofed',
  source: 'bad',
};

for (const brand of brands) {
  // Module gate: reservations off answers 403 and never calls the site-submit API.
  {
    const { env } = envFor(brand.slug, brand.secret);
    const calls = mockFetch({ modules: { reservations: false } });
    const r = await post(brand.slug, brand.locs, '/api/reserve', { ...base, location: brand.location }, env);
    assert.equal(r.status, 403);
    assert.deepEqual(r.body, { ok: false, error: "This isn't available online right now. Please call us." });
    assert.equal(submitCalls(calls).length, 0);
    assert.equal(calls.filter(c => c.url.includes('/api/public/modules/')).length, 1);
  }

  // Valid reservation -> reservation kind with exact allow-listed data and envelope.
  {
    delays.length = 0;
    const { env } = envFor(brand.slug, brand.secret);
    const calls = mockFetch({ modules: { reservations: true } });
    const r = await post(brand.slug, brand.locs, '/api/reserve', { ...base, location: brand.location }, env);
    assert.equal(r.status, 200);
    assert.deepEqual(r.body, { ok: true }, 'worker returns only ok, never the portal id');
    const out = submitCalls(calls);
    assert.equal(out.length, 1);
    const body = ok201(out[0], brand.slug, brand.secret);
    assert.deepEqual(Object.keys(body.data).sort(), RES_KEYS, 'reservation data carries only allow-listed keys');
    assert.equal(body.data.name, 'Sam Rivera');
    assert.equal(body.data.phone, '(405) 555-0101');
    assert.equal(body.data.email, 'sam@example.com');
    assert.equal(body.data.res_date, '2030-03-02', 'form date maps to res_date');
    assert.equal(body.data.res_time, '18:00', 'form time maps to res_time');
    assert.equal(body.data.party_size, '4', 'form party maps to party_size string');
    assert.equal(body.data.notes, 'Birthday | Window seat', 'occasion + notes map to notes');
    assert.equal(body.data.location, brand.location);
    assert.equal(body.data.website, '');
    assert.equal(body.data.elapsed, 1100);
    for (const k of ['date', 'time', 'party', 'occasion', 'ip', 'user_agent', 'source']) {
      assert.equal(body.data[k], undefined, k + ' is not forwarded');
      assert.equal(k in body.data, false, k + ' key is absent');
    }
    assert.ok(!JSON.stringify(r.body).includes('1') && !JSON.stringify(r.body).includes(brand.secret));
    assert.ok(!calls.some(c => c.url.includes('/internal/reservation-booked')), 'old reservation hook not called');
  }

  // Blank location defaults to the first location slug; an unknown location is rejected locally.
  {
    const { env } = envFor(brand.slug, brand.secret);
    const calls = mockFetch({ modules: { reservations: true } });
    let r = await post(brand.slug, brand.locs, '/api/reserve', { ...base, location: '' }, env);
    assert.equal(r.status, 200);
    assert.equal(JSON.parse(submitCalls(calls)[0].body).data.location, brand.locs[0]);
    const before = submitCalls(calls).length;
    r = await post(brand.slug, brand.locs, '/api/reserve', { ...base, location: 'norman' }, env);
    assert.equal(r.status, 400);
    assert.deepEqual(r.body, { ok: false, error: 'Please choose a location.' });
    assert.equal(submitCalls(calls).length, before, 'invalid location never reaches the portal');
  }

  // Honeypot returns ok with no site-submit call.
  {
    const { env } = envFor(brand.slug, brand.secret);
    const calls = mockFetch({ modules: { reservations: true } });
    const r = await post(brand.slug, brand.locs, '/api/reserve', { ...base, location: brand.location, website: 'spam' }, env);
    assert.equal(r.status, 200);
    assert.deepEqual(r.body, { ok: true });
    assert.equal(submitCalls(calls).length, 0);
  }

  // Local validation copy and zero site-submit calls.
  {
    const { env } = envFor(brand.slug, brand.secret);
    const calls = mockFetch({ modules: { reservations: true } });
    const cases = [
      [{ name: '' }, 'Please add your name and a phone number we can call or text.'],
      [{ phone: '' }, 'Please add your name and a phone number we can call or text.'],
      [{ phone: '123' }, 'Please add your name and a phone number we can call or text.'],
      [{ phone: 'abcdefghij' }, 'Please add your name and a phone number we can call or text.'],
      [{ email: 'not-an-email' }, 'Please enter a valid email.'],
      [{ date: '2030-02-30' }, 'Please pick a date and time.'],
      [{ date: '2030-03-02x' }, 'Please pick a date and time.'],
      [{ time: '18:00x' }, 'Please pick a date and time.'],
      [{ time: '24:00' }, 'Please pick a date and time.'],
      [{ party: '' }, 'Please choose your party size.'],
      [{ party: '0' }, 'Please choose your party size.'],
      [{ party: '51' }, 'Please choose your party size.'],
      [{ party: '4x' }, 'Please choose your party size.'],
      [{ location: 'norman' }, 'Please choose a location.'],
    ];
    for (const [patch, error] of cases) {
      const r = await post(brand.slug, brand.locs, '/api/reserve', { ...base, location: brand.location, ...patch }, env);
      assert.equal(r.status, 400, JSON.stringify(patch));
      assert.deepEqual(r.body, { ok: false, error }, JSON.stringify(patch));
    }
    assert.equal(submitCalls(calls).length, 0, 'local validation errors never reach the portal');
  }

  // Party 1..50 and 21+ pass the local check.
  {
    const { env } = envFor(brand.slug, brand.secret);
    const calls = mockFetch({ modules: { reservations: true } });
    for (const party of ['1', '12', '30', '50', '21+']) {
      const r = await post(brand.slug, brand.locs, '/api/reserve', { ...base, location: brand.location, party }, env);
      assert.equal(r.status, 200, party);
      assert.equal(JSON.parse(submitCalls(calls).at(-1).body).data.party_size, party);
    }
  }

  // 503 then 201: one retry with the same key and body.
  {
    delays.length = 0;
    const { env } = envFor(brand.slug, brand.secret);
    const calls = mockFetch({
      modules: { reservations: true },
      submit: (rec, n) => n === 1 ? json({ ok: false, error: 'temporarily_unavailable' }, 503) : json({ ok: true, id: 88, duplicate: false }, 201),
    });
    const r = await post(brand.slug, brand.locs, '/api/reserve', { ...base, location: brand.location }, env);
    assert.equal(r.status, 200);
    assert.deepEqual(r.body, { ok: true });
    const out = submitCalls(calls);
    assert.equal(out.length, 2);
    assert.equal(out[0].headers.get('idempotency-key'), out[1].headers.get('idempotency-key'), 'retry reuses one idempotency key');
    assert.equal(out[0].body, out[1].body, 'retry reuses the same body');
    assert.equal(delays.length, 1);
    assert.ok(delays[0] >= 250 && delays[0] < 350, 'first retry delay near 250 ms, got ' + delays[0]);
  }

  // 503 exhausted: 4 calls, same key, 250/750/1500 ms backoff, outage copy.
  {
    delays.length = 0;
    const { env } = envFor(brand.slug, brand.secret);
    const calls = mockFetch({
      modules: { reservations: true },
      submit: () => json({ ok: false, error: 'temporarily_unavailable' }, 503),
    });
    const r = await post(brand.slug, brand.locs, '/api/reserve', { ...base, location: brand.location }, env);
    assert.equal(r.status, 503);
    assert.deepEqual(r.body, { ok: false, error: OUTAGE });
    const out = submitCalls(calls);
    assert.equal(out.length, 4);
    assert.equal(new Set(out.map(c => c.headers.get('idempotency-key'))).size, 1, 'all attempts reuse one idempotency key');
    assert.equal(delays.length, 3);
    [250, 750, 1500].forEach((baseDelay, i) => assert.ok(delays[i] >= baseDelay && delays[i] < baseDelay + 100, 'retry ' + (i + 1) + ' delay near ' + baseDelay + ' ms, got ' + delays[i]));
  }

  // 409 duplicate, 400 validation, 401/403 masked as outage; none retried.
  {
    const { env } = envFor(brand.slug, brand.secret);
    const checks = [
      [409, '{"ok":false,"error":"already_received"}', 409, ALREADY],
      [400, '{"ok":false,"error":"invalid_submission"}', 400, CHECK],
      [401, '{"ok":false,"error":"unauthorized"}', 503, OUTAGE],
      [403, '{"ok":false,"error":"forbidden"}', 503, OUTAGE],
    ];
    for (const [status, body, wantStatus, wantError] of checks) {
      const calls = mockFetch({ modules: { reservations: true }, submit: () => json(body, status) });
      const r = await post(brand.slug, brand.locs, '/api/reserve', { ...base, location: brand.location }, env);
      assert.equal(r.status, wantStatus, 'portal ' + status);
      assert.deepEqual(r.body, { ok: false, error: wantError }, 'portal ' + status);
      assert.equal(submitCalls(calls).length, 1, 'portal ' + status + ' is never retried');
    }
  }
}

// Old form-urlencoded posts still parse and submit.
{
  const { env } = envFor('feastbuffet', 'feast-secret');
  const calls = mockFetch({ modules: { reservations: true } });
  const r = await post('feastbuffet', ['okc', 'midwest-city'], '/api/reserve', {
    name: 'Pat', phone: '4055550101', email: 'pat@example.com', date: '2030-03-02', time: '18:00',
    party: '2', location: 'okc', website: '', elapsed: '900',
  }, env, { form: true });
  assert.equal(r.status, 200);
  assert.equal(submitCalls(calls).length, 1);
  assert.equal(JSON.parse(submitCalls(calls)[0].body).site, 'feastbuffet');
}

// Catering goes to the site-events API even while reservations modules are off.
{
  const { env } = envFor('feastbuffet', 'feast-secret');
  CFG_LOCS_OK = ['okc', 'midwest-city'];
  const calls = mockFetch({ modules: { reservations: false } });
  const r = await post('feastbuffet', ['okc', 'midwest-city'], '/api/catering', {
    name: 'Pat', phone: '4055550101', email: 'pat@example.com', event_date: '2030-03-02', guests: '30',
    notes: 'Buffet', location: 'okc', service: 'pickup', website: '', elapsed: 900,
  }, env);
  assert.equal(r.status, 200);
  assert.equal(submitCalls(calls).length, 0, 'catering does not call /api/site-submit/v1');
  const cat = calls.find(c => c.url === 'https://portal.example/api/site-events/v1/catering');
  assert.ok(cat, 'catering posts to the site-events API');
  assert.equal(cat.headers.get('authorization'), 'Bearer feast-secret');
  assert.equal(cat.signal, undefined, 'catering has no short client deadline');
  const body = JSON.parse(cat.body);
  assert.equal(body.client, 'feastbuffet');
  assert.equal(body.name, 'Pat');
  assert.equal(body.location, 'okc');
  assert.equal(body.service, 'pickup', 'service reaches the portal unchanged');
  assert.equal(body.spam, true, 'fast elapsed still flags catering as before');
}

// Catering validation: service and an open location are required before any portal call.
{
  const { env } = envFor('feastbuffet', 'feast-secret');
  CFG_LOCS_OK = ['okc', 'midwest-city'];
  const calls = mockFetch({ modules: { reservations: false } });
  const baseCat = { name: 'Pat', phone: '4055550101', email: 'pat@example.com', event_date: '2030-03-02', guests: '30', notes: '', location: 'okc', service: 'pickup', website: '', elapsed: 5000 };
  let r = await post('feastbuffet', ['okc', 'midwest-city'], '/api/catering', { ...baseCat, service: '' }, env);
  assert.equal(r.status, 400);
  assert.deepEqual(r.body, { ok: false, error: 'Please choose pickup or delivery.' });
  r = await post('feastbuffet', ['okc', 'midwest-city'], '/api/catering', { ...baseCat, service: 'on-site' }, env);
  assert.equal(r.status, 400);
  r = await post('feastbuffet', ['okc', 'midwest-city'], '/api/catering', { ...baseCat, location: '' }, env);
  assert.equal(r.status, 400);
  assert.deepEqual(r.body, { ok: false, error: 'Please choose a location.' });
  r = await post('feastbuffet', ['okc', 'midwest-city'], '/api/catering', { ...baseCat, location: 'norman' }, env);
  assert.equal(r.status, 400);
  assert.equal(calls.filter(c => c.url.endsWith('/api/site-events/v1/catering')).length, 0, 'invalid catering never reaches the portal');
}

// The rendered catering form carries the selected location and a required service choice, and
// submitting what that form actually renders succeeds for Feast OKC, Feast Midwest City and ToC OKC.
function cateringFields(html) {
  const m = html.match(/<form[^>]*data-ln-form="\/api\/catering"[^>]*>[\s\S]*?<\/form>/);
  assert.ok(m, 'catering form is rendered');
  const f = m[0], fields = {};
  for (const im of f.matchAll(/<input\b[^>]*>/g)) {
    const tag = im[0], name = (tag.match(/\bname="([^"]+)"/) || [])[1];
    if (!name) continue;
    fields[name] = { type: (tag.match(/\btype="([^"]+)"/) || [])[1] || 'text', value: (tag.match(/\bvalue="([^"]*)"/) || [])[1] || '', required: /\brequired\b/.test(tag) };
  }
  for (const sm of f.matchAll(/<(select|textarea)\b([^>]*)>([\s\S]*?)<\/\1>/g)) {
    const name = (sm[2].match(/\bname="([^"]+)"/) || [])[1];
    if (!name) continue;
    fields[name] = { type: sm[1], required: /\brequired\b/.test(sm[1] + sm[2]), options: [...sm[3].matchAll(/<option\b[^>]*value="([^"]*)"/g)].map(o => o[1]) };
  }
  return fields;
}
{
  const cases = [
    { slug: 'feastbuffet', locs: ['okc', 'midwest-city'], loc: 'okc', query: '', secret: 'feast-secret', service: 'delivery' },
    { slug: 'feastbuffet', locs: ['okc', 'midwest-city'], loc: 'midwest-city', query: '?loc=midwest-city', secret: 'feast-secret', service: 'pickup' },
    { slug: 'tasteofchina', locs: ['okc'], loc: 'okc', query: '', secret: 'taste-secret', service: 'delivery' },
    { slug: 'feastbuffet', locs: ['okc', 'midwest-city'], loc: 'midwest-city', query: '?loc=midwest-city', secret: 'feast-secret', service: 'pickup', hoursOutage: true },
  ];
  for (const c of cases) {
    const { env } = envFor(c.slug, c.secret);
    CFG_LOCS_OK = c.locs;
    const calls = mockFetch({ modules: { reservations: false, catering: true }, hoursOutage: c.hoursOutage });
    const worker = await realWorker(c.slug);
    const tasks = [];
    const host = c.slug === 'feastbuffet' ? 'feastbuffetok.com' : 'tasteofchinaok.com';
    const page = await worker.fetch(new Request('https://' + host + '/' + c.query), env, { waitUntil(p) { tasks.push(Promise.resolve(p).catch(() => {})); } });
    assert.equal(page.status, 200, c.slug + ' ' + c.loc + ' page');
    const fields = cateringFields(await page.text());
    for (const k of ['name', 'phone', 'event_date', 'guests', 'location', 'service']) assert.ok(fields[k], c.slug + ' catering form has ' + k);
    assert.equal(fields.location.type, 'hidden');
    assert.equal(fields.location.value, c.loc, c.slug + ' catering form carries the selected location slug');
    assert.equal(fields.service.type, 'select');
    assert.equal(fields.service.required, true, 'service is required');
    assert.deepEqual(fields.service.options, ['pickup', 'delivery']);
    const fill = { name: 'Pat', phone: '4055550101', email: 'pat@example.com', event_date: '2030-03-02', guests: '30', notes: 'Buffet', website: '', elapsed: 5000 };
    const payload = { website: '', elapsed: 5000 };
    for (const name of Object.keys(fields)) {
      if (name === 'location') payload.location = fields.location.value;
      else if (name === 'service') payload.service = c.service;
      else if (name in fill) payload[name] = fill[name];
    }
    const res = await worker.fetch(new Request('https://' + host + '/api/catering', {
      method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(payload),
    }), env, { waitUntil(p) { tasks.push(Promise.resolve(p).catch(() => {})); } });
    assert.equal(res.status, 200, c.slug + ' ' + c.loc + ' rendered catering form submits');
    await Promise.all(tasks);
    const cat = calls.filter(x => x.url === 'https://portal.example/api/site-events/v1/catering').pop();
    assert.ok(cat, c.slug + ' catering reached site-events');
    assert.equal(cat.headers.get('authorization'), 'Bearer ' + c.secret);
    const body = JSON.parse(cat.body);
    assert.equal(body.client, c.slug);
    assert.equal(body.location, c.loc);
    assert.equal(body.service, c.service);
    assert.equal(body.guests, '30');
    assert.equal(body.event_date, '2030-03-02');
  }
}

// Static guards: old DB write/hook removed; production upload keeps secret bindings and verifies the secret.
{
  assert.ok(!TPL.includes('/internal/reservation-booked'), 'old reservation hook removed from template');
  assert.ok(!TPL.includes('INSERT INTO cove_reservations'), 'old personal D1 reservation insert removed');
  assert.ok(!TPL.includes('env.DB'), 'template no longer touches env.DB');
  assert.ok(!TPL.includes('env.PORTAL'), 'template no longer uses env.PORTAL');
  assert.ok(!TPL.includes('/internal/catering'), 'old catering hook removed from template');
  assert.match(UPLOAD_PROD, /keep_bindings:\s*\['secret_text'\]/, 'upload-prod sends keep_bindings for secret_text');
  assert.ok(UPLOAD_PROD.includes('secret_text:SITE_SUBMIT_SECRET'), 'upload-prod verifies SITE_SUBMIT_SECRET stays live');
}

fs.rmSync(TMP, { recursive: true, force: true });
console.log('feast/toc form submit: all checks pass');
