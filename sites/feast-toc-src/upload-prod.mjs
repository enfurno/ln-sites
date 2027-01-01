// node upload-prod.mjs <feast|tasteofchina> --operator "<name>" [--dry-run]
//
// Uploads a built bundle to the PRODUCTION worker for that client. This is the only script here
// that targets feast-loadednacho / tasteofchina-loadednacho; upload.mjs stays preview-only.
//
// Guards, all of them deliberate:
//   · the client must be one of the two names, and the operator must be given in words;
//   · dist/<brand>.js and its metadata must exist and agree;
//   · the bundle's sha256 must match the metadata (no hand edit after the build);
//   · the metadata's built_head must equal this checkout's git HEAD, so a dist built before a
//     merge is refused instead of shipped;
//   · the upload replaces non-secret bindings with the metadata list (empty: the bundle is
//     API-only) and keeps secret_text bindings (keep_bindings), then verifies SITE_SUBMIT_SECRET
//     is still live on the worker — the only binding the production bundles use;
//   · the upload always targets the business account (the workflow passes its two repo secrets)
//     and refuses if the account id does not match tools/targets.json.
// The workflow wrapper is workflow_dispatch only and also requires the client and operator.
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { requireCloudflareEnv, executeScript, useTarget, target as targetConfig } from '../../tools/deploylib.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const REPO = path.resolve(HERE, '../..');

// Client word -> the built brand and the worker that serves the live host.
const TARGETS = {
  feast: { worker: 'feast-loadednacho', host: 'feastbuffetok.com' },
  tasteofchina: { worker: 'tasteofchina-loadednacho', host: 'tasteofchinaok.com' },
};

const argv = process.argv.slice(2);
const client = argv[0];
const dryRun = argv.includes('--dry-run');
const opIndex = argv.indexOf('--operator');
const operator = (opIndex >= 0 ? argv[opIndex + 1] : process.env.OPERATOR || '').trim();

function die(msg) {
  console.error('upload-prod: ' + msg);
  process.exit(1);
}

const target = TARGETS[client];
if (!target) die('usage: node upload-prod.mjs <' + Object.keys(TARGETS).join('|') + '> --operator "<name>" [--dry-run]');
if (!operator || operator.length < 2 || operator.length > 80 || /[\r\n]/.test(operator)) {
  die('a real --operator "<name>" is required; it is recorded with the upload.');
}
if (!fs.existsSync(path.join(REPO, '.git'))) die('not a git checkout, refusing to prove the build is from a merged head');

// The production artifact, named after the production worker. build.mjs writes it without the
// preview banner; the preview artifact beside it keeps the banner.
const bundlePath = path.join(HERE, 'dist', target.worker + '.js');
const metaPath = path.join(HERE, 'dist', target.worker + '.meta.json');
if (!fs.existsSync(metaPath)) die('missing ' + path.relative(REPO, metaPath) + ' — run `node build.mjs` first');
if (!fs.existsSync(bundlePath)) die('missing ' + path.relative(REPO, bundlePath) + ' — run `node build.mjs` first');

let meta;
try { meta = JSON.parse(fs.readFileSync(metaPath, 'utf8')); }
catch (e) { die('metadata is not valid JSON: ' + e.message); }

if (meta.worker !== target.worker) die('metadata names "' + meta.worker + '" but ' + client + ' needs "' + target.worker + '"');
if (!Array.isArray(meta.bindings)) die('metadata has no bindings array; refusing to upload and drop bindings');
if (!meta.compatibility_date) die('metadata has no compatibility_date');

const code = fs.readFileSync(bundlePath, 'utf8');
if (!code.includes('export default')) die('the bundle does not look like a worker module');
if (code.includes('data-pv')) die('this bundle still carries the preview banner; refusing to ship it to ' + target.host);
if (!/--pvh:0px/.test(code)) die('this bundle does not zero --pvh; refusing to ship a 28px gap to ' + target.host);

