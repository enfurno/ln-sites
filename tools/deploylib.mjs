// Shared deploy logic. Run from the repo root:
//   node tools/deploylib.mjs dry-run
//   node tools/deploylib.mjs deploy <loadednacho|meiji|cove|canrocks>
//   node tools/deploylib.mjs rollback <site>
//   node tools/deploylib.mjs changed <before-sha> <sha>
// Credentials come only from the environment. This file never shells out to wrangler.
import fs from 'fs';
import path from 'path';
import { spawnSync } from 'child_process';
import { fileURLToPath, pathToFileURL } from 'url';
import { injectWorker } from './bridge.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));
export const ROOT = path.resolve(HERE, '..');
export const PRODUCTION_SITES = ['loadednacho', 'meiji', 'cove', 'canrocks', 'rexters'];
// These trees are never deployed, even if a commit touches them.
export const EXCLUDED_PREFIXES = ['sites/feast/', 'sites/toc/', 'sites/feast-toc-src/', 'shared/'];

export const CFG = JSON.parse(fs.readFileSync(path.join(HERE, 'sites.config.json'), 'utf8'));

// Deploy targets: the same site code can go to more than one Cloudflare account, because a
// Workers route binds only zones that live in the account owning the script. `personal` is the
// default and behaves exactly as before; `agency` is the business account for NEW sites.
export const TARGETS = JSON.parse(fs.readFileSync(path.join(HERE, 'targets.json'), 'utf8'));
export const TARGET_NAMES = Object.keys(TARGETS).filter(k => k[0] !== '_');
let CURRENT_TARGET = 'personal';

export function target(name = CURRENT_TARGET) {
  const t = TARGETS[name];
  if (!t || name[0] === '_') {
    throw new Error('unknown deploy target ' + name + ' (known: ' + TARGET_NAMES.join(', ') + '); add it to tools/targets.json');
  }
  return { name, ...t };
}

export function useTarget(name) {
  target(name);
  CURRENT_TARGET = name;
  return CURRENT_TARGET;
}

export function currentTarget() {
  return CURRENT_TARGET;
}

export function cloudflareEnv(targetName = CURRENT_TARGET) {
  const t = target(targetName);
  return {
    token: process.env[t.token_env] || '',
    accountId: process.env[t.account_env] || t.account_id || '',
  };
}

export function requireCloudflareEnv(targetName = CURRENT_TARGET) {
  const t = target(targetName);
  const { token, accountId } = cloudflareEnv(targetName);
  if (!token) throw new Error(t.token_env + ' is not set (target ' + t.name + ')');
  if (!accountId) throw new Error((t.account_env || 'account id') + ' is not set (target ' + t.name + ')');
  if (!/^[a-f0-9]{32}$/i.test(accountId)) throw new Error((t.account_env || 'account id') + ' is not a 32-character hex account id');
  return { token, accountId };
}

// Worker names are account-scoped, so the same name may exist in both accounts. A suffix keeps
// the two copies apart in dashboards, logs and reports.
export function workerNameFor(s, targetName = CURRENT_TARGET) {
  return s.worker + (target(targetName).worker_suffix || '');
}

export function targetSite(key, targetName = CURRENT_TARGET) {
  const s = site(key);
  return { ...s, worker: workerNameFor(s, targetName) };
}

export function absPath(p) {
  if (!p) return p;
  return path.isAbsolute(p) ? p : path.join(ROOT, p);
}

export function assertRepoPath(p, label) {
  if (!p || path.isAbsolute(p) || p.startsWith('/') || p.split(/[/\\]/).includes('..')) {
    throw new Error(label + ' must be a relative path inside the repo, got ' + p);
  }
}

export const siteByWorker = w => Object.entries(CFG).find(([k, v]) => k[0] !== '_' && v.worker === w)?.[0];

export function site(key) {
  const k = CFG[key] ? key : siteByWorker(key);
  if (!k || k[0] === '_') throw new Error('unknown site ' + key + ' (add it to tools/sites.config.json)');
  const s = { key: k, ...CFG[k] };
  assertRepoPath(s.dir, k + '.dir');
  assertRepoPath(s.worker_src, k + '.worker_src');
  return s;
}

