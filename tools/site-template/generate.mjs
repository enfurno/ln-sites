// Tier A template site generator. Reads brand tokens (exact snake_case shape from
// tools/site-template/README.md) plus the section library, and writes one generated site.
// No business facts are emitted here; every fact is rendered by the worker from Mother Sauce.
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';

const HERE = path.dirname(fileURLToPath(import.meta.url));

export const SECTION_FILES = [
  'hero.html',
  'menu.html',
  'hours-map.html',
  'story.html',
  'gallery.html',
  'reviews.html',
  'loyalty.html',
  'order-reserve.html',
  'careers.html',
  'blog.html',
  'contact.html',
  'footer-credit.html',
];

export const SECTION_MODULES = [
  'hero', 'menu', 'hours', 'story', 'gallery', 'reviews', 'loyalty',
  'ordering', 'reservations', 'applications', 'blog', 'contact', 'footer-credit',
];

const NAV = [
  ['menu', 'menu', 'Menu'],
  ['hours', 'hours', 'Hours & directions'],
  ['story', 'story', 'Story'],
  ['gallery', 'gallery', 'Gallery'],
  ['reviews', 'reviews', 'Reviews'],
  ['loyalty', 'loyalty', 'Loyalty'],
  ['order', 'ordering', 'Order'],
  ['reserve', 'reservations', 'Reserve'],
  ['careers', 'applications', 'Careers'],
  ['blog', 'blog', 'News'],
  ['contact', 'contact', 'Contact'],
];

const IMAGE_SECTIONS = ['menu', 'hours', 'story', 'reviews', 'loyalty', 'order', 'careers', 'blog', 'contact'];

const esc = s => String(s == null ? '' : s)
  .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
const cssUrl = v => 'url(' + JSON.stringify(String(v)) + ')';

function needString(obj, key, label) {
  const v = obj && obj[key];
  if (typeof v !== 'string' || !v.trim()) throw new Error('tokens: ' + label + ' must be a non-empty string');
  if (/^(?:javascript|data):/i.test(v.trim())) throw new Error('tokens: ' + label + ' must be a URL or path, not ' + v.slice(0, 24));
  return v.trim();
}

