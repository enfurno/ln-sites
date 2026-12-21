// Loaded Nacho packages section: approved price sheet numbers, one #contact CTA per card,
// visible without JavaScript, existing anchors and nav kept intact.
import assert from 'node:assert/strict';
import fs from 'fs';
import path from 'path';

const root = path.dirname(new URL(import.meta.url).pathname);
const html = fs.readFileSync(path.join(root, 'public/index.html'), 'utf8');
const css = fs.readFileSync(path.join(root, 'public/assets/style.css'), 'utf8');

const section = (html.match(/<section id="packages"[\s\S]*?<\/section>/) || [''])[0];
assert.ok(section, '#packages section exists');

// Exact plan names and prices from Shared/specs/pricing-breakdown.md and site-build-tiers.md.
const cards = [...section.matchAll(/<article class="pkg"[\s\S]*?<\/article>/g)].map(m => m[0]);
assert.equal(cards.length, 5, 'five package cards');
const byTitle = Object.fromEntries(cards.map(c => [c.match(/<h3>([^<]+)<\/h3>/)[1], c]));

assert.match(byTitle.Presence, /<b>\$199<\/b><span>a month<\/span>/);
for (const t of ['Planner', 'AI tools', 'Feedback and reviews', 'Heat map']) assert.ok(byTitle.Presence.includes(`<li>${t}</li>`), `Presence lists ${t}`);
assert.match(byTitle.Presence, /Social-only Mother Sauce dashboard\./);

assert.match(byTitle.Complete, /<b>\$399<\/b><span>a month<\/span>/);
assert.match(byTitle.Complete, /Every Mother Sauce module\./);

assert.match(byTitle.Custom, /<b>By contact<\/b>/);
assert.match(byTitle.Custom, /More than five locations or needs outside the standard plans, quoted\./);

assert.match(byTitle['Launch Website'], /<b>\$259<\/b><span>one-time<\/span>/);
assert.match(byTitle['Launch Website'], /Available on any plan\./);
for (const t of ['One template design', 'One revision round']) assert.ok(byTitle['Launch Website'].includes(`<li>${t}</li>`), `Launch Website lists ${t}`);

assert.match(byTitle['Custom website'], /<b>from \$1,499<\/b><span>one-time<\/span>/);
assert.match(byTitle['Custom website'], /Bespoke design language with the same modules\./);
for (const t of ['Two revision rounds', '2-3 weeks', '50% deposit']) assert.ok(byTitle['Custom website'].includes(`<li>${t}</li>`), `Custom website lists ${t}`);

// One clear path per card, and no mailto CTA inside the block.
for (const c of cards) {
  const ctas = [...c.matchAll(/<a\b[^>]*class="[^"]*\bpkg-cta\b[^"]*"[^>]*>([\s\S]*?)<\/a>/g)];
  assert.equal(ctas.length, 1, 'each card has exactly one pkg-cta button');
  const href = (ctas[0][0].match(/href="([^"]+)"/) || [])[1];
  assert.equal(href, '#contact', 'card CTA targets #contact');
  const label = ctas[0][1].replace(/<[^>]+>/g, '').trim();
  assert.equal(label, 'Start a project', 'card CTA label is Start a project');
}
assert.ok(!/mailto:/i.test(section), 'packages block has no mailto CTA');
assert.ok(!/\/start/.test(section), 'packages block does not link the not-yet-built /start');
assert.match(section, /href="https:\/\/mothersauce\.app\/login"/, 'Mother Sauce client login link is present');

// Usable with JavaScript off: no reveal-gated content in the section.
assert.ok(!/class="[^"]*\breveal\b/.test(section), 'packages section has no .reveal elements');
assert.match(section, /id="packages"/, '#packages anchor scrolls into view with scroll-margin');
assert.match(css, /#packages\{scroll-margin-top:80px\}/, '#packages clears the fixed header');
const contact = (html.match(/<section id="contact"[\s\S]*?<\/section>/) || [''])[0];
const contactDetails = (contact.match(/<div class="contact-in">\s*<div([^>]*)>/) || [])[1] || '';
assert.ok(contact && !/\breveal\b/.test(contactDetails), 'contact details stay visible with JS off');
assert.match(contact, /<form id="contact-form" class="form reveal" novalidate hidden>/, 'contact form is hidden until app.js wires the submit handler');
assert.match(css, /#contact-form\[hidden\]\{display:none\}/, '#contact-form[hidden] beats .form display:grid');
assert.match(html, /\/assets\/app\.js\?v=16/, 'app.js cache version bumped');
const app = fs.readFileSync(path.join(root, 'public/assets/app.js'), 'utf8');
const submitAt = app.indexOf("addEventListener('submit'");
const unhideAt = app.indexOf('f.hidden=false');
assert.ok(submitAt > -1 && unhideAt > submitAt, 'app.js unhides the form only after registering the submit handler');
assert.ok(/\n|^/.test(section), 'section is static markup');

// Nav order: Services · Work · Process · Packages · About (matches page section order).
const navLinks = [...html.matchAll(/<nav>([\s\S]*?)<\/nav>/g)][0]?.[1] || '';
const linkOrder = [...(navLinks || '').matchAll(/<a\s[^>]*href="#([^"]+)"/g)].map(m => m[1]);
assert.deepEqual(linkOrder.slice(0, 5), ['services', 'work', 'process', 'packages', 'about'],
  'desktop nav order: services, work, process, packages, about');

// All nav entries for these sections survive.
assert.match(html, /<a href="#packages"><span class="nav-t" data-label="Packages"><span>Packages<\/span><\/span><\/a>/, 'nav entry for #packages');
for (const id of ['services', 'work', 'process', 'packages', 'about', 'contact']) {
  assert.match(html, new RegExp(`<section id="${id}"`), `existing anchor #${id} kept`);
}

// Styles: version bumped, unified grid and light theme present.
assert.match(html, /\/assets\/style\.css\?v=56/, 'style.css cache version bumped');
assert.match(css, /\.pkgs\{display:grid;grid-template-columns:repeat\(3,minmax\(0,1fr\)\)/, '.pkgs uses 3-column grid');
assert.match(css, /@media \(max-width:900px\)\{\.pkgs\{grid-template-columns:1fr\}/, 'responsive stack at ≤900px');
assert.match(css, /\[data-theme=light\] \.pkg\{/);

console.log('loadednacho packages: ' + cards.length + ' cards, exact prices, CTAs, nav order and responsive rules pass');