export function configKeys() {
  return Object.keys(CFG).filter(k => k[0] !== '_');
}

// Pre-deploy check: refuses if run_worker_first or required bindings are missing from config.
export function precheck(s, meta) {
  const err = [];
  if (s.assets?.run_worker_first !== true) err.push('config: run_worker_first must be true');
  // ASSETS is always required. PORTAL is required only when the worker actually
  // talks to the portal service, so a site that never does (rexters) does not get
  // a service binding it has no use for.
  const required = ['ASSETS'];
  try { if (/env\.PORTAL\b/.test(fs.readFileSync(absPath(s.worker_src), 'utf8'))) required.push('PORTAL'); } catch { required.push('PORTAL'); }
  for (const b of required) if (!s.bindings.some(x => x.name === b)) err.push('config: required binding ' + b + ' missing');
  const portal = s.bindings.find(x => x.name === 'PORTAL');
  if (portal && portal.service !== 'ln-portal') err.push('config: PORTAL service must be ln-portal');
  if (meta) {
    if (meta.assets?.config?.run_worker_first !== true) err.push('script: assets.config.run_worker_first is not true');
    for (const k of ['html_handling', 'not_found_handling']) if (meta.assets?.config?.[k] !== s.assets[k]) err.push('script: assets.config.' + k + ' differs from config');
  }
  return err;
}

export function assetsConfig(s, dir) {
  const cfg = { ...s.assets };
  const base = dir || absPath(s.dir);
  const hp = path.join(base, s.headers_file || '_headers');
  if (fs.existsSync(hp)) cfg._headers = fs.readFileSync(hp, 'utf8');
  const rp = path.join(base, '_redirects');
  if (fs.existsSync(rp)) cfg._redirects = fs.readFileSync(rp, 'utf8');
  return cfg;
}

// Cloudflare REST API. Matches the old cloudflare.request({ method, path, body, contentType, rawBody }) shape.
export async function cfRequest({ method, path: apiPath, body, contentType, rawBody }) {
  const { token } = requireCloudflareEnv(CURRENT_TARGET);
  const url = 'https://api.cloudflare.com/client/v4' + apiPath;
  const headers = { Authorization: 'Bearer ' + token };
  let payload;
  if (body != null) {
    if (rawBody) {
      payload = body;
      headers['Content-Type'] = contentType;
    } else {
      payload = JSON.stringify(body);
      headers['Content-Type'] = 'application/json';
    }
  }
  const res = await fetch(url, { method, headers, body: payload });
  const text = await res.text();
  const ct = res.headers.get('content-type') || '';
  if (apiPath.endsWith('/content/v2') || ct.includes('multipart/form-data')) {
    if (!res.ok) throw new Error('CF ' + method + ' ' + apiPath + ' ' + res.status + ': ' + text.slice(0, 500));
    return text;
  }
  let json;
  try { json = text ? JSON.parse(text) : {}; }
  catch { throw new Error('CF ' + method + ' ' + apiPath + ' ' + res.status + ': response was not JSON'); }
  if (!res.ok || json.success === false) {
    const msg = JSON.stringify(json.errors || json).slice(0, 800);
    throw new Error('CF ' + method + ' ' + apiPath + ' ' + res.status + ': ' + msg);
  }
  return json;
}

// Run a generated deploy script with accountId and cloudflare.request in scope. No wrangler.
export async function executeScript(src) {
  const { accountId } = requireCloudflareEnv(CURRENT_TARGET);
  const cloudflare = { request: opts => cfRequest(opts) };
  const fn = new Function('accountId', 'cloudflare', 'return (' + src + ');');
  return await fn(accountId, cloudflare)();
}

