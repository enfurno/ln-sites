// Proves the deploy script (s2Script) applies the configured cron schedules and puts back both the
// previous worker version and the previous schedules when anything after the upload fails.
import assert from 'node:assert/strict';
import { s2Script, site } from './deploylib.mjs';

const s = site('meiji');
const src = s2Script(s, { run_worker_first: true }, { workerSrc: 'export default { fetch() { return new Response("ok") } }', jwt: 'jwt' });

function harness(opts = {}) {
  const st = {
    version: [{ version_id: 'v-old', percentage: 100 }],
    schedules: ['0 9 * * *'],
    uploaded: false,
    calls: [],
  };
  const bindings = s.bindings.map(b => ({ type: b.type, name: b.name, ...(b.type === 'd1' ? { id: 'db-id' } : {}) }));
  const cloudflare = {
    request: async (o) => {
      st.calls.push(o.method + ' ' + o.path.replace(/^\/accounts\/acct/, ''));
      const p = o.path;
      if (o.method === 'GET' && p.endsWith('/settings')) {
        st.calls.push('GET settings');
        if (opts.failSettingsGet && st.uploaded) throw new Error('settings unavailable');
        if (opts.missingBinding && st.uploaded) return { result: { bindings: bindings.filter(b => b.name !== 'BREVO_API_KEY'), compatibility_date: '2025-11-01' } };
        return { result: { bindings, compatibility_date: '2025-11-01' } };
      }
      if (o.method === 'GET' && p.endsWith('/deployments')) return { result: { deployments: [{ versions: st.version }] } };
      if (o.method === 'POST' && p.endsWith('/deployments')) { st.version = o.body.versions; return { success: true, result: {} }; }
      if (o.method === 'GET' && p.endsWith('/schedules')) return { result: { schedules: (opts.extraLiveCron && st.uploaded && !st.restored ? ['0 9 * * *'] : st.schedules).map(cron => ({ cron })) } };
      if (o.method === 'PUT' && p.endsWith('/schedules')) {
        st.schedulePuts = (st.schedulePuts || 0) + 1;
        if (opts.failSchedulePut && st.schedulePuts === 1) throw new Error('schedule API rejected');
        if (opts.failRestoreSchedulePut && st.schedulePuts === 2) throw new Error('restore schedule API rejected');
        st.schedules = o.body.map(x => x.cron);
        return { success: true, result: {} };
      }
      if (o.method === 'PUT' && p.endsWith('/workers/scripts/' + s.worker)) { st.uploaded = true; st.version = [{ version_id: 'v-new', percentage: 100 }]; return { success: true, result: {} }; }
      throw new Error('unexpected ' + o.method + ' ' + o.path);
    },
  };
  return { st, cloudflare, restoreFlag: () => { st.restored = true; } };
}

async function run(opts = {}) {
  const h = harness(opts);
  const fn = new Function('accountId', 'cloudflare', 'return (' + src + ');');
  // Mark the restore pass: the second PUT to schedules is the restore, after which extra-live-cron is ignored.
  const orig = h.cloudflare.request;
  h.cloudflare.request = async (o) => {
    if (o.method === 'PUT' && o.path.endsWith('/schedules') && h.st.schedulePuts === 1 && !o.body.length) h.st.restored = false;
    const r = await orig(o);
    return r;
  };
  const res = await fn('acct', h.cloudflare)();
  return { res, st: h.st };
}

// 1. Meiji's config clears the old daily cron: schedules are PUT as an empty list and verified empty.
{
  assert.deepEqual(s.crons, []);
  const { res, st } = await run();
  assert.equal(res.ok, true, 'deploy ok');
  assert.deepEqual(st.schedules, [], 'live schedules cleared');
  assert.equal(st.schedulePuts, 1, 'one schedule PUT with the config list');
}

// 2. A rejected schedule PUT (the clear) rolls back the uploaded version and keeps the old schedule.
{
  const { res, st } = await run({ failSchedulePut: true });
  assert.equal(res.ok, false, 'deploy fails');
  assert.match(res.error, /schedule API rejected/);
  assert.equal(res.restored.versionOk, true, 'previous version restored and verified');
  assert.equal(res.restored.schedulesOk, true, 'previous schedules restored and verified');
  assert.deepEqual(st.schedules, ['0 9 * * *'], 'old daily cron is back');
  assert.deepEqual(st.version, [{ version_id: 'v-old', percentage: 100 }], 'old version is back');
}

// 3. A settings read that fails after the schedule clear still restores version and schedules.
{
  const { res, st } = await run({ failSettingsGet: true });
  assert.equal(res.ok, false, 'deploy fails');
  assert.match(res.error, /settings unavailable/);
  assert.equal(res.restored.versionOk, true, 'previous version restored and verified');
  assert.equal(res.restored.schedulesOk, true, 'previous schedules restored and verified');
  assert.deepEqual(st.schedules, ['0 9 * * *']);
  assert.deepEqual(st.version, [{ version_id: 'v-old', percentage: 100 }]);
}

// 4. A binding missing after the upload fails the deploy and restores both version and schedules.
{
  const { res, st } = await run({ missingBinding: true });
  assert.equal(res.ok, false, 'deploy fails');
  assert.deepEqual(res.missing, [{ type: 'secret_text', name: 'BREVO_API_KEY' }]);
  assert.equal(res.restored.versionOk, true);
  assert.equal(res.restored.schedulesOk, true);
  assert.deepEqual(st.schedules, ['0 9 * * *']);
}

// 5. A live cron not in config is a mismatch and rolls back.
{
  const { res, st } = await run({ extraLiveCron: true });
  assert.equal(res.ok, false, 'extra live cron fails the deploy');
  assert.deepEqual(res.extraCrons, ['0 9 * * *']);
  assert.equal(res.restored.versionOk, true);
  assert.equal(res.restored.schedulesOk, true);
  assert.deepEqual(st.schedules, ['0 9 * * *']);
}

// 6. If the restore itself fails, the result says so instead of claiming a clean rollback.
{
  const { res } = await run({ failSettingsGet: true, failRestoreSchedulePut: true });
  assert.equal(res.ok, false);
  assert.equal(res.restored.schedulesOk, false);
  assert.ok(res.restored.errors.some(e => e.startsWith('schedules:')), 'restore error reported');
}

console.log('deploylib crons: schedule apply, clear, rollback and restore checks pass');
