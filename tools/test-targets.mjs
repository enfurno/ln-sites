// node tools/test-targets.mjs
// Offline checks for the deploy targets. No Cloudflare calls, no deploy.
// Since 2027-01-01 `business` is the default production target for the four live client sites;
// `personal` keeps only rexters; `agency` stays the new-sites-only target and refuses anything
// it cannot serve instead of half-serving it.
import {
  TARGETS, TARGET_NAMES, PRODUCTION_SITES, CFG, target, workerNameFor,
  targetSite, assertDeployable, createBindings, createScript, site, cloudflareEnv,
  deployMode, targetSites,
} from './deploylib.mjs';

let fail = 0;
const say = (ok, msg) => { console.log((ok ? 'ok   ' : 'FAIL ') + msg); if (!ok) fail++; };
const throws = (fn, re, msg) => {
  try { fn(); say(false, msg + ' (did not throw)'); }
  catch (err) { say(re.test(String(err.message)), msg + ' [' + String(err.message).slice(0, 120) + ']'); }
};

// 1. the default target is the business account that serves every live client site
say(['business', 'personal', 'agency'].every(n => TARGET_NAMES.includes(n)), 'targets.json declares business, personal and agency');
say(target().name === 'business', 'default target is business');
say(target('business').account_id === 'c430c37a5bc0fd4e33716cfb20cc8bd7', 'business account id is the live account');
say(target('personal').account_id === '1dff9fd00b30d94667191b97494a1fbe', 'personal account id unchanged');
say(target('agency').account_id === 'c430c37a5bc0fd4e33716cfb20cc8bd7', 'agency account id is the business account');

// 2. business accepts the four live sites with their existing worker names
for (const key of ['loadednacho', 'meiji', 'cove', 'canrocks']) {
  say(assertDeployable(key, 'business').worker === site(key).worker, 'business accepts ' + key);
  say(workerNameFor(site(key), 'business') === site(key).worker, 'business worker name unchanged for ' + key);
}

// 3. personal keeps only rexters, and refuses the sites that moved to business
say(assertDeployable('rexters', 'personal').worker === 'rexters-preview', 'personal accepts rexters with its worker name');
say(workerNameFor(site('rexters'), 'personal') === 'rexters-preview', 'personal worker name unchanged for rexters');
for (const key of ['loadednacho', 'meiji', 'cove', 'canrocks']) {
  throws(() => assertDeployable(key, 'personal'), /targets\.json/, 'personal refuses ' + key + ' after the move to business');
}
throws(() => assertDeployable('rexters', 'business'), /targets\.json/, 'business refuses rexters (still on personal)');

// 4. the agency target renames, so copies never collide in a log, and stays new-sites-only
say(workerNameFor(site('meiji'), 'agency') === 'meiji-loadednacho-agency', 'agency worker name carries -agency');
say(targetSite('meiji', 'agency').worker === 'meiji-loadednacho-agency', 'targetSite applies the suffix');
say(targetSite('meiji', 'agency').dir === site('meiji').dir, 'targetSite leaves the build directory alone');
throws(() => assertDeployable('meiji', 'agency'), /targets\.json/, 'agency refuses an unlisted site');

// 5. a site that declares a binding the account cannot serve is still refused, with the reason
const savedSites = TARGETS.agency.sites;
const savedBindings = CFG.meiji.bindings;
CFG.meiji.bindings = [...savedBindings, { type: 'd1', name: 'DB' }, { type: 'service', name: 'PORTAL', service: 'ln-portal' }];
TARGETS.agency.sites = ['meiji'];
throws(() => assertDeployable('meiji', 'agency'), /d1:DB.*service:PORTAL|service:PORTAL.*d1:DB/, 'agency refuses DB and PORTAL until they exist there');
CFG.meiji.bindings = savedBindings;

// 6. a site that needs neither can be scoped and accepted
TARGETS.agency.sites = ['rexters'];
say(assertDeployable('rexters', 'agency').worker === site('rexters').worker, 'agency accepts an assets-only site');
TARGETS.agency.sites = savedSites;

// 7. a first deploy cannot invent a secret, and cannot guess a database id
const meijiWithDb = { ...site('meiji'), bindings: site('meiji').bindings.map(b => b.type === 'd1' ? { ...b, database_id: 'x' } : b) };
throws(() => createBindings(meijiWithDb), /secret_text binding BREVO_API_KEY cannot be created/, 'first deploy refuses secret_text');
throws(() => createBindings({ bindings: [{ type: 'd1', name: 'DB' }] }), /needs database_id/, 'first deploy refuses a d1 binding without database_id');
say(createBindings(site('rexters')).length === 1, 'first deploy builds the assets binding for an assets-only site');

