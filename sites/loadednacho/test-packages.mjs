// Loaded Nacho pricing handoff: loadednacho.com shows one compact band linking
// to mothersauce.app/pricing (no plan cards here), nav Pricing points to that
// page, and the approved Q1/Q3 copy corrections are in place.
import assert from 'node:assert/strict';
import fs from 'fs';
import path from 'path';

const root = path.dirname(new URL(import.meta.url).pathname);
const html = fs.readFileSync(path.join(root, 'public/index.html'), 'utf8');
const css = fs.readFileSync(path.join(root, 'public/assets/home.css'), 'utf8');

// Duplicate cards are gone.
assert.ok(!/<section id="packages"/.test(html), 'duplicate #packages section removed');
assert.ok(!/<article class="pkg"/.test(html), 'no product plan cards remain');
assert.ok(!/class="[^"]*\bpkg-cta\b/.test(html), 'no legacy pkg CTA markup remains');

// Compact pricing handoff band exists with the approved ranges.
const section = (html.match(/<section id="pricing"[\s\S]*?<\/section>/) || [''])[0];
assert.ok(section, '#pricing handoff section exists');
assert.match(section, /<h2 id="price-h">Plans, builds, and hosting\.<\/h2>/, 'technical heading');
assert.ok(!/fully loaded/i.test(section), 'no "fully loaded" in pricing band');
assert.ok(!/fixed prices|straight prices/i.test(section), 'no "fixed/straight prices" heading');
assert.match(section, /Mother Sauce software starts at <b>\$199<\/b> a month\. Launch Website builds are <b>\$259<\/b> one time, with hosting at <b>\$19<\/b> a month\. Custom websites start at <b>\$1,499<\/b>\./, 'approved pricing lede');
assert.match(section, /Launch Website hosting is billed separately\. Custom website hosting and domain are quoted in your written scope\. All plans, limits, and add-ons live on one canonical pricing page\./, 'approved disclaimer copy');
const rows = [...section.matchAll(/<div class="p-row"><span>([^<]+)<\/span><b>([^<]+)<\/b><\/div>/g)].map(m => [m[1], m[2]]);
assert.deepEqual(rows, [
  ['Mother Sauce monthly software', 'From $199 / mo'],
  ['Launch Website build', '$259 one time'],
  ['Launch Website hosting', '$19 / mo'],
  ['Custom website build', 'From $1,499 once'],
], 'four approved pricing rows in order');
assert.ok(!/works on any plan|without a monthly plan/i.test(section), 'no unconfirmed plan/website combination promise');

// Primary CTA hands off to the full pricing page; secondary stays #contact.
const ctas = [...section.matchAll(/<a\b[^>]*class="[^"]*\bbtn\b[^"]*"[^>]*>([\s\S]*?)<\/a>/g)];
assert.equal(ctas.length, 2, 'exactly two CTAs in handoff band');
const primaryHref = (ctas[0][0].match(/href="([^"]+)"/) || [])[1];
const primaryLabel = ctas[0][1].replace(/<[^>]+>/g, '').replace(/&amp;/g, '&').replace(/&rarr;/g, '→').trim();
assert.equal(primaryHref, 'https://mothersauce.app/pricing', 'primary CTA targets full pricing page');
assert.equal(primaryLabel, 'See full pricing & packages →', 'primary CTA label');
const secondaryHref = (ctas[1][0].match(/href="([^"]+)"/) || [])[1];
const secondaryLabel = ctas[1][1].replace(/<[^>]+>/g, '').trim();
assert.equal(secondaryHref, '#contact', 'secondary CTA targets #contact');
assert.equal(secondaryLabel, 'Start a project', 'secondary CTA label');
assert.ok(!/\/start/.test(section), 'handoff band does not link the not-yet-built /start');
assert.ok(!/mailto:/i.test(section), 'handoff band has no mailto CTA');

// Visible with JavaScript off: no reveal gate in the band.
assert.ok(!/class="[^"]*\breveal\b/.test(section), 'pricing handoff has no .reveal elements');
assert.match(css, /#pricing\{scroll-margin-top:84px\}/, '#pricing clears the fixed header');

// Nav: Services, Work, Mother Sauce, Process, Pricing (external), About.
const navLinks = (html.match(/<nav class="ln-nav"[^>]*>([\s\S]*?)<\/nav>/) || [])[1] || '';
const navHrefs = [...navLinks.matchAll(/<a\s[^>]*href="([^"]+)"/g)].map(m => m[1]);
assert.deepEqual(navHrefs.slice(0, 6), ['#services', '#work', '#mother-sauce', '#process', 'https://mothersauce.app/pricing', '#about'],
  'nav order: Services, Work, Mother Sauce, Process, Pricing, About');
assert.match(navLinks, /<a href="https:\/\/mothersauce\.app\/pricing">Pricing<\/a>/, 'nav Pricing points to full pricing page');
for (const id of ['services', 'work', 'process', 'about', 'contact']) {
  assert.match(html, new RegExp(`<section id="${id}"`), `existing anchor #${id} kept`);
}

// Q1: no Mother Sauce bundle claim.
assert.ok(!/included with every build-out/i.test(html), 'Q1 bundle claim removed');
assert.ok(!/comes with a Loaded Nacho build-out/i.test(html), 'Q1 removed from Mother Sauce description');
const ms = (html.match(/<section id="mother-sauce"[\s\S]*?<\/section>/) || [''])[0];
assert.match(ms, /Monthly software plans and one-time website builds are priced separately/, 'Q1 replacement copy states separate pricing');

// Q3: services Web design distinguishes bespoke Custom from the $259 Launch design.
const services = (html.match(/<section id="services"[\s\S]*?<\/section>/) || [''])[0];
assert.ok(!/not a template/i.test(services), 'Q3 "not a template" wording removed');
assert.match(services, /Custom builds are designed around your business, while our \$259 Launch Website uses one of our own designs\./, 'Q3 distinguishes Custom from Launch design');

// Light theme and responsive rules for the new band.
assert.match(html, /\/assets\/home\.css\?v=2/, 'home.css cache version bumped');
assert.match(css, /\.price-band\{[\s\S]*?display:grid;grid-template-columns:1\.15fr \.85fr/, '.price-band is a compact two-part band');
assert.match(css, /@media \(max-width:1060px\)\{[\s\S]*?\.price-band/, 'band stacks at tablet width');
assert.match(css, /@media \(max-width:560px\)\{[\s\S]*?\.price-band,[^{]*\{[^}]*\}/, 'phone padding rules exist');
assert.match(css, /html\[data-theme="light"\] \.price-band::before\{/, 'light theme band rule present');

console.log('loadednacho pricing handoff: nav Pricing external, band prices/CTAs, Q1/Q3 copy and responsive rules pass');
