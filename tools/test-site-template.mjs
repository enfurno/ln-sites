// Tier A template generator acceptance, run in PR pre-checks. No network, no deploy.
// Covers every item in Shared/specs/site-build-tiers.md "Zero-interaction acceptance", plus the
// token contract, section partials, one template CSS and the no-business-facts-in-markup rule.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { pathToFileURL, fileURLToPath } from 'node:url';
import {
  SECTION_FILES, SECTION_MODULES, validateTokens, loadTokens, renderTemplateSite,
} from './site-template/generate.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(HERE, '..');
const TOKENS = {
  logo: 'https://cdn.example.test/brand/logo.svg',
  palette: { ink: '#112233', accent: '#aa3300', paper: '#faf7f2' },
  type_pairing: { heading: 'Fixture Display', body: 'Fixture Text' },
  hero_image: 'https://cdn.example.test/brand/hero.jpg',
  section_images: {
    menu: 'https://cdn.example.test/brand/menu.jpg',
    hours: 'https://cdn.example.test/brand/hours.jpg',
    story: 'https://cdn.example.test/brand/story.jpg',
    gallery: ['https://cdn.example.test/brand/g1.jpg', 'https://cdn.example.test/brand/g2.jpg', 'https://cdn.example.test/brand/g3.jpg'],
    reviews: 'https://cdn.example.test/brand/reviews.jpg',
    loyalty: 'https://cdn.example.test/brand/loyalty.jpg',
    order: 'https://cdn.example.test/brand/order.jpg',
    careers: 'https://cdn.example.test/brand/careers.jpg',
    blog: 'https://cdn.example.test/brand/blog.jpg',
    contact: 'https://cdn.example.test/brand/contact.jpg',
  },
  tagline: 'Fresh from the neighborhood kitchen',
  favicon: 'https://cdn.example.test/brand/favicon.png',
  share_image: 'https://cdn.example.test/brand/share.jpg',
};
const PHONE = '(405) 555-0123';
const ADDRESS = '123 Test Ave, Testville, OK 73000';
const EMAIL = 'hello@fixture.test';
const MENU_PRICE = '$12.34';
const MENU_NAME = 'Test Plate';
const SITE_NAME = 'Fixture Grill';

const hours = (open = '11:00', close = '21:00') => ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday']
  .map(day => ({ day, open, close, closed: false }));
const menu = (name = MENU_NAME, price = MENU_PRICE) => ({
  client: SITE_NAME,
  categories: [{ id: 'mains', name: 'Mains', items: [{ name, description: 'A test dish', price, image: null, soldFor: false, soldOut: false }] }],
});
const payload = (over = {}) => ({
  v: 1, slug: 'test-site', name: SITE_NAME, site_url: 'https://test-site.loadednacho.com', tz: 'America/Chicago',
  contact: { phone: null, email: null }, contact_form: true,
  locations: [{ slug: 'main', name: 'Downtown', status: 'open', address: ADDRESS, phone: PHONE, email: EMAIL, hours: hours(), holidays: [], specials: [] }],
  modules: Object.fromEntries(SECTION_MODULES.map(k => [k, true])),
  ordering: { on: true, url: 'https://order.fixture.test/', locations: [] },
  social: { facebook: 'https://facebook.com/fixture', instagram: 'https://instagram.com/fixture' },
  reviews: [{ author: 'A Guest', stars: 5, text: 'Lovely neighborhood spot.' }],
  ...over,
});

// 1. One canonical token shape; bad tokens fail with the field named.
assert.throws(() => validateTokens({ ...TOKENS, palette: { ink: '#112233', accent: '#aa3300' } }), /palette\.paper/);
assert.throws(() => validateTokens({ ...TOKENS, section_images: { ...TOKENS.section_images, gallery: [] } }), /section_images\.gallery/);
assert.deepEqual(validateTokens(TOKENS), TOKENS);
assert.deepEqual(loadTokens(path.join(HERE, 'site-template', 'tokens.example.json')).palette.ink, '#1f2933');

// 2. Section partials: all present, every one carries data-ln-mod, footer credit is the only footer.
for (const file of SECTION_FILES) {
  const src = fs.readFileSync(path.join(HERE, 'site-template', 'sections', file), 'utf8');
  assert.ok(/data-ln-mod="[a-z-]+"/.test(src), file + ' carries data-ln-mod');
}
const allSectionsSrc = SECTION_FILES.map(f => fs.readFileSync(path.join(HERE, 'site-template', 'sections', f), 'utf8')).join('\n');
for (const mod of SECTION_MODULES) assert.ok(allSectionsSrc.includes('data-ln-mod="' + mod + '"'), 'section library has module ' + mod);