// 8. the create script carries the worker name and a compatibility date
const created = createScript(targetSite('rexters', 'agency'), { run_worker_first: true }, { workerSrc: 'export default {fetch(){}}', jwt: 'J' });
say(created.includes('rexters-preview-agency'), 'create script targets the suffixed worker name');
say(created.includes('2025-11-01'), 'create script carries a compatibility date');

// 9. credentials are named per target, never shared
const savedToken = process.env.CLOUDFLARE_API_TOKEN;
const savedAccount = process.env.CLOUDFLARE_ACCOUNT_ID;
delete process.env.CLOUDFLARE_API_TOKEN;
delete process.env.CLOUDFLARE_ACCOUNT_ID;
delete process.env.CLOUDFLARE_AGENCY_TOKEN;
delete process.env.CLOUDFLARE_AGENCY_ACCOUNT_ID;
delete process.env.CLOUDFLARE_PERSONAL_API_TOKEN;
delete process.env.CLOUDFLARE_PERSONAL_ACCOUNT_ID;
say(target('business').token_env === 'CLOUDFLARE_API_TOKEN' && target('business').account_env === 'CLOUDFLARE_ACCOUNT_ID', 'business reads the Actions secret names');
say(cloudflareEnv('business').token === '', 'business token reads CLOUDFLARE_API_TOKEN only');
say(cloudflareEnv('business').accountId === target('business').account_id, 'business account falls back to the account id in targets.json');
say(cloudflareEnv('agency').token === '', 'agency token reads CLOUDFLARE_AGENCY_TOKEN only');
say(cloudflareEnv('agency').accountId === target('agency').account_id, 'agency account falls back to the account id in targets.json');
say(target('personal').token_env === 'CLOUDFLARE_PERSONAL_API_TOKEN' && target('personal').account_env === 'CLOUDFLARE_PERSONAL_ACCOUNT_ID', 'personal uses its own env names, never the Actions ones');
say(cloudflareEnv('personal').token === '', 'personal token is not read from CLOUDFLARE_API_TOKEN');
if (savedToken !== undefined) process.env.CLOUDFLARE_API_TOKEN = savedToken;
if (savedAccount !== undefined) process.env.CLOUDFLARE_ACCOUNT_ID = savedAccount;

// 10. an unknown target is a clear error, not a silent fallback to production
throws(() => target('prod'), /unknown deploy target prod/, 'unknown target throws');

// 11. creating a script is opt-in: a missing worker on business/personal is a fault, never a blank page
say(target('business').create_on_missing === false, 'business never creates a missing script');
say(target('personal').create_on_missing === false, 'personal never creates a missing script');
say(target('agency').create_on_missing === true, 'agency may create a missing script');
throws(() => deployMode('canrocks', 'business', false), /does not create scripts/, 'business refuses a missing script');
say(deployMode('canrocks', 'business', true) === 'update', 'business updates an existing script');
throws(() => deployMode('rexters', 'personal', false), /does not create scripts/, 'personal refuses a missing script');
say(deployMode('rexters', 'personal', true) === 'update', 'personal updates an existing script');
TARGETS.agency.sites = ['rexters'];
say(deployMode('rexters', 'agency', false) === 'create', 'agency creates a missing script');
say(deployMode('rexters', 'agency', true) === 'update', 'agency updates an existing script');

// 12. the changed list is target-aware, so an unrelated merge is not a false red
say(targetSites('business').join(',') === 'loadednacho,meiji,cove,canrocks', 'business scope is the four live sites');
say(targetSites('personal').join(',') === 'rexters', 'personal scope is rexters only');
say(targetSites('agency').join(',') === 'rexters', 'agency scope is its own sites list');
TARGETS.agency.sites = savedSites;
say(targetSites('agency').length === 0, 'agency scope is empty until a site is listed');
say(PRODUCTION_SITES.join(',') === 'loadednacho,meiji,cove,canrocks,rexters', 'production site list is unchanged');

console.log(fail ? '\ntest-targets: ' + fail + ' failure(s)' : '\ntest-targets: all checks pass');
process.exit(fail ? 1 : 0);