export function validateTokens(t, label = 'tokens') {
  if (!t || typeof t !== 'object' || Array.isArray(t)) throw new Error(label + ': expected a JSON object');
  const out = {
    logo: needString(t, 'logo', 'logo'),
    palette: {},
    type_pairing: {},
    hero_image: needString(t, 'hero_image', 'hero_image'),
    section_images: {},
    tagline: needString(t, 'tagline', 'tagline'),
    favicon: needString(t, 'favicon', 'favicon'),
    share_image: needString(t, 'share_image', 'share_image'),
  };
  if (!t.palette || typeof t.palette !== 'object' || Array.isArray(t.palette)) throw new Error('tokens: palette must be an object with ink, accent, paper');
  for (const k of ['ink', 'accent', 'paper']) {
    const v = needString(t.palette, k, 'palette.' + k);
    if (!/^#(?:[0-9a-f]{3}|[0-9a-f]{6})$/i.test(v)) throw new Error('tokens: palette.' + k + ' must be a hex colour, got ' + v);
    out.palette[k] = v;
  }
  if (!t.type_pairing || typeof t.type_pairing !== 'object' || Array.isArray(t.type_pairing)) throw new Error('tokens: type_pairing must be an object with heading and body');
  for (const k of ['heading', 'body']) out.type_pairing[k] = needString(t.type_pairing, k, 'type_pairing.' + k);
  if (!t.section_images || typeof t.section_images !== 'object' || Array.isArray(t.section_images)) throw new Error('tokens: section_images must be an object');
  for (const k of IMAGE_SECTIONS) out.section_images[k] = needString(t.section_images, k, 'section_images.' + k);
  if (!Array.isArray(t.section_images.gallery) || !t.section_images.gallery.length) throw new Error('tokens: section_images.gallery must be a non-empty array of URLs');
  out.section_images.gallery = t.section_images.gallery.map((v, i) => {
    if (typeof v !== 'string' || !v.trim()) throw new Error('tokens: section_images.gallery[' + i + '] must be a URL');
    if (/^(?:javascript|data):/i.test(v.trim())) throw new Error('tokens: section_images.gallery[' + i + '] must be a URL or path');
    return v.trim();
  });
  return out;
}

export function loadTokens(file) {
  let raw;
  try { raw = fs.readFileSync(file, 'utf8'); }
  catch (e) { throw new Error('cannot read tokens file ' + file + ': ' + e.message); }
  let json;
  try { json = JSON.parse(raw); }
  catch (e) { throw new Error('tokens file ' + file + ' is not valid JSON: ' + e.message); }
  return validateTokens(json, file);
}

export function tokensCss(t) {
  const headFont = JSON.stringify(t.type_pairing.heading) + ', Georgia, "Times New Roman", serif';
  const bodyFont = JSON.stringify(t.type_pairing.body) + ', system-ui, -apple-system, "Segoe UI", Arial, sans-serif';
  const lines = [
    '/* Generated from the brand token JSON. Do not edit by hand; edit the tokens instead. */',
    ':root {',
    '  --ink: ' + t.palette.ink + ';',
    '  --accent: ' + t.palette.accent + ';',
    '  --paper: ' + t.palette.paper + ';',
    '  --font-heading: ' + headFont + ';',
    '  --font-body: ' + bodyFont + ';',
    '  --img-hero: ' + cssUrl(t.hero_image) + ';',
  ];
  for (const k of IMAGE_SECTIONS) lines.push('  --img-' + k + ': ' + cssUrl(t.section_images[k]) + ';');
  t.section_images.gallery.slice(0, 3).forEach((url, i) => lines.push('  --img-gallery-' + (i + 1) + ': ' + cssUrl(url) + ';'));
  lines.push('}', '');
  return lines.join('\n');
}

function fontsUrl(t) {
  const fams = [...new Set([t.type_pairing.heading, t.type_pairing.body])];
  const q = fams.map(f => 'family=' + encodeURIComponent(f).replace(/%20/g, '+') + ':wght@400;600;700').join('&');
  return 'https://fonts.googleapis.com/css2?' + q + '&display=swap';
}

export function buildIndexHtml({ slug, tokens, base }) {
  const sectionsDir = path.join(HERE, 'sections');
  const sections = SECTION_FILES.map(file => {
    const raw = fs.readFileSync(path.join(sectionsDir, file), 'utf8');
    return raw.replaceAll('__TAGLINE__', esc(tokens.tagline)).replaceAll('__SLUG__', encodeURIComponent(slug));
  });
  const mainSections = sections.filter((_, i) => SECTION_FILES[i] !== 'footer-credit.html').join('\n');
  const footer = sections[SECTION_FILES.indexOf('footer-credit.html')];
  const nav = NAV.map(([id, mod, label]) => '<a data-ln-mod="' + mod + '" href="#' + id + '">' + label + '</a>').join('');
  const origin = String(base || '').replace(/\/$/, '');
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title data-ln-title>Welcome</title>
<meta name="description" content="${esc(tokens.tagline)}">
<meta property="og:title" content="${esc(tokens.tagline)}">
<meta property="og:description" content="${esc(tokens.tagline)}">
<meta property="og:type" content="website">
<meta property="og:url" content="${esc(origin)}/">
<meta property="og:image" content="${esc(tokens.share_image)}">
<meta name="twitter:card" content="summary_large_image">
<meta name="twitter:title" content="${esc(tokens.tagline)}">
<meta name="twitter:description" content="${esc(tokens.tagline)}">
<meta name="twitter:image" content="${esc(tokens.share_image)}">
<meta name="theme-color" content="${esc(tokens.palette.ink)}">
<link rel="canonical" href="${esc(origin)}/">
<link rel="icon" href="${esc(tokens.favicon)}">
<link rel="preconnect" href="https://fonts.googleapis.com">
<link rel="preconnect" href="https://fonts.gstatic.com" crossorigin>
<link href="${esc(fontsUrl(tokens))}" rel="stylesheet">
<link rel="stylesheet" href="/assets/tokens.css">
<link rel="stylesheet" href="/assets/styles.css">
<script type="application/ld+json" data-ln-hours-ld>{"@context":"https://schema.org","@type":"Restaurant"}</script>
</head>
<body>
<a class="skip" href="#main">Skip to content</a>
<header class="site-header">
  <div class="wrap header-in">
    <a class="brand" href="#top">
      <img src="${esc(tokens.logo)}" alt="" width="160" height="40">
      <span class="brand-name" data-ln-name>Your restaurant</span>
    </a>
    <nav class="site-nav" aria-label="Main">${nav}</nav>
  </div>
</header>
<main id="main">
${mainSections}
</main>
${footer}
<div data-ln-loyalty-popup></div>
<script src="/ln-hours.js?v=1" defer></script>
<script src="/ln-popup.js?v=1" defer></script>
</body>
</html>
`;
}

export function renderTemplateSite({ root, slug, tokens, base }) {
  const srcDir = path.join(HERE);
  const siteDir = path.join(root, 'sites', slug);
  const pubDir = path.join(siteDir, 'public');
  const assetsDir = path.join(pubDir, 'assets');
  fs.mkdirSync(assetsDir, { recursive: true });

  const worker = fs.readFileSync(path.join(srcDir, 'worker.js'), 'utf8')
    .replaceAll('__SLUG__', slug)
    .replaceAll('__BASE__', String(base).replace(/^https?:\/\//, ''));
  fs.writeFileSync(path.join(siteDir, 'worker.js'), worker);
  fs.copyFileSync(path.join(srcDir, 'styles.css'), path.join(assetsDir, 'styles.css'));
  fs.copyFileSync(path.join(srcDir, 'ln-mark.png'), path.join(assetsDir, 'ln-mark.png'));
  fs.writeFileSync(path.join(assetsDir, 'tokens.css'), tokensCss(tokens));
  fs.writeFileSync(path.join(pubDir, 'index.html'), buildIndexHtml({ slug, tokens, base }));
  fs.writeFileSync(path.join(pubDir, '_headers'), '/*\n  X-Content-Type-Options: nosniff\n  X-Robots-Tag: noindex\n');
  return siteDir;
}