// 3. Generate into a temp tree (same function the CLI uses) and inspect the built site.
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'ln-template-'));
const slug = 'test-site';
const siteDir = renderTemplateSite({ root: tmp, slug, tokens: TOKENS, base: 'https://test-site.loadednacho.com' });
const builtHtml = fs.readFileSync(path.join(siteDir, 'public', 'index.html'), 'utf8');
const tokensCss = fs.readFileSync(path.join(siteDir, 'public', 'assets', 'tokens.css'), 'utf8');
const builtWorker = fs.readFileSync(path.join(siteDir, 'worker.js'), 'utf8');

// Tokens drive CSS and head assets; one template stylesheet, byte-identical to the template.
assert.equal(fs.readFileSync(path.join(siteDir, 'public', 'assets', 'styles.css'), 'utf8'), fs.readFileSync(path.join(HERE, 'site-template', 'styles.css'), 'utf8'), 'one design stylesheet, no per-client CSS');
assert.ok(tokensCss.includes('--ink: #112233;') && tokensCss.includes('--accent: #aa3300;') && tokensCss.includes('--paper: #faf7f2;'), 'palette tokens');
assert.ok(tokensCss.includes('--font-heading: "Fixture Display"') && tokensCss.includes('--font-body: "Fixture Text"'), 'type pairing tokens');
assert.ok(tokensCss.includes('--img-hero: url("https://cdn.example.test/brand/hero.jpg")') && tokensCss.includes('--img-menu: url("https://cdn.example.test/brand/menu.jpg")') && tokensCss.includes('--img-gallery-1: url("https://cdn.example.test/brand/g1.jpg")'), 'image tokens');
assert.ok(builtHtml.includes('href="' + TOKENS.favicon + '"') && builtHtml.includes('content="' + TOKENS.share_image + '"') && builtHtml.includes('src="' + TOKENS.logo + '"'), 'logo, favicon and share image come from tokens');
assert.ok(builtHtml.includes(TOKENS.tagline), 'tagline comes from tokens');
assert.ok(!builtHtml.includes('__TAGLINE__') && !builtHtml.includes('__SLUG__') && !builtWorker.includes('__SLUG__') && !builtWorker.includes('__BASE__'), 'placeholders replaced');
assert.ok(fs.existsSync(path.join(siteDir, 'public', 'assets', 'ln-mark.png')), 'credit mark copied');

// Rule 5 (static half): no business fact is typed into the built HTML.
for (const [what, needle] of [['phone', PHONE], ['phone digits', '4055550123'], ['address', ADDRESS], ['street', '123 Test Ave'], ['menu price', MENU_PRICE], ['menu price number', '12.34'], ['menu item', MENU_NAME], ['business name', SITE_NAME], ['email', EMAIL]]) {
  assert.ok(!builtHtml.includes(needle), 'built HTML must not contain the ' + what + ' (' + needle + ')');
}

// 4. Run the generated worker. ASSETS serves the built page, mocked portal fetch serves payload + menu.
let portalCalls = [];
const env = (site, menuData) => {
  globalThis.fetch = async (url) => {
    const u = String(url);
    portalCalls.push(u);
    if (u.includes('/api/site/')) return site ? new Response(JSON.stringify(site), { status: 200, headers: { 'content-type': 'application/json' } }) : new Response('{}', { status: 404 });
    if (u.includes('/api/menu/')) return menuData ? new Response(JSON.stringify(menuData), { status: 200, headers: { 'content-type': 'application/json' } }) : new Response('{}', { status: 404 });
    return new Response('{}', { status: 404, headers: { 'content-type': 'application/json' } });
  };
  return {
    SITE_SUBMIT_URL: 'https://portal.example',
    ASSETS: { fetch: async () => new Response(builtHtml, { status: 200, headers: { 'content-type': 'text/html; charset=utf-8' } }) },
  };
};
let seq = 0;
async function serve(site, menuData, pathname = '/') {
  const url = pathToFileURL(path.join(siteDir, 'worker.js')).href + '?case=' + (++seq);
  const mod = await import(url);
  const res = await mod.default.fetch(new Request('https://test-site.loadednacho.com' + pathname), env(site, menuData), { waitUntil() {} });
  return { status: res.status, html: await res.text() };
}
const count = (s, re) => (s.match(re) || []).length;

