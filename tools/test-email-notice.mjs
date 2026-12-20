// Guards the review-request disclosure line: client-site forms render config.email_notice
// verbatim from the public config they already load, and render nothing when it is absent.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const read = rel => fs.readFileSync(path.join(ROOT, rel), 'utf8');

const problems = [];

for (const site of ['meiji', 'cove', 'canrocks']) {
  const rel = `sites/${site}/public/assets/ln-formcfg.js`;
  const src = read(rel);
  if (!src.includes('email_notice')) problems.push(`${rel}: does not read config.email_notice`);
  if (!src.includes('ln-email-notice')) problems.push(`${rel}: does not render the .ln-email-notice helper`);
  if (!src.includes("querySelector('.ln-email-notice')") || !src.includes('.remove()')) {
    problems.push(`${rel}: must remove an existing helper when the notice is absent/empty`);
  }
}

const contact = read('sites/cove/public/assets/contact.js');
if (!contact.includes('email_notice') || !contact.includes('ln-email-notice')) {
  problems.push('sites/cove/public/assets/contact.js: does not render config.email_notice on the contact form');
}
if (!contact.includes("fetch('/api/site'")) {
  problems.push('sites/cove/public/assets/contact.js: must reuse the /api/site config read');
}

const tpl = read('sites/feast-toc-src/worker.tpl.js');
if (!tpl.includes('email_notice')) problems.push('sites/feast-toc-src/worker.tpl.js: does not read contact/site email_notice');
if ((tpl.match(/emailNote\(notice\)/g) || []).length !== 2) {
  problems.push('sites/feast-toc-src/worker.tpl.js: reservation and catering email fields must both call emailNote(notice)');
}
for (const f of ['sites/feast/worker.js', 'sites/toc/worker.js']) {
  const src = read(f);
  if (!src.includes('emailNotice') || !src.includes('.mnote')) {
    problems.push(`${f}: built worker is stale (run node build.mjs in sites/feast-toc-src)`);
  }
}

// The sentence belongs to the portal config, not hard-coded into the site code.
function walk(dir) {
  const out = [];
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) {
      if (e.name === 'node_modules' || e.name === 'dist') continue;
      out.push(...walk(p));
    } else if (/\.(html|js|mjs|tpl\.js)$/.test(e.name)) out.push(p);
  }
  return out;
}
for (const f of walk(path.join(ROOT, 'sites'))) {
  const src = fs.readFileSync(f, 'utf8');
  if (/We may email you once after your visit/i.test(src)) {
    problems.push(`${path.relative(ROOT, f)}: hard-codes the English notice; it must come from config.email_notice`);
  }
}

assert.equal(problems.length, 0, '\n' + problems.join('\n'));
console.log('email notice: reservation, catering and contact forms read config.email_notice and render nothing when absent');