// The execute() script. Pre-flight against LIVE settings, PUT, post-verify, auto-rollback to the previous version on a failed post-verify.
export function s2Script(s, cfg, { workerSrc, jwt } = {}) {
  const req = s.bindings.map(b => ({ type: b.type, name: b.name }));
  // A site can allow specific bindings to be ADDED on deploy, for a one-time move to
  // asset routing where the live worker predates it. Anything not listed still refuses.
  const allowAdd = s.allow_add_bindings || [];
  const jwtJs = JSON.stringify(jwt || '__JWT__');
  const workerJs = workerSrc ? JSON.stringify(workerSrc) : 'null';
  return `async () => { const A='/accounts/'+accountId, NAME=${JSON.stringify(s.worker)}, REQ=${JSON.stringify(req)}, ALLOW=${JSON.stringify(allowAdd)}, CRONS=${JSON.stringify(s.crons || [])}, CFG=${JSON.stringify(cfg)};
if(CFG.run_worker_first!==true) return {ok:false,refused:'run_worker_first missing'};
const st=(await cloudflare.request({method:'GET',path:A+'/workers/scripts/'+NAME+'/settings'})).result;
const live=st.bindings.map(b=>b.type+':'+b.name), miss=REQ.filter(r=>!live.includes(r.type+':'+r.name)&&!ALLOW.includes(r.type+':'+r.name));
if(miss.length) return {ok:false,refused:'live worker is missing required bindings',missing:miss};
const prev=((await cloudflare.request({method:'GET',path:A+'/workers/scripts/'+NAME+'/deployments'})).result.deployments[0]||{}).versions;
const sc0=((await cloudflare.request({method:'GET',path:A+'/workers/scripts/'+NAME+'/schedules'})).result.schedules||[]).map(x=>x.cron);
let worker=${workerJs};
if(!worker){const c=await cloudflare.request({method:'GET',path:A+'/workers/scripts/'+NAME+'/content/v2'});const raw=typeof c==='string'?c:c.result;const i=raw.indexOf('\\r\\n\\r\\n');const bnd=raw.slice(0,raw.indexOf('\\r\\n'));worker=raw.slice(i+4,raw.lastIndexOf('\\r\\n'+bnd))}
const add=REQ.filter(r=>ALLOW.includes(r.type+':'+r.name)&&!live.includes(r.type+':'+r.name)).map(r=>({type:r.type,name:r.name}));
const bindings=st.bindings.filter(b=>b.type!=='secret_text').map(b=>b.type==='d1'?{type:'d1',name:b.name,id:b.id||b.database_id}:b.type==='assets'?{type:'assets',name:b.name}:b).concat(add);
const meta={main_module:'worker.js',compatibility_date:st.compatibility_date,keep_bindings:['secret_text'],assets:{jwt:${jwtJs},config:CFG},bindings,observability:{enabled:true,head_sampling_rate:1,logs:{enabled:true,head_sampling_rate:1,persist:true,invocation_logs:true}}};
const b='----F'+Date.now();const body=['--'+b,'Content-Disposition: form-data; name="metadata"','Content-Type: application/json','',JSON.stringify(meta),'--'+b,'Content-Disposition: form-data; name="worker.js"; filename="worker.js"','Content-Type: application/javascript+module','',worker,'--'+b+'--',''].join('\\r\\n');
const up=await cloudflare.request({method:'PUT',path:A+'/workers/scripts/'+NAME,body,contentType:'multipart/form-data; boundary='+b,rawBody:true});
const vkey=v=>(v||[]).map(x=>String(x&&x.version_id||x)).sort();
const restore=async()=>{const out={version:null,schedules:null,versionOk:false,schedulesOk:false,errors:[]};
 try{ if(prev){ await cloudflare.request({method:'POST',path:A+'/workers/scripts/'+NAME+'/deployments',body:{strategy:'percentage',versions:prev}}); } const d=((await cloudflare.request({method:'GET',path:A+'/workers/scripts/'+NAME+'/deployments'})).result.deployments[0]||{}).versions||[]; out.version=d; out.versionOk=JSON.stringify(vkey(d))===JSON.stringify(vkey(prev)); }catch(e){ out.errors.push('version: '+String(e&&e.message||e).slice(0,160)); }
 try{ await cloudflare.request({method:'PUT',path:A+'/workers/scripts/'+NAME+'/schedules',body:sc0.map(cron=>({cron}))}); const sc=((await cloudflare.request({method:'GET',path:A+'/workers/scripts/'+NAME+'/schedules'})).result.schedules||[]).map(x=>x.cron); out.schedules=sc; out.schedulesOk=JSON.stringify(sc.slice().sort())===JSON.stringify(sc0.slice().sort()); }catch(e){ out.errors.push('schedules: '+String(e&&e.message||e).slice(0,160)); }
 return out;};
let failure=null;
try{
 await cloudflare.request({method:'PUT',path:A+'/workers/scripts/'+NAME+'/schedules',body:CRONS.map(cron=>({cron}))});
 const st2=(await cloudflare.request({method:'GET',path:A+'/workers/scripts/'+NAME+'/settings'})).result, live2=st2.bindings.map(x=>x.type+':'+x.name), miss2=REQ.filter(r=>!live2.includes(r.type+':'+r.name));
 const sc=((await cloudflare.request({method:'GET',path:A+'/workers/scripts/'+NAME+'/schedules'})).result.schedules||[]).map(x=>x.cron), cm=CRONS.filter(c=>!sc.includes(c)), cx=sc.filter(c=>!CRONS.includes(c));
 if(miss2.length||cm.length||cx.length) failure={missing:miss2,missingCrons:cm,extraCrons:cx};
}catch(e){ failure={error:String(e&&e.message||e).slice(0,300)}; }
if(failure){ const restored=await restore(); return {ok:false,rolledBack:prev?prev:'no previous version',restored,...failure}; }
return {ok:up.success,prev,run_worker_first:CFG.run_worker_first,next:'node tools/smoke.mjs '+${JSON.stringify(s.key)}}; }`;
}

