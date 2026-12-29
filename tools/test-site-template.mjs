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
let submitCalls = [];
let submitReply = () => new Response(JSON.stringify({ ok: true, id: 123 }), { status: 201, headers: { 'content-type': 'application/json' } });
const env = (site, menuData) => {
  globalThis.fetch = async (url, init) => {
    const u = String(url);
    if (u.includes('/api/site-submit/')) { submitCalls.push({ url: u, init }); return submitReply(u, init); }
    portalCalls.push(u);
    if (u.includes('/api/site/')) return site ? new Response(JSON.stringify(site), { status: 200, headers: { 'content-type': 'application/json' } }) : new Response('{}', { status: 404 });
    if (u.includes('/api/menu/')) return menuData ? new Response(JSON.stringify(menuData), { status: 200, headers: { 'content-type': 'application/json' } }) : new Response('{}', { status: 404 });
    return new Response('{}', { status: 404, headers: { 'content-type': 'application/json' } });
  };
  return {
    SITE_SUBMIT_URL: 'https://portal.example',
    SITE_SUBMIT_SECRET: JSON.stringify({ current: 'test-secret-current', previous: '' }),
    ASSETS: { fetch: async () => new Response(builtHtml, { status: 200, headers: { 'content-type': 'text/html; charset=utf-8' } }) },
  };
};
let seq = 0;
async function serve(site, menuData, pathname = '/', init) {
  const url = pathToFileURL(path.join(siteDir, 'worker.js')).href + '?case=' + (++seq);
  const mod = await import(url);
  const res = await mod.default.fetch(new Request('https://test-site.loadednacho.com' + pathname, init), env(site, menuData), { waitUntil() {} });
  return { status: res.status, html: await res.text() };
}
const count = (s, re) => (s.match(re) || []).length;
const popupPayload = (over = {}) => payload({
  loyalty_popup: {
    on: true, style: 'center', heading: 'Sweet deals', body: 'Get our news.', button: 'Sign me up', success: 'Thanks for joining!',
    show_on_entry: true, show_on_repeat: false, ...over,
  },
});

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

// 5. Reviews: render selected reviews, cap at 6, escape, safe source links, off/empty remove the section.
{
  const reviews = [
    { id: '1', author: 'A <b>Guest</b>', stars: 5, text: 'Lovely <script>alert(1)</script> spot.', source: 'google', source_url: 'https://maps.google.com/?cid=1', date: '2026-12-01' },
    { id: '2', author: 'Manual Reviewer', stars: 4, text: 'Manual quote', source: 'Yelp', source_url: 'http://insecure.example/1', date: '' },
    { id: '3', author: 'Three', stars: 3, text: 'Third', source: 'Google', source_url: 'javascript:alert(1)' },
    { id: '4', author: 'Four', stars: 2, text: 'Fourth', source: 'Google', source_url: null },
    { id: '5', author: 'Five', stars: 1, text: 'Fifth', source: 'Google', source_url: null },
    { id: '6', author: 'Six', stars: 5, text: 'Sixth', source: 'Google', source_url: null },
    { id: '7', author: 'Seven', stars: 5, text: 'Seventh should be dropped', source: 'Google', source_url: null },
  ];
  const r = await serve(payload({ reviews }), menu());
  assert.equal(count(r.html, /<article class="review">/g), 6, 'reviews capped at 6');
  assert.ok(!r.html.includes('Seventh should be dropped'), '7th review dropped');
  assert.ok(r.html.includes('Lovely &lt;script&gt;alert(1)&lt;/script&gt; spot.'), 'review text escaped');
  assert.ok(!r.html.includes('<script>alert(1)</script>'), 'raw review script not injected');
  assert.ok(r.html.includes('A &lt;b&gt;Guest&lt;/b&gt;'), 'author escaped');
  assert.ok(r.html.includes('href="https://maps.google.com/?cid=1"'), 'https source linked');
  assert.ok(!r.html.includes('insecure.example') && !r.html.includes('javascript:alert'), 'unsafe source URL never rendered');
  assert.ok(r.html.includes('Google review') && r.html.includes('Yelp'), 'source labels rendered');
  assert.ok(r.html.includes('role="img" aria-label="5 out of 5 stars"'), 'rating has accessible label');

  const empty = await serve(payload({ reviews: [] }), menu());
  assert.ok(!empty.html.includes('data-ln-mod="reviews"') && !empty.html.includes('id="reviews"'), 'empty reviews remove whole section');
  const off = await serve(payload({ modules: { ...Object.fromEntries(SECTION_MODULES.map(k => [k, k !== 'reviews'])), reviews: false } }), menu());
  assert.ok(!off.html.includes('data-ln-mod="reviews"'), 'reviews module off removes section');
}

