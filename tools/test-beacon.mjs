// Guards the baked Cloudflare Web Analytics tag in every client page.
//
// The versioned beacon build posts its pageview to /cdn-cgi/rum on the page's own host. Our
// Workers own every path there, so that call 404s and the site records nothing. The unversioned
// URL posts to https://cloudflareinsights.com/cdn-cgi/rum instead, which the Worker never sees.
// A pinned integrity hash cannot ride a moving URL, so both attributes stay off.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const SRC = 'https://static.cloudflareinsights.com/beacon.min.js';

// Zone token per site directory. canrocks is served on loadednacho.com, so it shares that token.
const TOKENS = {
  loadednacho: '7224d9bd101740f4aebdece8b83fc100',
  canrocks: '7224d9bd101740f4aebdece8b83fc100',
  cove: '8dfc73a62a0b45219a94e19ece9300a4',
  meiji: 'b3ee3b845cbd4dd29e31c9df1a840c3a',
};

function pages(dir) {
  const out = [];
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, entry.name);
    if (entry.isDirectory()) out.push(...pages(p));
    else if (entry.name.endsWith('.html')) out.push(p);
  }
  return out;
}

const TAG = /<script\b[^>]*cloudflareinsights[^>]*><\/script>/g;
let checked = 0;
const problems = [];

for (const [site, token] of Object.entries(TOKENS)) {
  const dir = path.join(ROOT, 'sites', site, 'public');
  for (const file of pages(dir)) {
    const rel = path.relative(ROOT, file);
    const html = fs.readFileSync(file, 'utf8');
    if (!/<\/head>/i.test(html)) {
      problems.push(rel + ': no </head>, so the tag position cannot be checked');
      continue;
    }
    const head = html.split(/<\/head>/i)[0];
    const tags = (head.match(TAG) || []);

    if (tags.length !== 1) {
      problems.push(rel + ': ' + tags.length + ' beacon tags in head (want exactly 1)');
      continue;
    }
    const tag = tags[0];
    if (!tag.includes('src="' + SRC + '"')) problems.push(rel + ': beacon src is not the unversioned URL');
    if (/\/beacon\.min\.js\//.test(tag)) problems.push(rel + ': beacon src still carries a version path');
    if (/integrity=/.test(tag)) problems.push(rel + ': beacon tag still pins an integrity hash');
    if (/crossorigin=/.test(tag)) problems.push(rel + ': beacon tag still sets crossorigin');
    const m = tag.match(/data-cf-beacon='([^']*)'/);
    if (!m) {
      problems.push(rel + ': beacon tag has no data-cf-beacon');
    } else {
      let cfg;
      try { cfg = JSON.parse(m[1]); } catch { problems.push(rel + ': data-cf-beacon is not valid JSON'); }
      if (cfg && cfg.token !== token) problems.push(rel + ': token ' + String(cfg.token).slice(0, 8) + '… is not this site\'s zone token');
    }
    checked++;
  }
}

// The feast/toc generator must build the same tag, or a rebuild reintroduces the broken one.
const tpl = fs.readFileSync(path.join(ROOT, 'sites/feast-toc-src/worker.tpl.js'), 'utf8');
assert.ok(tpl.includes("'" + SRC + "'"), 'feast/toc template uses the unversioned beacon URL');
assert.ok(!/beacon\.min\.js\/v[a-f0-9]{20,}/.test(tpl), 'feast/toc template has no versioned beacon path');
assert.ok(!/CF_BEACON_SHA|integrity=" \+/.test(tpl), 'feast/toc template no longer emits an integrity hash');
assert.match(tpl, /data-cf-beacon=\\'\{?"?token/, 'feast/toc template emits a token-only data-cf-beacon');

// A page silently dropped from the token map would otherwise go unchecked.
const EXPECTED_PAGES = 37;
if (checked !== EXPECTED_PAGES) {
  problems.push('checked ' + checked + ' pages, expected ' + EXPECTED_PAGES + ' (a site directory or page is missing)');
}

if (problems.length) {
  console.error(problems.join('\n'));
  process.exit(1);
}
console.log('beacon: ' + checked + ' pages, one unversioned token-only tag in head each');