// Does the script exist in this account? A brand-new site has no live worker at all, so the
// normal path (read live settings, keep bindings) cannot run; a 404 is the only answer that
// means "create it", and every other error must still stop the deploy.
export async function scriptExists(s) {
  const { accountId } = requireCloudflareEnv(CURRENT_TARGET);
  try {
    await cfRequest({ method: 'GET', path: '/accounts/' + accountId + '/workers/scripts/' + s.worker + '/settings' });
    return true;
  } catch (err) {
    if (/\b404\b/.test(String(err && err.message))) return false;
    throw err;
  }
}

// Create or update? Creating is opt-in per target: on the personal account a missing script is a
// fault (wrong name, deleted worker, wrong account) and must stop the deploy, exactly as the old
// 404 from the settings read did. Only a target that says create_on_missing may create, which is
// the business account, where a new site legitimately has no live script yet.
export function deployMode(key, targetName = CURRENT_TARGET, exists = true) {
  const t = target(targetName);
  assertDeployable(key, t.name);
  if (exists) return 'update';
  if (!t.create_on_missing) {
    throw new Error('refusing to deploy ' + key + ' to target ' + t.name + ': no script named ' + workerNameFor(site(key), t.name) + ' exists there, and this target does not create scripts (create_on_missing is false). Check the worker name and the account.');
  }
  return 'create';
}

// Bindings for a script that does not exist yet. Values must come from the config, never from a
// dashboard: d1 needs database_id, r2 needs bucket_name, plain_text needs text. A secret_text
// binding is refused because secrets are uploaded separately and a missing one would look fine
// here and fail at the first request.
export function createBindings(s) {
  const out = [];
  for (const b of s.bindings) {
    if (b.type === 'assets') out.push({ type: 'assets', name: b.name });
    else if (b.type === 'd1') {
      if (!b.database_id) throw new Error('config: d1 binding ' + b.name + ' needs database_id for a first deploy to target ' + CURRENT_TARGET);
      out.push({ type: 'd1', name: b.name, id: b.database_id });
    } else if (b.type === 'service') out.push({ type: 'service', name: b.name, service: b.service });
    else if (b.type === 'r2_bucket') {
      if (!b.bucket_name) throw new Error('config: r2_bucket binding ' + b.name + ' needs bucket_name for a first deploy');
      out.push({ type: 'r2_bucket', name: b.name, bucket_name: b.bucket_name });
    } else if (b.type === 'plain_text') out.push({ type: 'plain_text', name: b.name, text: b.text || '' });
    else if (b.type === 'secret_text') throw new Error('config: secret_text binding ' + b.name + ' cannot be created by a first deploy; deploy, then set the secret');
    else throw new Error('config: binding type ' + b.type + ' is not supported by a first deploy');
  }
  return out;
}