// 6. Loyalty popup: markup only when enabled, styles, escaping, defaults, client script.
{
  const on = await serve(popupPayload(), menu());
  assert.ok(on.html.includes('data-ln-lp') && on.html.includes('data-style="center"'), 'popup markup present when enabled');
  assert.ok(on.html.includes('id="ln-lp-title"') && on.html.includes('data-ln-lp-form'), 'dialog and form present');
  assert.ok(on.html.includes('data-show-entry="1"') && on.html.includes('data-show-repeat="0"'), 'show flags rendered');
  assert.ok(on.html.includes('Sweet deals') && on.html.includes('Sign me up'), 'popup copy from payload');
  assert.ok(on.html.includes('name="website"') && on.html.includes('name="elapsed"'), 'honeypot and elapsed fields');
  assert.ok(on.html.includes('action="/api/loyalty"'), 'form posts same-origin');
  assert.ok(on.html.includes('<input type="hidden" name="location" value="main">'), 'single location submitted without a select');
  const multi = await serve(payload({
    locations: [
      { slug: 'main', name: 'Downtown', status: 'open', address: ADDRESS, phone: PHONE, email: EMAIL, hours: hours(), holidays: [], specials: [] },
      { slug: 'north', name: 'North Side', status: 'open', address: ADDRESS, phone: PHONE, email: EMAIL, hours: hours(), holidays: [], specials: [] },
    ],
    loyalty_popup: popupPayload().loyalty_popup,
  }), menu());
  assert.ok(multi.html.includes('<option value="main">Downtown</option>') && multi.html.includes('<option value="north">North Side</option>'), 'multi-location select from payload');
  assert.ok(!builtHtml.includes('test-secret-current') && !builtHtml.includes('portal.example'), 'secret and portal host absent from built HTML');
  assert.ok(on.html.includes('<script src="/ln-popup.js?v=1" defer></script>'), 'popup client script included');

  const birthday = await serve(popupPayload({ style: 'birthday' }), menu());
  assert.ok(birthday.html.includes('ln-lp--birthday') && birthday.html.includes('data-ln-lp-open'), 'birthday trigger present');
  const corner = await serve(popupPayload({ style: 'corner' }), menu());
  assert.ok(corner.html.includes('ln-lp--corner'), 'corner style renders');

  const escaped = await serve(popupPayload({ heading: '<img src=x onerror=1>', body: '<b>body</b>', button: '<i>Go</i>', success: '<u>Done</u>' }), menu());
  assert.ok(escaped.html.includes('&lt;img src=x onerror=1&gt;') && !escaped.html.includes('<img src=x onerror=1>'), 'popup heading escaped');
  assert.ok(escaped.html.includes('&lt;b&gt;body&lt;/b&gt;') && escaped.html.includes('&lt;i&gt;Go&lt;/i&gt;') && escaped.html.includes('&lt;u&gt;Done&lt;/u&gt;'), 'popup copy escaped');

  const defaults = await serve(popupPayload({ heading: '', body: '', button: '', success: '' }), menu());
  assert.ok(defaults.html.includes('Join the club') && defaults.html.includes('Sign up for specials, events and news.'), 'popup fallback copy');

  const off = await serve(payload({ loyalty_popup: { on: false, style: 'center' } }), menu());
  assert.ok(!off.html.includes('data-ln-lp'), 'popup off renders no markup');
  const modOff = await serve(popupPayload(), menu());
  // modules.loyalty false only, popup config still on
  const noMod = await serve(payload({ modules: { ...Object.fromEntries(SECTION_MODULES.map(k => [k, k !== 'loyalty'])), loyalty: false }, loyalty_popup: { on: true, style: 'center' } }), menu());
  assert.ok(!noMod.html.includes('data-ln-lp'), 'modules.loyalty false hides popup');

  const js = await serve(popupPayload(), menu(), '/ln-popup.js');
  assert.equal(js.status, 200);
  assert.ok(js.html.includes('ms_lp_seen:') && js.html.includes('ms_lp_joined:') && js.html.includes('ln_preview'), 'client script has storage keys and preview guard');
  assert.ok(!js.html.includes('test-secret-current') && !js.html.includes('/api/site-submit'), 'client script has no secret or direct Mother Sauce call');
  const reLine = js.html.split('\n').find(l => l.includes('.test(payload.email)'));
  assert.ok(reLine, 'client script validates email');
  const re = eval(reLine.match(/(\/.*\/i)/)[1]);
  assert.ok(re.test('sam@example.com'), 'client email regex accepts s in local part');
  assert.ok(re.test('pat@example.com.au'), 'client email regex accepts multi-label domain');
  assert.ok(!re.test('nope') && !re.test('a@b'), 'client email regex rejects invalid addresses');
}