const sha = crypto.createHash('sha256').update(code).digest('hex');
if (meta.sha256 !== sha) die('bundle sha256 ' + sha.slice(0, 12) + '… does not match metadata; rebuild instead of editing dist');

let head = '';
try { head = execFileSync('git', ['rev-parse', 'HEAD'], { cwd: REPO }).toString().trim(); }
catch (e) { die('cannot read git HEAD: ' + e.message); }
if (!meta.built_head) die('metadata has no built_head; rebuild with the current build.mjs');
if (meta.built_head !== head) {
  die('dist was built from ' + meta.built_head.slice(0, 8) + ' but this checkout is ' + head.slice(0, 8) + '; rebuild from the merged head');
}

const summary = {
  ok: true,
  dryRun,
  client,
  operator,
  worker: target.worker,
  host: target.host,
  bytes: Buffer.byteLength(code),
  built_head: head,
  bindings: meta.bindings.map(b => b.type + ':' + b.name),
  keep_bindings: ['secret_text'],
};

if (dryRun) {
  console.log(JSON.stringify(summary));
  process.exit(0);
}

try {
  useTarget('business');
  const env = requireCloudflareEnv('business');
  const wantAccount = targetConfig('business').account_id;
  if (env.accountId !== wantAccount) die('CLOUDFLARE_ACCOUNT_ID is ' + env.accountId + ' but production uploads must target the business account ' + wantAccount);
} catch (e) { die(e.message + ' — the workflow passes the business repository secrets'); }

const script = `async () => {
  const NAME = ${JSON.stringify(target.worker)};
  const SITE_SECRET_BINDING = 'secret_text:SITE_SUBMIT_SECRET';
  const META = ${JSON.stringify({ main_module: 'worker.js', compatibility_date: meta.compatibility_date, bindings: meta.bindings, keep_bindings: ['secret_text'] })};
  const CODE = ${JSON.stringify(code)};
  const b = 'P' + Date.now();
  const body = ['--' + b, 'Content-Disposition: form-data; name="metadata"', 'Content-Type: application/json', '', JSON.stringify(META),
    '--' + b, 'Content-Disposition: form-data; name="worker.js"; filename="worker.js"', 'Content-Type: application/javascript+module', '', CODE,
    '--' + b + '--', ''].join('\\r\\n');
  const put = await cloudflare.request({ method: 'PUT', path: '/accounts/' + accountId + '/workers/scripts/' + NAME, body, contentType: 'multipart/form-data; boundary=' + b, rawBody: true });
  if (put.success === false) return { ok: false, name: NAME, put };
  const st = (await cloudflare.request({ method: 'GET', path: '/accounts/' + accountId + '/workers/scripts/' + NAME + '/settings' })).result;
  const live = (st.bindings || []).map(x => x.type + ':' + x.name);
  const want = META.bindings.map(x => x.type + ':' + x.name).concat([SITE_SECRET_BINDING]);
  const missing = want.filter(w => !live.includes(w));
  return { ok: true, name: NAME, id: put.result && put.result.id, missing_bindings: missing, live_bindings: live, compatibility_date: st.compatibility_date };
}`;

let out;
try { out = await executeScript(script); }
catch (e) { die('upload failed for ' + target.worker + ': ' + e.message); }

if (!out || out.ok !== true) die('Cloudflare did not confirm the upload for ' + target.worker + ': ' + JSON.stringify(out));
if (out.missing_bindings && out.missing_bindings.length) {
  die('uploaded, but these bindings are not live on ' + target.worker + ': ' + out.missing_bindings.join(', ') + ' — check it before telling anyone it is done');
}

console.log(JSON.stringify({
  ...summary,
  dryRun: false,
  worker: out.name || target.worker,
  scriptId: out.id || null,
  live_bindings: out.live_bindings || null,
  compatibility_date: out.compatibility_date || null,
}));