export function createScript(s, cfg, { workerSrc, jwt, compatibilityDate } = {}) {
  const bindings = createBindings(s);
  const compat = compatibilityDate || s.compatibility_date || '2025-11-01';
  const jwtJs = JSON.stringify(jwt || '__JWT__');
  const workerJs = JSON.stringify(workerSrc || '');
  const crons = JSON.stringify(s.crons || []);
  return `async () => { const A='/accounts/'+accountId, NAME=${JSON.stringify(s.worker)}, CFG=${JSON.stringify(cfg)}, BINDINGS=${JSON.stringify(bindings)}, CRONS=${crons};
if(CFG.run_worker_first!==true) return {ok:false,refused:'run_worker_first missing'};
const meta={main_module:'worker.js',compatibility_date:${JSON.stringify(compat)},assets:{jwt:${jwtJs},config:CFG},bindings:BINDINGS,observability:{enabled:true,head_sampling_rate:1,logs:{enabled:true,head_sampling_rate:1,persist:true,invocation_logs:true}}};
const b='----F'+Date.now();const body=['--'+b,'Content-Disposition: form-data; name="metadata"','Content-Type: application/json','',JSON.stringify(meta),'--'+b,'Content-Disposition: form-data; name="worker.js"; filename="worker.js"','Content-Type: application/javascript+module','',${workerJs},'--'+b+'--',''].join('\r\n');
const up=await cloudflare.request({method:'PUT',path:A+'/workers/scripts/'+NAME,body,contentType:'multipart/form-data; boundary='+b,rawBody:true});
if(CRONS.length) await cloudflare.request({method:'PUT',path:A+'/workers/scripts/'+NAME+'/schedules',body:CRONS.map(cron=>({cron}))});
const st=await cloudflare.request({method:'GET',path:A+'/workers/scripts/'+NAME+'/settings'});
const live=st.result.bindings.map(x=>x.type+':'+x.name), want=BINDINGS.map(x=>x.type+':'+x.name), miss=want.filter(x=>!live.includes(x));
return {ok:up.success,created:true,run_worker_first:CFG.run_worker_first,bindings:live,missing:miss}; }`;
}

// Rollback: redeploy the version that was live before the newest deployment.
export function rollbackScript(s) {
  return `async () => { const A='/accounts/'+accountId, NAME=${JSON.stringify(s.worker)}; const d=(await cloudflare.request({method:'GET',path:A+'/workers/scripts/'+NAME+'/deployments'})).result.deployments; if(d.length<2) return {ok:false,error:'no previous deployment'}; const r=await cloudflare.request({method:'POST',path:A+'/workers/scripts/'+NAME+'/deployments',body:{strategy:'percentage',versions:d[1].versions}}); return {ok:r.success,rolledBackTo:d[1].versions}; }`;
}

export function sitesFromPaths(paths) {
  const hit = new Set();
  for (const raw of paths) {
    if (!raw) continue;
    const norm = String(raw).replaceAll('\\', '/');
    if (EXCLUDED_PREFIXES.some(p => norm === p.slice(0, -1) || norm.startsWith(p))) continue;
    for (const name of PRODUCTION_SITES) {
      const prefix = 'sites/' + name + '/';
      if (norm === 'sites/' + name || norm.startsWith(prefix)) hit.add(name);
    }
  }
  return PRODUCTION_SITES.filter(n => hit.has(n));
}

// Sites this target may deploy: production sites, narrowed by the target's own sites list.
export function targetSites(targetName = CURRENT_TARGET) {
  const t = target(targetName);
  return Array.isArray(t.sites) ? PRODUCTION_SITES.filter(n => t.sites.includes(n)) : PRODUCTION_SITES.slice();
}

