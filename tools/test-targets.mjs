// node tools/test-targets.mjs
// Offline checks for the two deploy targets. No Cloudflare calls, no deploy.
// The point is that adding a second account must not change the first one by a single byte of
// behaviour, and that the second one refuses anything it cannot serve instead of half-serving it.
import {
  TARGETS, TARGET_NAMES, PRODUCTION_SITES, target, useTarget, workerNameFor,
  targetSite, assertDeployable, createBindings, createScript, site, cloudflareEnv,
  deployMode, targetSites,
} from './deploylib.mjs';

let fail = 0;
const say = (ok, msg) => { console.log((ok ? 'ok   ' : 'FAIL ') + msg); if (!ok) fail++; };
const throws = (fn, re, msg) => {
  try { fn(); say(false, msg + ' (did not throw)'); }
  catch (err) { say(re.test(String(err.message)), msg + ' [' + String(err.message).slice(0, 120) + ']'); }
};

// 1. the default target is the account everything lives in today
say(TARGET_NAMES.includes('personal') && TARGET_NAMES.includes('agency'), 'targets.json declares personal and agency');
say(target().name === 'personal', 'default target is personal');
say(target('personal').account_id === '1dff9fd00b30d94667191b97494a1fbe', 'personal account id unchanged');
say(target('agency').account_id === 'c430c37a5bc0fd4e33716cfb20cc8bd7', 'agency account id is the business account');

// 2. the personal target keeps every production site and every worker name
for (const key of PRODUCTION_SITES) {
  say(assertDeployable(key, 'personal').worker === site(key).worker, 'personal accepts ' + key);
  say(workerNameFor(site(key), 'personal') === site(key).worker, 'personal worker name unchanged for ' + key);
}

// 3. the agency target renames, so the two copies never collide in a log
say(workerNameFor(site('meiji'), 'agency') === 'meiji-loadednacho-agency', 'agency worker name carries -agency');
say(targetSite('meiji', 'agency').worker === 'meiji-loadednacho-agency', 'targetSite applies the suffix');
say(targetSite('meiji', 'agency').dir === site('meiji').dir, 'targetSite leaves the build directory alone');

// 4. agency refuses sites it is not scoped to, and says where to change that
throws(() => assertDeployable('meiji', 'agency'), /targets\.json/, 'agency refuses an unlisted site');

// 5. once listed, a site whose bindings do not exist there is still refused, with the reason
const saved = TARGETS.agency.sites;
TARGETS.agency.sites = ['meiji'];
throws(() => assertDeployable('meiji', 'agency'), /d1:DB.*service:PORTAL|service:PORTAL.*d1:DB/, 'agency refuses DB and PORTAL until they exist there');
TARGETS.agency.sites = saved;

// 6. a site that needs neither can be scoped and accepted
TARGETS.agency.sites = ['rexters'];
say(assertDeployable('rexters', 'agency').worker === site('rexters').worker, 'agency accepts an assets-only site');
TARGETS.agency.sites = saved;

// 7. a first deploy cannot invent a secret, and cannot guess a database id
const meijiWithDb = { ...site('meiji'), bindings: site('meiji').bindings.map(b => b.type === 'd1' ? { ...b, database_id: 'x' } : b) };
throws(() => createBindings(meijiWithDb), /secret_text binding BREVO_API_KEY cannot be created/, 'first deploy refuses secret_text');
throws(() => createBindings(site('canrocks')), /needs database_id/, 'first deploy refuses a d1 binding without database_id');
say(createBindings(site('rexters')).length === 1, 'first deploy builds the assets binding for an assets-only site');

// 8. the create script carries the worker name and a compatibility date
const created = createScript(targetSite('rexters', 'agency'), { run_worker_first: true }, { workerSrc: 'export default {fetch(){}}', jwt: 'J' });
say(created.includes('rexters-preview-agency'), 'create script targets the suffixed worker name');
say(created.includes('2025-11-01'), 'create script carries a compatibility date');

// 9. credentials are named per target, never shared
delete process.env.CLOUDFLARE_AGENCY_TOKEN;
say(cloudflareEnv('agency').token === '', 'agency token reads CLOUDFLARE_AGENCY_TOKEN only');
say(cloudflareEnv('agency').accountId === target('agency').account_id, 'agency account falls back to the account id in targets.json');

// 10. an unknown target is a clear error, not a silent fallback to production
throws(() => target('prod'), /unknown deploy target prod/, 'unknown target throws');

// 11. creating a script is opt-in: a missing worker on personal is a fault, never a blank page
say(target('personal').create_on_missing === false, 'personal never creates a missing script');
say(target('agency').create_on_missing === true, 'agency may create a missing script');
throws(() => deployMode('rexters', 'personal', false), /does not create scripts/, 'personal refuses a missing script');
say(deployMode('rexters', 'personal', true) === 'update', 'personal updates an existing script');
TARGETS.agency.sites = ['rexters'];
say(deployMode('rexters', 'agency', false) === 'create', 'agency creates a missing script');
say(deployMode('rexters', 'agency', true) === 'update', 'agency updates an existing script');

// 12. the changed list is target-aware, so an unrelated merge is not a false red
say(targetSites('personal').join(',') === PRODUCTION_SITES.join(','), 'personal scope is every production site');
say(targetSites('agency').join(',') === 'rexters', 'agency scope is its own sites list');
TARGETS.agency.sites = saved;
say(targetSites('agency').length === 0, 'agency scope is empty until a site is listed');

console.log(fail ? '\ntest-targets: ' + fail + ' failure(s)' : '\ntest-targets: all checks pass');
process.exit(fail ? 1 : 0);