// 7. /api/loyalty proxy: validation, honeypot, forwarding with secret, error mapping.
{
  const post = (body) => serve(payload(), menu(), '/api/loyalty', { method: 'POST', headers: { 'content-type': 'application/json' }, body: typeof body === 'string' ? body : JSON.stringify(body) });
  const good = { name: 'Pat Guest', email: 'pat@example.com', phone: '(405) 555-0100', birthday: '1990-05-04', location: 'main', consent: true, website: '', elapsed: 5000 };

  const wrongMethod = await serve(payload(), menu(), '/api/loyalty');
  assert.equal(wrongMethod.status, 405, 'GET /api/loyalty rejected');

  submitCalls = [];
  const bad = await post({ ...good, email: 'nope' });
  assert.equal(bad.status, 400, 'invalid email rejected');
  assert.equal(submitCalls.length, 0, 'nothing forwarded on validation error');

  const noConsent = await post({ ...good, consent: false });
  assert.equal(noConsent.status, 400, 'missing consent rejected');
  assert.equal(submitCalls.length, 0);

  const honeypot = await post({ ...good, website: 'http://spam.example' });
  assert.equal(honeypot.status, 200);
  assert.equal(JSON.parse(honeypot.html).ok, true);
  assert.equal(submitCalls.length, 0, 'honeypot dropped without forwarding');

  const big = await post({ ...good, name: 'x'.repeat(9000) });
  assert.equal(big.status, 413, 'oversized body rejected');

  submitCalls = [];
  submitReply = () => new Response(JSON.stringify({ ok: true, id: 77 }), { status: 201, headers: { 'content-type': 'application/json' } });
  const ok = await post(good);
  assert.equal(ok.status, 200);
  assert.deepEqual(JSON.parse(ok.html), { ok: true });
  assert.equal(submitCalls.length, 1, 'forwarded once');
  const call = submitCalls[0];
  assert.equal(call.url, 'https://portal.example/api/site-submit/v1/loyalty-member');
  assert.equal(call.init.method, 'POST');
  assert.equal(call.init.headers.authorization, 'Bearer test-secret-current', 'current secret sent server-side');
  assert.ok(call.init.headers['idempotency-key'], 'idempotency key sent');
  const sent = JSON.parse(call.init.body);
  assert.equal(sent.site, 'test-site');
  assert.equal(sent.data.email, 'pat@example.com');
  assert.equal(sent.data.location, 'main');
  assert.equal(sent.data.consent, true);
  assert.equal(sent.data.birthday, '1990-05-04');

  submitReply = () => new Response(JSON.stringify({ ok: false, error: 'Please check the form.' }), { status: 400, headers: { 'content-type': 'application/json' } });
  const upstream400 = await post(good);
  assert.equal(upstream400.status, 400, 'upstream 400 maps to 400');
  assert.equal(JSON.parse(upstream400.html).error, 'Please check the form.');

  submitReply = () => new Response('{}', { status: 429, headers: { 'content-type': 'application/json' } });
  const upstream429 = await post(good);
  assert.equal(upstream429.status, 429, 'upstream 429 maps to 429');
}

fs.rmSync(tmp, { recursive: true, force: true });
console.log('site-template: ok (' + SECTION_FILES.length + ' section partials, token contract, zero-interaction acceptance 1-6, no facts in built HTML)');
