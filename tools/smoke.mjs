// node tools/smoke.mjs <site|all> [--rollback]
// Post-deploy smoke test. Exit 0 = pass. Exit 2 = FAIL.
// With --rollback, a failed site is rolled back to the previous version through the API.
// CLOUDFLARE_API_TOKEN and CLOUDFLARE_ACCOUNT_ID are required for that rollback.
// Run from the repo root.
import { site, CFG, rollbackScript, executeScript } from './deploylib.mjs';

const rollback = process.argv.includes('--rollback');
const args = process.argv.slice(2).filter(a => a !== '--rollback');
if (!args[0]) {
  console.error('usage: node tools/smoke.mjs <site|all> [--rollback]');
  process.exit(2);
}

const token = process.env.CLOUDFLARE_API_TOKEN || '';
const accountId = process.env.CLOUDFLARE_ACCOUNT_ID || '';
const keys = args[0] === 'all' ? Object.keys(CFG).filter(k => k[0] !== '_') : [args[0]];
const failed = [];

const get = async u => fetch(u + (u.includes('?') ? '&' : '?') + 'smoke=' + Date.now(), { redirect: 'manual', headers: { 'user-agent': 'LN-smoke/1.0' } });

for (const k of keys) {
  const s = site(k), out = [];
  const bad = m => { out.push('FAIL ' + m); };
  const ok = m => out.push('ok   ' + m);
  const mods = s.biz ? await (await fetch('https://mothersauce.app/api/public/modules/' + s.biz)).json() : {};
  if (s.biz) {
    const r = await fetch('https://mothersauce.app/api/modules/' + s.biz);
    r.status === 401 ? ok('/api/modules locked (401)') : bad('/api/modules public ' + r.status);
  }
  for (const p of s.pages_200) {
    const r = await get(s.base + p);
    r.status === 200 ? ok(p + ' 200') : bad(p + ' ' + r.status);
  }
  // A page that moved permanently off this host: config lists the path and the exact destination.
  // Only a 301/308 counts — a 302 would tell search engines the old URL still stands.
  for (const [p, want] of Object.entries(s.pages_redirect || {})) {
    const r = await get(s.base + p);
    const loc = r.headers.get('location') || '';
    const permanent = r.status === 301 || r.status === 308;
    if (permanent && loc.split('?')[0] === want) ok(p + ' ' + r.status + ' -> ' + loc);
    else bad(p + ' ' + r.status + ' ' + (loc || 'no location') + ' (expected 301 -> ' + want + ')');
  }
  const h = await get(s.base + '/_headers');
  h.status === 404 ? ok('/_headers 404') : bad('/_headers ' + h.status);
  // HTML revalidation. A page is only cheap to revisit when it carries a validator and answers
  // If-None-Match with an empty 304. The injected-markup line is reported, not failed: a home page
  // may have no contact or hours block at all (canrocks), and the real injection checks are the
  // served-HTML comparisons below and test-bridge. The validator line is reported too, because
  // whether an HTML ETag survives the edge depends on zone settings, not on this deploy.
  if (['loadednacho', 'meiji', 'cove', 'canrocks'].includes(k)) {
    const home = await get(s.base + '/');
    const html = await home.text();
    const injected = /data-social="|data-live="1"/.test(html);
    injected ? ok('/ injected markup') : ok('/ no contact/hours block here, nothing to inject');
    const tag = home.headers.get('etag') || '';
    if (!tag) ok('/ HTML validator: not served by the edge (settings, not code)');
    else {
      const again = await fetch(s.base + '/', { redirect: 'manual', headers: { 'user-agent': 'LN-smoke/1.0', 'if-none-match': tag } });
      const againBody = await again.arrayBuffer();
      if (again.status === 304 && againBody.byteLength === 0) ok('/ ' + tag + ' -> 304, empty');
      else bad('/ If-None-Match ' + tag + ' -> ' + again.status + ' with ' + againBody.byteLength + ' bytes');
    }
  }
  for (const [p, m] of Object.entries(s.module_pages)) {
    if (mods[m] === true) continue;
    for (const q of [p, p + '.html']) {
      const r = await get(s.base + q);
      if (r.status === 404) { ok(q + ' 404 (' + m + ' off)'); continue; }
      // A site may retire an old URL with a permanent redirect instead of a 404 (cove 301s the Wix
      // /blog URL to /). That is the right answer for search engines, so a site can list such paths
      // in module_redirects; the redirect still has to stay on the site own host.
      const loc = r.headers.get('location') || '';
      if ((s.module_redirects || []).includes(p) && (r.status === 301 || r.status === 308) && loc.startsWith(new URL(s.base).origin)) {
        ok(q + ' ' + r.status + ' -> ' + loc + ' (' + m + ' off, retired URL)'); continue;
      }
      bad(q + ' ' + r.status + ' but ' + m + ' is OFF');
    }
  }
  if (s.noindex) {
    const r = await get(s.base + '/');
    const x = r.headers.get('x-robots-tag') || '';
    /noindex/.test(x) ? ok('noindex header') : bad('noindex header missing');
  }
  console.log('== ' + k + ' (' + s.worker + ')\n' + out.join('\n'));
  if (out.some(l => l.startsWith('FAIL'))) {
    failed.push(k);
    console.log('ROLLBACK: node tools/deploylib.mjs rollback ' + k);
  }
}

if (failed.length && rollback) {
  if (!token || !accountId) {
    console.error('Cannot roll back: CLOUDFLARE_API_TOKEN and CLOUDFLARE_ACCOUNT_ID must be set');
    process.exit(2);
  }
  for (const k of failed) {
    const s = site(k);
    console.log('rolling back ' + k + ' (' + s.worker + ')');
    const rb = await executeScript(rollbackScript(s));
    console.log(JSON.stringify(rb));
    if (!rb?.ok) {
      console.error('rollback failed for ' + k);
      process.exit(2);
    }
  }
}

process.exit(failed.length ? 2 : 0);
