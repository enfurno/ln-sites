// Guards the launch rule: a site that collects personal data through a form cannot go live
// (be indexable) unless its footer links a Privacy Policy on every page and /privacy exists.
//
// Preview sites whose pages all carry noindex (for example canrocks) are skipped, because they
// are not launched. Once a page is indexable, the rule applies to that site.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

function walk(dir) {
  const out = [];
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) out.push(...walk(p));
    else if (e.name.endsWith('.html')) out.push(p);
  }
  return out;
}

const isNoindex = html => /<meta[^>]*\bname\s*=\s*["']robots["'][^>]*\bcontent\s*=\s*["'][^"']*noindex/i.test(html);
const hasForm = html => /<form\b/i.test(html);
const hasFooterPrivacy = html => {
  const m = html.match(/<footer\b[\s\S]*?<\/footer>/i);
  return !!m && /href\s*=\s*["']\/privacy(?:\/|["'?#])/i.test(m[0]);
};

const sitesDir = path.join(ROOT, 'sites');
const problems = [];
let checkedSites = 0;
let checkedPages = 0;

for (const site of fs.readdirSync(sitesDir, { withFileTypes: true }).filter(e => e.isDirectory()).map(e => e.name)) {
  const pub = path.join(sitesDir, site, 'public');
  if (!fs.existsSync(pub)) continue;
  const files = walk(pub);
  const pages = files.map(f => ({ f, rel: path.relative(ROOT, f), html: fs.readFileSync(f, 'utf8') }));
  const indexable = pages.filter(p => !isNoindex(p.html));
  if (!indexable.length) continue; // preview site, not launched

  const formPages = pages.filter(p => hasForm(p.html));
  if (!formPages.length) continue; // no personal-data form on this site

  checkedSites++;
  const privacyFile = path.join(pub, 'privacy.html');
  if (!fs.existsSync(privacyFile)) {
    problems.push(`${site}: collects data in ${formPages.map(p => path.relative(pub, p.f)).join(', ')} but has no public/privacy.html`);
  } else {
    const privacy = fs.readFileSync(privacyFile, 'utf8');
    if (!/Effective date:\s*[A-Z][a-z]+ \d{1,2}, \d{4}/.test(privacy)) problems.push(`${site}: privacy.html has no readable effective date`);
    if (!/Loaded Nacho,\s*LLC/.test(privacy)) problems.push(`${site}: privacy.html does not name the operating entity Loaded Nacho, LLC`);
    if (!/mailto:[^"']+/.test(privacy)) problems.push(`${site}: privacy.html has no contact email`);
  }

  for (const p of indexable) {
    checkedPages++;
    if (!hasFooterPrivacy(p.html)) {
      problems.push(`${p.rel}: indexable page is missing a footer link to /privacy${hasForm(p.html) ? ' (collects form data)' : ''}`);
    }
  }
}

if (!checkedSites) problems.push('no indexable form-collecting site found; the check did not run');

if (problems.length) {
  console.error(problems.join('\n'));
  process.exit(1);
}
console.log(`privacy notices: ${checkedSites} form-collecting site(s), ${checkedPages} indexable page(s) all link /privacy with a live privacy.html`);