export function changedProductionSites(before, sha) {
  if (!before || !sha || /^0+$/.test(before)) return [];
  const out = spawnSync('git', ['diff', '--name-status', '-M', before, sha], { cwd: ROOT, encoding: 'utf8' });
  if (out.status !== 0) throw new Error((out.stderr || 'git diff failed').trim());
  const paths = [];
  for (const line of out.stdout.split('\n')) {
    if (!line.trim()) continue;
    const parts = line.split('\t');
    paths.push(...parts.slice(1));
  }
  return sitesFromPaths(paths);
}

function refuseUnlessProduction(key) {
  if (!PRODUCTION_SITES.includes(key)) {
    throw new Error('refusing to deploy ' + key + '. Production sites are ' + PRODUCTION_SITES.join(', ') + '. sites/feast, sites/toc, sites/feast-toc-src, and shared/* are excluded.');
  }
}

// A target may limit itself to named sites and refuse sites whose bindings do not exist there.
// Refusing is the point: a deploy that drops DB or PORTAL serves a page whose forms and hours
// calls fail, which is worse than not deploying.
export function assertDeployable(key, targetName = CURRENT_TARGET) {
  refuseUnlessProduction(key);
  const t = target(targetName);
  if (Array.isArray(t.sites) && !t.sites.includes(key)) {
    throw new Error('refusing to deploy ' + key + ' to target ' + t.name + ': its sites list is [' + t.sites.join(', ') + ']; add the site to tools/targets.json when the account can serve it');
  }
  const s = site(key);
  const blocked = t.blocked_bindings || {};
  const hits = s.bindings.map(b => b.type + ':' + b.name).filter(id => blocked[id]);
  if (hits.length) {
    throw new Error('refusing to deploy ' + key + ' to target ' + t.name + ': ' + hits.map(id => id + ' (' + blocked[id] + ')').join('; '));
  }
  return s;
}

async function buildOne(key, targetName = CURRENT_TARGET) {
  const { writeArtifacts } = await import('./mkdeploy2.mjs');
  const s = targetSite(key, targetName);
  // The bridge block is generated at deploy; tools/bridge.mjs --check keeps the repo copy in sync.
  const workerSrc = injectWorker(fs.readFileSync(absPath(s.worker_src), 'utf8'));
  const built = writeArtifacts({ siteObj: s, workerSrc });
  if (!built.ok) {
    throw new Error('REFUSING TO BUILD DEPLOY for ' + key + ':\n - ' + built.bad.join('\n - '));
  }
  return { s, workerSrc, built };
}

async function dryRun() {
  const t = target();
  console.log('dry run only; no Cloudflare API calls and no deploy (target ' + t.name + ')');
  const { token, accountId } = cloudflareEnv(t.name);
  console.log('cloudflare env: token ' + (token ? 'set' : 'missing') + ', account ' + (accountId ? 'set' : 'missing'));
  let failed = 0;
  for (const key of configKeys()) {
    try {
      const { built } = await buildOne(key, t.name);
      console.log('ok   ' + key + ' (' + built.workerName + ') assets ' + built.count + (built.skipped.length ? ' skipped ' + built.skipped.length : ''));
    } catch (err) {
      failed++;
      console.error('FAIL ' + key + ': ' + err.message);
    }
  }
  if (failed) process.exit(2);
}