{
  portalCalls = [];
  const r = await serve(payload(), menu());
  assert.equal(r.status, 200);
  // Rule 1: JS off (no script ran here) still shows live hours, address and phone.
  assert.ok(r.html.includes(PHONE), 'live phone in served HTML');
  assert.ok(r.html.includes(ADDRESS), 'live address in served HTML');
  assert.ok(r.html.includes(EMAIL), 'live email in served HTML');
  assert.ok(/11am\s*–\s*9pm/.test(r.html), 'live hours in served HTML');
  assert.ok(r.html.includes(SITE_NAME), 'live business name in served HTML');
  assert.ok(r.html.includes('data-live="1"'), 'bridge-rendered values are marked data-live');
  assert.ok(r.html.includes('data-ln-hours-list') && r.html.includes('data-ln-hours-ld'), 'three hours markers kept');
  assert.ok(/data-ln-hours(?![\w-])/.test(r.html), 'footer hours marker kept');
  const ld = JSON.parse(r.html.match(/<script[^>]*data-ln-hours-ld[^>]*>([\s\S]*?)<\/script>/i)[1]);
  assert.equal(ld.name, SITE_NAME);
  assert.equal(ld.telephone, PHONE);
  assert.equal(ld.address.streetAddress, '123 Test Ave');
  assert.ok(Array.isArray(ld.openingHours) && ld.openingHours.length, 'JSON-LD hours filled');

  // Rule 4: menu comes from /api/menu/<slug>, never hard-coded.
  assert.ok(portalCalls.some(u => u.includes('/api/menu/test-site')), 'worker fetched /api/menu/<slug>');
  assert.ok(r.html.includes(MENU_NAME) && r.html.includes(MENU_PRICE), 'menu item and price rendered from payload');
  assert.ok(r.html.includes('https://order.fixture.test/') && r.html.includes('https://facebook.com/fixture'), 'ordering URL and social links rendered');
  assert.ok(r.html.includes('Lovely neighborhood spot.'), 'reviews rendered when the payload carries them');

  // Rule 6: footer credit mark present once.
  assert.equal(count(r.html, /class="ln-credit-a"/g), 1, 'footer credit mark appears once');

  // Rule 2: every data-ln-mod block appears with its flag on.
  for (const mod of SECTION_MODULES) assert.ok(r.html.includes('data-ln-mod="' + mod + '"'), 'module on: ' + mod + ' present');

  const api = await serve(payload(), menu(), '/api/menu');
  assert.equal(api.status, 200);
  assert.equal(JSON.parse(api.html).categories[0].items[0].name, MENU_NAME);
}

// Rule 2: each flag off (no deploy) removes every element with that data-ln-mod key, others stay.
for (const mod of SECTION_MODULES) {
  const mods = Object.fromEntries(SECTION_MODULES.map(k => [k, k !== mod]));
  const r = await serve(payload({ modules: mods }), menu());
  assert.ok(!r.html.includes('data-ln-mod="' + mod + '"'), 'module off: ' + mod + ' disappears');
  const other = SECTION_MODULES.find(k => k !== mod);
  assert.ok(r.html.includes('data-ln-mod="' + other + '"'), 'module off: ' + other + ' stays');
}

// Rule 3: hours changed in Mother Sauce show without touching the repo.
{
  const r = await serve(payload({ locations: [{ slug: 'main', name: 'Downtown', status: 'open', address: ADDRESS, phone: PHONE, email: EMAIL, hours: hours('12:00', '22:30'), holidays: [], specials: [] }] }), menu());
  assert.ok(/12pm\s*–\s*10:30pm/.test(r.html), 'changed hours appear');
  assert.ok(!/11am\s*–\s*9pm/.test(r.html), 'old hours gone');
}

// Rule 4: changed menu shows the new item and price, never a stale hard-coded list.
{
  const r = await serve(payload(), menu('Changed Bowl', '$99.00'));
  assert.ok(r.html.includes('Changed Bowl') && r.html.includes('$99.00'), 'changed menu appears');
  assert.ok(!r.html.includes(MENU_NAME) && !r.html.includes(MENU_PRICE), 'old menu gone');
}

fs.rmSync(tmp, { recursive: true, force: true });
console.log('site-template: ok (' + SECTION_FILES.length + ' section partials, token contract, zero-interaction acceptance 1-6, no facts in built HTML)');
