// Guards the SMS legal package required by Twilio A2P 10DLC:
// - loadednacho.com/sms-agreement is published from Shared/legal/sms-agreement.md with no draft/internal notes
// - loadednacho.com Terms #texting and Privacy carry the approved SMS disclosures and required no-sale/share sentence
// - the client legal template and Catfish Cove Privacy + Terms carry the SMS section, required sentence,
//   Twilio/carrier/Loaded Nacho disclosure, live cross-links and footer links on every page.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { renderLegalContent } from './legal-template/render.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const read = rel => fs.readFileSync(path.join(ROOT, rel), 'utf8');
const NO_SALE = 'We do not sell or share your SMS opt-in data or personal information with third parties for marketing purposes.';
const SMS_ADDENDUM = 'https://loadednacho.com/sms-agreement';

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

// 1. Loaded Nacho SMS Addendum page
{
  const p = 'sites/loadednacho/public/sms-agreement.html';
  const html = read(p);
  assert.match(html, /<link rel="canonical" href="https:\/\/loadednacho\.com\/sms-agreement">/, p + ': canonical URL');
  assert.match(html, /<title>SMS Text Messaging Addendum \| Loaded Nacho<\/title>/, p + ': title');
  assert.match(html, /Version 1\.1 · December 23, 2026/, p + ': version line');
  assert.match(html, /2\.1 <strong>Authorized representative and right legal entity\.<\/strong>/, p + ': 2.1 entity rule');
  assert.match(html, /Each location is registered under its own business account \(its operating legal entity and EIN\)\./, p + ': per-location business account rule');
  assert.match(html, /Location \/ brand and trade name or DBA \(if different\)/, p + ': Appendix A location/DBA row');
  assert.match(html, /The entity documents supplied for this location are true and belong to the legal entity that operates this location/, p + ': Appendix A certification 7');
  assert.match(html, /<h2>1\. Texting service and roles<\/h2>/, p + ': section 1');
  assert.match(html, /<h2>11\. Client acceptance<\/h2>/, p + ': section 11');
  assert.match(html, /<h2>Appendix C — Prohibited content and conduct reminder<\/h2>/, p + ': Appendix C');
  assert.match(html, /<table>[\s\S]*Legal business name[\s\S]*?<\/table>/, p + ': Appendix A table renders');
  assert.match(html, /onclick="window\.print\(\)"/, p + ': print/save-to-PDF control');
  assert.match(html, /@media print\{/, p + ': print stylesheet');
  assert.match(html, /<a href="\/terms#texting">/, p + ': links Terms #texting');
  assert.match(html, /<a href="\/privacy#sms-text-messages">/, p + ': links Privacy SMS section');
  for (const bad of ['Draft for Eric', 'Drafting note', 'Internal approval notes', 'Draft for review']) {
    assert.ok(!html.includes(bad), p + ': must not publish draft/internal text: ' + bad);
  }
  assert.match(html, /<footer>[\s\S]*href="\/sms-agreement"[\s\S]*<\/footer>/, p + ': footer links itself');
}

// 2. Loaded Nacho Terms #texting
{
  const p = 'sites/loadednacho/public/terms.html';
  const html = read(p);
  const block = (html.match(/<h3 id="texting">Texting messages<\/h3>[\s\S]*?(?=<h2 id="warranty">)/) || [])[0];
  assert.ok(block, p + ': #texting block exists');
  assert.match(block, /<a href="\/sms-agreement">SMS Text Messaging Addendum &amp; A2P 10DLC Authorization<\/a>/, p + ': links the Addendum');
  assert.match(block, /You are the sender of your messages\./, p + ': sender statement');
  assert.match(block, /Consent is not a condition of purchase\./, p + ': consent not a condition');
  assert.match(block, /If that Addendum conflicts with these terms on texting, the Addendum controls\./, p + ': precedence');
  assert.match(block, /Twilio\/carrier pass-through charges/, p + ': fee disclosure');
  for (const id of ['acceptance', 'services', 'results', 'client', 'third-party', 'ip', 'payment', 'cancelling', 'mother-sauce', 'warranty', 'liability', 'indemnification', 'termination', 'law', 'changes', 'contact']) {
    assert.ok(html.includes(`id="${id}"`), p + ': keeps section anchor #' + id);
  }
}

// 3. Loaded Nacho Privacy SMS disclosures
{
  const p = 'sites/loadednacho/public/privacy.html';
  const html = read(p);
  assert.ok(html.includes('id="sms-text-messages"'), p + ': SMS section anchor');
  assert.ok(html.includes('<strong>' + NO_SALE + '</strong>'), p + ': required no-sale/share sentence');
  assert.match(html, /Twilio and the mobile carriers/, p + ': provider disclosure');
  assert.match(html, /replying STOP[\s\S]*?Reply HELP for help/, p + ': opt-out and help');
  assert.match(html, /30 days after it ends/, p + ': SMS retention');
}

// 4. Loaded Nacho footer link to SMS Addendum on legal pages and homepage
for (const f of ['index.html', 'privacy.html', 'terms.html', 'security.html', 'support.html', 'sms-agreement.html']) {
  const p = 'sites/loadednacho/public/' + f;
  assert.match(read(p), /<footer[\s\S]*?href="\/sms-agreement"[\s\S]*?<\/footer>/, p + ': footer links /sms-agreement');
}

// 5. Client legal template and Catfish Cove generated pages
{
  const cfg = JSON.parse(read('tools/legal-template/clients/catfish-cove.json'));
  const tplPriv = read('tools/legal-template/privacy.html');
  const tplTerms = read('tools/legal-template/terms.html');
  for (const [name, tpl] of [['privacy', tplPriv], ['terms', tplTerms]]) {
    assert.ok(tpl.includes('{Business}'), 'template ' + name + ': uses {Business}');
    assert.ok(tpl.includes('{Domain}'), 'template ' + name + ': uses {Domain}');
    assert.ok(tpl.includes(NO_SALE), 'template ' + name + ': has required no-sale/share sentence');
    assert.match(tpl, /Twilio and the mobile carriers/, 'template ' + name + ': names Twilio and carriers');
    assert.match(tpl, /Loaded Nacho, which operates this website and the texting service for \{Business\}/, 'template ' + name + ': names Loaded Nacho');
  }
  assert.ok(tplPriv.includes('id="text-messages"'), 'template privacy: SMS section anchor');
  assert.ok(tplPriv.includes('<!-- SMS:START'), 'template privacy: SMS section markers');
  assert.ok(tplTerms.includes('id="texting"'), 'template terms: #texting');
  assert.ok(tplTerms.includes('id="opt-in"'), 'template terms: approved opt-in wording anchor');
  assert.ok(tplTerms.includes(SMS_ADDENDUM), 'template terms: links SMS Addendum');
  assert.ok(tplTerms.includes('/privacy#text-messages'), 'template terms: links Privacy SMS section');

  const covePriv = read('sites/cove/public/privacy.html');
  const coveTerms = read('sites/cove/public/terms.html');
  assert.ok(covePriv.includes(renderLegalContent('privacy', cfg).trim()), 'cove privacy: generated from template');
  assert.ok(coveTerms.includes(renderLegalContent('terms', cfg).trim()), 'cove terms: generated from template');
  assert.ok(covePriv.includes('<strong>' + NO_SALE + '</strong>'), 'cove privacy: required sentence');
  assert.match(covePriv, /Twilio and the mobile carriers/, 'cove privacy: provider disclosure');
  assert.match(covePriv, /Loaded Nacho, which operates this website and the texting service for Catfish Cove/, 'cove privacy: Loaded Nacho disclosure');
  assert.match(coveTerms, /<h2 id="texting">Text messages<\/h2>/, 'cove terms: #texting section');
  assert.match(coveTerms, /href="\/privacy#text-messages"/, 'cove terms: links privacy SMS section');
  assert.match(coveTerms, new RegExp('href="' + SMS_ADDENDUM.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + '"'), 'cove terms: links Addendum');
  assert.match(coveTerms, /<h3 id="opt-in">Approved opt-in wording<\/h3>/, 'cove terms: opt-in wording');
  assert.match(coveTerms, /I agree to receive recurring appointment and reminder texts from Catfish Cove at the number provided/, 'cove terms: approved transactional opt-in wording');
  assert.match(coveTerms, /I agree to receive recurring marketing, offer and loyalty texts from Catfish Cove at the number provided/, 'cove terms: approved marketing opt-in wording');
  for (const [name, html] of [['privacy', covePriv], ['terms', coveTerms]]) {
    assert.ok(!/\{(?:Business|Domain|Email|PhoneDisplay|PhoneTel|Address|EffectiveDate)\}/.test(html), 'cove ' + name + ': no unfilled tokens');
    assert.match(html, /<p class="eff">Effective date: December 23, 2026<\/p>/, 'cove ' + name + ': effective date');
  }
  assert.ok(fs.existsSync(path.join(ROOT, 'sites/cove/public/terms.html')), 'cove: /terms page exists');

  const covePages = walk(path.join(ROOT, 'sites/cove/public')).filter(f => !isNoindex(fs.readFileSync(f, 'utf8')));
  for (const f of covePages) {
    const rel = path.relative(ROOT, f);
    const footer = (fs.readFileSync(f, 'utf8').match(/<footer\b[\s\S]*?<\/footer>/i) || [''])[0];
    assert.match(footer, /href="\/privacy"/, rel + ': footer links /privacy');
    assert.match(footer, /href="\/terms"/, rel + ': footer links /terms');
  }
}

// 5b. Meiji Privacy SMS disclosures
{
  const p = 'sites/meiji/public/privacy.html';
  const html = read(p);
  assert.ok(html.includes('id="text-messages"'), p + ': SMS section anchor');
  assert.ok(html.includes('<strong>' + NO_SALE + '</strong>'), p + ': required no-sale/share sentence');
  assert.match(html, /Twilio and the mobile carriers/, p + ': provider disclosure');
  assert.match(html, /Loaded Nacho, which operates this website and the texting service for Meiji/, p + ': Loaded Nacho disclosure');
  assert.match(html, /Reply STOP to opt out or HELP for help/, p + ': opt-out and help');
  assert.match(html, /Consent is not a condition of purchase\./, p + ': consent not a condition');
  assert.match(html, /Effective date: December 23, 2026/, p + ': effective date');
}

// 6. Sitemaps and smoke config include the new live URLs
{
  assert.match(read('sites/loadednacho/public/sitemap.xml'), /https:\/\/loadednacho\.com\/sms-agreement/, 'loadednacho sitemap lists /sms-agreement');
  assert.match(read('sites/cove/public/sitemap.xml'), /https:\/\/catfishcove\.co\/terms/, 'cove sitemap lists /terms');
  const cfg = JSON.parse(read('tools/sites.config.json'));
  assert.ok(cfg.loadednacho.pages_200.includes('/sms-agreement'), 'loadednacho pages_200 has /sms-agreement');
  assert.ok(cfg.cove.pages_200.includes('/terms'), 'cove pages_200 has /terms');
}

console.log('sms legal: Addendum, loadednacho Terms/Privacy, client template and Catfish Cove Privacy/Terms verified');
