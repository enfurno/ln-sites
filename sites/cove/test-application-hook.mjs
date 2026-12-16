// Proves the site worker calls the portal's application-submitted hook best-effort after a
// non-spam application insert, and never fails the applicant response when the portal call fails.
import assert from 'node:assert/strict';

globalThis.caches ??= { default: { match: async () => null, put: async () => {} } };

function makeEnv({ hook, insertId = 4242 } = {}) {
  const calls = [];
  const env = {
    DB: {
      prepare(sql) {
        const stmt = {
          bind() { return stmt; },
          async all() {
            if (sql.includes('SELECT id,COALESCE(spam')) return { results: [] };
            throw new Error('unexpected all: ' + sql);
          },
          async first() {
            if (sql.includes('SELECT COUNT(*) n FROM cove_applications')) return { n: 0 };
            throw new Error('unexpected first: ' + sql);
          },
          async run() {
            if (sql.includes('INSERT INTO cove_applications')) return { meta: { last_row_id: insertId } };
            throw new Error('unexpected run: ' + sql);
          },
        };
        return stmt;
      },
    },
    PORTAL: {
      fetch: async (url, init) => {
        const u = String(url);
        if (u.includes('/internal/application-submitted')) {
          calls.push({ url: u, init });
          return hook();
        }
        if (u.includes('/api/modules/')) return new Response('{}', { status: 200, headers: { 'content-type': 'application/json' } });
        return new Response('{}', { status: 404, headers: { 'content-type': 'application/json' } });
      },
    },
  };
  return { env, calls };
}

async function submit(payload, env) {
  const moduleUrl = new URL('./worker.js', import.meta.url).href + '?hook=' + Math.random();
  const worker = (await import(moduleUrl)).default;
  const tasks = [];
  const ctx = { waitUntil(p) { tasks.push(Promise.resolve(p)); } };
  const req = new Request('https://catfishcove.co/api/apply', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(payload),
  });
  const res = await worker.fetch(req, env, ctx);
  const body = await res.json();
  await Promise.all(tasks);
  return { status: res.status, body };
}

const base = {
  name: 'Jordan Lee', phone: '4055551234', email: 'jordan@example.com',
  position: 'Cook', days: ['Mon'], shifts: ['Lunch'], consent: true, elapsed: 5000,
};

// Success: endpoint called once with client and id, submission ok.
{
  const { env, calls } = makeEnv({ hook: async () => new Response('{"ok":true}', { status: 200 }) });
  const r = await submit(base, env);
  assert.equal(r.status, 200);
  assert.equal(r.body.ok, true);
  assert.equal(calls.length, 1);
  assert.equal(calls[0].url, 'https://ln-portal/internal/application-submitted');
  assert.equal(calls[0].init.method, 'POST');
  assert.deepEqual(JSON.parse(calls[0].init.body), { client: 'catfishcove', id: 4242 });
}

// Portal down / 404: submission still succeeds, endpoint still called once.
{
  const { env, calls } = makeEnv({ hook: async () => new Response('not found', { status: 404 }) });
  const r = await submit(base, env);
  assert.equal(r.status, 200);
  assert.equal(r.body.ok, true);
  assert.equal(calls.length, 1);
}

// Portal fetch rejects: submission still ok.
{
  const { env, calls } = makeEnv({ hook: async () => { throw new Error('portal unreachable'); } });
  const r = await submit(base, env);
  assert.equal(r.status, 200);
  assert.equal(r.body.ok, true);
  assert.equal(calls.length, 1);
}

// Spam-flagged (too fast): saved with spam=1, hook not called.
{
  const { env, calls } = makeEnv({ hook: async () => new Response('{"ok":true}', { status: 200 }) });
  const r = await submit({ ...base, elapsed: 500 }, env);
  assert.equal(r.status, 200);
  assert.equal(r.body.ok, true);
  assert.equal(calls.length, 0);
}

// No inserted id: hook not called.
{
  const { env, calls } = makeEnv({ hook: async () => new Response('{"ok":true}', { status: 200 }), insertId: null });
  const r = await submit(base, env);
  assert.equal(r.status, 200);
  assert.equal(r.body.ok, true);
  assert.equal(calls.length, 0);
}

console.log('cove application hook: all checks pass');
