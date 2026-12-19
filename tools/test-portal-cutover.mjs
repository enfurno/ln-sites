// Guards the client-site portal cutover: no production site worker or browser asset may still reach
// the personal ln-portal service binding, personal D1 or the old portal.loadednacho.com host.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

const WORKERS = [
  'sites/loadednacho/worker.js',
  'sites/meiji/worker.js',
  'sites/cove/worker.js',
  'sites/canrocks/worker.js',
];
const BAD_CODE = [
  [/\.PORTAL\b/, 'PORTAL binding access'],
  [/\.DB\b/, 'personal D1 DB access'],
  [/https:\/\/ln-portal\//, 'personal ln-portal URL'],
];
// Generated shared blocks are verified separately below; assertions about handlers read the code
// that remains, so a handler that stops calling the HTTPS helper cannot pass on the block's URL.
const stripBlocks = src => src
  .replace(/\/\* LN-SUBMIT:START[\s\S]*?LN-SUBMIT:END\s*\*\//, '')
  .replace(/\/\* LN-BRIDGE:START[\s\S]*?LN-BRIDGE:END\s*\*\//, '');

for (const rel of WORKERS) {
  const src = fs.readFileSync(path.join(ROOT, rel), 'utf8');
  for (const [re, what] of BAD_CODE) assert.ok(!re.test(src), rel + ' still has ' + what);
  const code = stripBlocks(src);
  assert.ok(code.includes('lnEventsHit('), rel + ' hit handler calls the HTTPS beacon helper');
  if (rel !== 'sites/loadednacho/worker.js') assert.ok(code.includes('/api/public/modules/'), rel + ' module gate reads the public modules route');
}
// Feast and Taste of China (one generator template for both production workers).
{
  const rel = 'sites/feast-toc-src/worker.tpl.js';
  const src = fs.readFileSync(path.join(ROOT, rel), 'utf8');
  for (const [re, what] of BAD_CODE) assert.ok(!re.test(src), rel + ' still has ' + what);
  const code = stripBlocks(src);
  assert.ok(code.includes('lnEventsPost('), rel + ' catering handler calls the HTTPS events helper');
  assert.ok(code.includes('/api/public/modules/'), rel + ' reads the public modules route');
  assert.ok(!src.includes('/internal/catering'), rel + ' old catering hook removed');
}

// Browser assets and pages under the four deployed sites must not point at the old portal host.
function walk(dir, out = []) {
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, e.name);
    if (e.isDirectory()) walk(full, out);
    else if (/\.(html|js|json|xml|css)$/.test(e.name)) out.push(full);
  }
  return out;
}
let scanned = 0;
for (const site of ['loadednacho', 'meiji', 'cove', 'canrocks']) {
  const pub = path.join(ROOT, 'sites', site, 'public');
  if (!fs.existsSync(pub)) continue;
  for (const f of walk(pub)) {
    const s = fs.readFileSync(f, 'utf8');
    scanned++;
    assert.ok(!s.includes('portal.loadednacho.com'), path.relative(ROOT, f) + ' still points at portal.loadednacho.com');
  }
}
for (const rel of WORKERS) {
  const s = fs.readFileSync(path.join(ROOT, rel), 'utf8');
  assert.ok(!s.includes('portal.loadednacho.com'), rel + ' CSP or code still names portal.loadednacho.com');
}

// The shared sources carry the HTTPS portal client and the feature guards stay green in precheck.
const client = fs.readFileSync(path.join(ROOT, 'shared/ln-submit/client.js'), 'utf8');
for (const fn of ['lnPortalGet', 'lnEventsHit', 'lnEventsPost', 'lnEventsSlots']) assert.ok(client.includes('function ' + fn), 'shared client missing ' + fn);
const bridge = fs.readFileSync(path.join(ROOT, 'shared/ln-bridge/hours.js'), 'utf8');
assert.ok(!/env\.PORTAL|ln-portal\//.test(bridge), 'shared bridge still uses the personal portal');

console.log('portal cutover guard ok: ' + WORKERS.length + ' workers and ' + scanned + ' site assets carry no personal portal/D1 calls');