async function deploy(key) {
  const t = target();
  assertDeployable(key, t.name);
  const { built, workerSrc } = await buildOne(key, t.name);
  const s = targetSite(key, t.name);
  requireCloudflareEnv(t.name);
  const exists = await scriptExists(s);
  const mode = deployMode(key, t.name, exists);
  console.log('pre-check ok for ' + key + ' (' + s.worker + ', target ' + t.name + '); ' + (mode === 'create' ? 'creating the script for the first time' : 'deploying with existing bindings and run_worker_first'));
  const session = await executeScript(built.s1);
  if (!session?.jwt) throw new Error('asset upload session did not return a jwt');
  const { uploadAssets } = await import('./up2.mjs');
  const jwt = await uploadAssets(absPath(s.dir), session);
  const nb = session.buckets?.length || 0;
  console.log('assets uploaded (' + nb + ' bucket' + (nb === 1 ? '' : 's') + ')' + (nb ? '' : ' - every hash was already present, so nothing needed sending; this is normal for a worker-only change'));
  let result;
  try {
    result = mode === 'create'
      ? await executeScript(createScript(s, built.cfg, { workerSrc, jwt }))
      : await executeScript(s2Script(s, built.cfg, { workerSrc, jwt }));
  } catch (err) {
    console.error('deploy request failed: ' + err.message);
    console.error('No automatic rollback: a failed PUT does not by itself mean a new version went live. Check deployments before rolling back.');
    process.exit(2);
  }
  console.log(JSON.stringify({ ...result, prev: result?.prev ? '[versions]' : result?.prev }));
  if (!result?.ok) process.exit(2);
  if (result.missing && result.missing.length) {
    console.error('BINDINGS MISSING AFTER DEPLOY: ' + result.missing.join(', '));
    process.exit(2);
  }
  if (t.skip_live_checks) {
    // The site's own hostname may not exist yet (a new zone), so the live checks cannot run.
    // The workers.dev address is the proof until the route and certificate are in place.
    console.log('target ' + t.name + ' skips freshness and smoke: check https://' + s.worker + '.' + (t.workers_dev_subdomain || '<account-subdomain>') + '.workers.dev/ by hand until the zone and route exist');
    return;
  }
  // A deploy that cannot tell "nothing to upload" from "uploaded nothing" is the whole failure mode
  // this guards: the API answers ok:true either way, so read one static file back and compare it.
  try { const { assertFresh } = await import('./freshness.mjs'); await assertFresh(s); }
  catch (err) { console.error('FRESHNESS FAILED: ' + err.message); process.exit(2); }
  const smoke = spawnSync(process.execPath, [path.join(HERE, 'smoke.mjs'), key, '--rollback'], {
    cwd: ROOT,
    stdio: 'inherit',
    env: process.env,
  });
  process.exit(smoke.status == null ? 1 : smoke.status);
}

async function rollback(key) {
  const t = target();
  assertDeployable(key, t.name);
  requireCloudflareEnv(t.name);
  const s = targetSite(key, t.name);
  const result = await executeScript(rollbackScript(s));
  console.log(JSON.stringify(result));
  if (!result?.ok) process.exit(2);
}

function isDirectRun() {
  const entry = process.argv[1];
  if (!entry) return false;
  return import.meta.url === pathToFileURL(path.resolve(entry)).href;
}

if (isDirectRun()) {
  // --target <name> anywhere in the arguments selects the deploy target; the default is personal.
  const argv = process.argv.slice(2);
  const ti = argv.indexOf('--target');
  if (ti >= 0) {
    if (!argv[ti + 1]) { console.error('--target needs a name'); process.exit(2); }
    try { useTarget(argv[ti + 1]); } catch (err) { console.error(err.message); process.exit(2); }
    argv.splice(ti, 2);
  }
  const cmd = argv[0];
  const arg = argv[1];
  const run = async () => {
    if (cmd === 'dry-run') await dryRun();
    else if (cmd === 'deploy') await deploy(arg);
    else if (cmd === 'rollback') await rollback(arg);
    else if (cmd === 'changed') {
      // Target-aware: a merge that touches only personal-account sites must print nothing here,
      // so the agency workflow does not fail on a site it is not allowed to deploy.
      const allowed = new Set(targetSites());
      for (const name of changedProductionSites(arg, argv[2])) if (allowed.has(name)) console.log(name);
    } else if (cmd === 'scope') {
      for (const name of targetSites()) console.log(name);
    } else {
      console.error('usage: node tools/deploylib.mjs [--target personal|agency] dry-run | deploy <site> | rollback <site> | changed <before> <sha> | scope');
      process.exit(2);
    }
  };
  run().catch(err => {
    console.error(err && err.message ? err.message : err);
    process.exit(2);
  });
}
