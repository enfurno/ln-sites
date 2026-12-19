// Guards the launch rule for Catfish Cove and Meiji: with JavaScript off no form may be
// visible unless it can really submit (none of these forms has an action/method fallback).
// Every form starts hidden and its script unhides it only after attaching the submit handler.
// Phone or email must stay visible on the page outside the form as the JS-off fallback.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const SITES = ['cove', 'meiji'];

function walk(dir) {
  const out = [];
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) out.push(...walk(p));
    else if (e.name.endsWith('.html')) out.push(p);
  }
  return out;
}

const problems = [];
let checkedForms = 0;

for (const site of SITES) {
  const pub = path.join(ROOT, 'sites', site, 'public');
  const css = fs.readFileSync(path.join(pub, 'assets', 'styles.css'), 'utf8');
  if (!/\[hidden\]\s*\{[^}]*display\s*:\s*none\s*!important/.test(css)) {
    problems.push(`${site}: assets/styles.css must force [hidden]{display:none!important} over .form/.rform display:grid`);
  }

  for (const file of walk(pub)) {
    const rel = path.relative(ROOT, file);
    const html = fs.readFileSync(file, 'utf8');
    const forms = html.match(/<form\b[^>]*>/gi) || [];
    if (!forms.length) continue;

    for (const tag of forms) {
      checkedForms++;
      if (!/^\s*<form\b[^>]*\bhidden\b/i.test(tag)) {
        problems.push(`${rel}: form is not hidden for JS-off visitors: ${tag.slice(0, 120)}`);
      }
    }

    const outside = html.replace(/<form\b[\s\S]*?<\/form>/gi, '');
    if (!/href\s*=\s*["'](?:tel:|mailto:)/i.test(outside)) {
      problems.push(`${rel}: page has a form but no visible phone/email link outside it for JS-off visitors`);
    }
  }
}

for (const js of ['sites/cove/public/assets/app.js', 'sites/meiji/public/assets/app.js', 'sites/meiji/public/assets/ln-forms.js']) {
  const src = fs.readFileSync(path.join(ROOT, js), 'utf8');
  if (!/\.hidden\s*=\s*false/.test(src)) {
    problems.push(`${js}: expected a .hidden=false reveal once the form handler is attached`);
  }
}

if (!checkedForms) problems.push('no Catfish Cove or Meiji forms found; the check did not run');
assert.equal(problems.length, 0, '\n' + problems.join('\n'));
console.log(`js-off forms: ${checkedForms} form(s) on Catfish Cove and Meiji are hidden by default with a visible phone/email fallback`);
