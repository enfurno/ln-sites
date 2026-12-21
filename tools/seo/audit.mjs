// node tools/seo/audit.mjs [site ...] [--pretty]
//
// Read-only on-page SEO scan over the built public/ HTML of the managed sites.
// Prints JSON only; writes nothing, fetches nothing, edits nothing.
//
//   per site:  { site, base, dir, pages: [ { url, file, findings: [ ... ] } ], counts }
//   finding:   { id, kind, file, line, current, proposed, confidence, summary }
//
// confidence "safe" means the fix is a tag or attribute change, or a pure trim that
// invents no words, so the biweekly routine may apply it without a copy decision.
// Anything that needs new or reworded visible copy is "content" and is never applied.
//
// Page discovery: homepage first, then sitemap.xml order; internal links are followed
// only when a site has no sitemap. Cap 40 pages per site.

import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';

const ROOT = process.cwd();
const CAP = 40;
const DESCRIPTION_MIN = 50;
const DESCRIPTION_MAX = 160;
const TITLE_MAX = 65;
const TITLE_MIN = 12;

// The four sites this pipeline owns. Uptown Jerky is Wix, feast and toc never deploy,
// and CanRocks is excluded from SEO on purpose (Eric, 2026-12-07).
const SITES = ['loadednacho', 'meiji', 'cove', 'rexters'];

const cfgAll = JSON.parse(fs.readFileSync(path.join(ROOT, 'tools/sites.config.json'), 'utf8'));

const decode = s => String(s)
  .replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>')
  .replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/&nbsp;/g, ' ');

const esc = s => String(s).replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

const lineOf = (src, index) => src.slice(0, index).split('\n').length;

const attr = (tag, name) => {
  const m = tag.match(new RegExp('\\s' + name + '\\s*=\\s*("([^"]*)"|\'([^\']*)\'|([^\\s>]+))', 'i'));
  return m ? decode(m[2] ?? m[3] ?? m[4] ?? '') : null;
};

const tagText = (src, re) => {
  const m = src.match(re);
  return m ? decode(m[1]).replace(/\s+/g, ' ').trim() : null;
};

// One stable id per site + check + page, so a fix applied once is never applied twice.
const idFor = (site, kind, file) =>
  crypto.createHash('sha1').update(site + '|' + kind + '|' + file).digest('hex').slice(0, 12);

const urlFor = (base, file) => {
  let rel = file.replace(/^public\//, '');
  if (rel === 'index.html') rel = '';
  else if (rel.endsWith('/index.html')) rel = rel.slice(0, -'index.html'.length);
  return base.replace(/\/$/, '') + '/' + rel;
};

const pathOf = url => {
  try { return new URL(url).pathname.replace(/\/+$/, '') || '/'; } catch { return null; }
};

const fileForPath = (pubDir, pathname) => {
  const clean = pathname.replace(/^\/+|\/+$/g, '');
  const candidates = clean === ''
    ? ['index.html']
    : [clean + '.html', clean + '/index.html', clean];
  for (const c of candidates) {
    const full = path.join(pubDir, c);
    if (fs.existsSync(full) && fs.statSync(full).isFile()) return full;
  }
  return null;
};

// A clean word-boundary trim into range, or null when no such trim exists.
const trimDescription = text => {
  if (!text || text.length <= DESCRIPTION_MAX) return null;
  let cut = text.slice(0, DESCRIPTION_MAX + 1);
  const space = cut.lastIndexOf(' ');
  if (space < DESCRIPTION_MIN) return null;
  cut = cut.slice(0, space).replace(/[\s,;:.–—-]+$/, '');
  if (cut.length < DESCRIPTION_MIN || cut.length > DESCRIPTION_MAX) return null;
  return cut;
};

const firstLdJson = src => {
  const out = [];
  const re = /<script[^>]*type\s*=\s*["']application\/ld\+json["'][^>]*>([\s\S]*?)<\/script>/gi;
  let m;
  while ((m = re.exec(src))) out.push({ body: m[1], index: m.index });
  return out;
};

const typesOf = node => {
  const out = new Set();
  const walk = v => {
    if (!v || typeof v !== 'object') return;
    if (Array.isArray(v)) return v.forEach(walk);
    if (v['@type']) [].concat(v['@type']).forEach(t => out.add(String(t)));
    for (const k of Object.keys(v)) walk(v[k]);
  };
  walk(node);
  return out;
};

const BUSINESS_TYPES = ['LocalBusiness', 'Restaurant', 'FoodEstablishment', 'SeafoodRestaurant', 'ProfessionalService', 'Store', 'StorageFacility', 'SelfStorage'];

function pagesOfSite(site, entry) {
  const pubDir = path.join(ROOT, entry.dir);
  const base = String(entry.base).replace(/\/$/, '');
  const redirects = new Set(Object.keys(entry.pages_redirect || {}));
  const pages = [];
  const seen = new Set();

  const add = (file, url) => {
    if (!file || seen.has(file) || pages.length >= CAP) return;
    const p = pathOf(url);
    if (p && redirects.has(p)) return;
    seen.add(file);
    pages.push({ file, url });
  };

  // Homepage always first.
  const home = fileForPath(pubDir, '/');
  if (home) add(home, base + '/');

  // Then sitemap order.
  const sitemap = path.join(pubDir, 'sitemap.xml');
  if (fs.existsSync(sitemap)) {
    const xml = fs.readFileSync(sitemap, 'utf8');
    for (const m of xml.matchAll(/<loc>\s*([^<\s]+)\s*<\/loc>/gi)) {
      const url = decode(m[1]);
      let pathname;
      try { pathname = new URL(url).pathname; } catch { continue; }
      if (new URL(url).host.replace(/^www\./, '') !== new URL(base).host.replace(/^www\./, '')) continue;
      const file = fileForPath(pubDir, pathname);
      if (file) add(file, url);
    }
  }

  // No sitemap: follow internal links from the homepage, breadth first.
  if (!fs.existsSync(sitemap) && home) {
    const queue = [pages[0]];
    while (queue.length && pages.length < CAP) {
      const { file, url } = queue.shift();
      const src = fs.readFileSync(file, 'utf8');
      for (const m of src.matchAll(/<a\b[^>]*href\s*=\s*["']([^"'#]+)["']/gi)) {
        let href = decode(m[1]);
        if (/^(mailto:|tel:|javascript:|#)/i.test(href)) continue;
        let abs;
        try { abs = new URL(href, url).toString(); } catch { continue; }
        const host = new URL(abs).host.replace(/^www\./, '');
        if (host !== new URL(base).host.replace(/^www\./, '')) continue;
        const target = pathOf(abs) || '/';
        if (redirects.has(target)) continue;
        const f = fileForPath(pubDir, target);
        if (!f) continue;
        const before = pages.length;
        add(f, abs);
        if (pages.length > before) queue.push(pages[pages.length - 1]);
      }
    }
  }

  return { pubDir, base, pages };
}

function scanPage(site, page, ctx, findings) {
  const rel = path.relative(ROOT, page.file).split(path.sep).join('/');
  const src = fs.readFileSync(page.file, 'utf8');
  const push = (kind, confidence, line, current, proposed, summary) => {
    findings.push({
      id: idFor(site, kind, rel),
      kind,
      file: rel,
      line,
      current: current == null ? '' : String(current),
      proposed: proposed == null ? '' : String(proposed),
      confidence,
      summary,
      url: page.url,
    });
  };

  // <html lang>
  const htmlTag = src.match(/<html\b[^>]*>/i);
  if (!htmlTag) {
    push('html-missing', 'safe', 1, '', '<html lang="en">', 'No <html> element.');
  } else if (!attr(htmlTag[0], 'lang')) {
    push('html-lang-missing', 'safe', lineOf(src, htmlTag.index), htmlTag[0], htmlTag[0].replace(/<html/i, '<html lang="en"'), 'The <html> element has no lang attribute.');
  }

  // <title>
  const titleMatch = src.match(/<title[^>]*>([\s\S]*?)<\/title>/i);
  const title = titleMatch ? decode(titleMatch[1]).replace(/\s+/g, ' ').trim() : null;
  if (!title) {
    push('title-missing', 'content', titleMatch ? lineOf(src, titleMatch.index) : 1, '', '', 'Page has no <title>; a title needs writing.');
  } else if (title.length > TITLE_MAX) {
    push('title-long', 'content', lineOf(src, titleMatch.index), title, '', title.length + ' characters; shortening it is a copy decision.');
  } else if (title.length < TITLE_MIN) {
    push('title-short', 'content', lineOf(src, titleMatch.index), title, '', title.length + ' characters; extending it is a copy decision.');
  }

  // meta description
  const descTag = src.match(/<meta\b[^>]*name\s*=\s*["']description["'][^>]*>/i);
  const desc = descTag ? (attr(descTag[0], 'content') || '').replace(/\s+/g, ' ').trim() : null;
  if (!desc) {
    push('description-missing', 'content', descTag ? lineOf(src, descTag.index) : 1, '', '', 'No meta description; writing one is a copy decision.');
  } else if (desc.length < DESCRIPTION_MIN) {
    push('description-short', 'content', lineOf(src, descTag.index), desc, '', desc.length + ' characters (min ' + DESCRIPTION_MIN + '); lengthening it needs copy.');
  } else if (desc.length > DESCRIPTION_MAX) {
    const trimmed = trimDescription(desc);
    push('description-long', trimmed ? 'safe' : 'content', lineOf(src, descTag.index), desc, trimmed || '',
      trimmed ? desc.length + ' characters; trim to ' + trimmed.length + ' at a word boundary.'
        : desc.length + ' characters and no clean boundary trim fits; needs copy.');
  }

  // canonical
  const canonTags = [...src.matchAll(/<link\b[^>]*rel\s*=\s*["'][^"']*\bcanonical\b[^"']*["'][^>]*>/gi)];
  const expected = page.url;
  if (canonTags.length === 0) {
    push('canonical-missing', 'safe', lineOf(src, (src.match(/<head[^>]*>/i) || { index: 0 }).index), '', '<link rel="canonical" href="' + esc(expected) + '">', 'No rel=canonical.');
  } else if (canonTags.length > 1) {
    push('canonical-multiple', 'safe', lineOf(src, canonTags[1].index), canonTags.map(t => attr(t[0], 'href')).join(' | '), '<link rel="canonical" href="' + esc(expected) + '">', canonTags.length + ' rel=canonical tags.');
  } else {
    const href = attr(canonTags[0][0], 'href') || '';
    const norm = u => String(u).replace(/^https?:\/\/(www\.)?/i, '').replace(/\/+$/, '').toLowerCase();
    if (norm(href) !== norm(expected)) {
      push('canonical-wrong', 'safe', lineOf(src, canonTags[0].index), href, '<link rel="canonical" href="' + esc(expected) + '">', 'Canonical does not point at this page.');
    }
  }

  // Open Graph
  const og = name => src.match(new RegExp('<meta\\b[^>]*property\\s*=\\s*["\']og:' + name + '["\'][^>]*>', 'i'));
  const ogImage = og('image');
  for (const name of ['url', 'type', 'site_name']) {
    if (og(name)) continue;
    const proposed = name === 'url' ? expected
      : name === 'type' ? (page.url === ctx.base + '/' ? 'website' : 'website')
        : ctx.brand;
    push('og-' + name.replace('_', '-') + '-missing', 'safe',
      lineOf(src, (src.match(/<head[^>]*>/i) || { index: 0 }).index), '',
      '<meta property="og:' + name + '" content="' + esc(proposed) + '">',
      'No og:' + name + '.');
  }

  // twitter:card, only when there is an og:image to show
  if (ogImage && !src.match(/<meta\b[^>]*name\s*=\s*["']twitter:card["']/i)) {
    push('twitter-card-missing', 'safe', lineOf(src, ogImage.index), '',
      '<meta name="twitter:card" content="summary_large_image">',
      'og:image is present but there is no twitter:card.');
  }

  // h1
  const h1s = [...src.matchAll(/<h1\b[^>]*>([\s\S]*?)<\/h1>/gi)];
  if (h1s.length === 0) {
    push('h1-missing', 'content', 1, '', '', 'No <h1>; choosing one is a copy decision.');
  } else if (h1s.length > 1) {
    push('h1-multiple', 'content', lineOf(src, h1s[1].index), h1s.map(h => decode(h[1]).replace(/<[^>]+>/g, '').trim()).join(' | '), '',
      h1s.length + ' <h1> elements; deciding which stays is a copy decision.');
  }

  // JSON-LD
  const blocks = firstLdJson(src);
  for (const b of blocks) {
    try {
      JSON.parse(b.body.replace(/^\s*<!--/, '').replace(/-->\s*$/, ''));
    } catch (e) {
      push('jsonld-parse-error', 'content', lineOf(src, b.index), String(e.message).slice(0, 120), '',
        'A JSON-LD block does not parse; repairing it needs a look at the markup.');
    }
  }
  const types = new Set();
  let parsedAny = false;
  for (const b of blocks) {
    try { typesOf(JSON.parse(b.body.replace(/^\s*<!--/, '').replace(/-->\s*$/, ''))).forEach(t => types.add(t)); parsedAny = true; } catch { /* already reported */ }
  }
  const isHome = pathOf(page.url) === '/';
  if (!blocks.length && isHome) {
    push('jsonld-none', 'content', lineOf(src, (src.match(/<head[^>]*>/i) || { index: 0 }).index), '', '',
      'Homepage has no JSON-LD at all; a business block needs facts and wording.');
  }
  if (parsedAny && isHome && ![...types].some(t => BUSINESS_TYPES.includes(t))) {
    push('jsonld-no-business-type', 'content', lineOf(src, blocks[0].index),
      [...types].join(', ') || '(none)', '',
      'Homepage JSON-LD has no LocalBusiness/Restaurant/FoodEstablishment type.');
  }

  // Images without alt
  const imgs = [...src.matchAll(/<img\b[^>]*>/gi)];
  const noAlt = imgs.filter(m => !/\salt\s*=/i.test(m[0]));
  if (noAlt.length) {
    push('img-no-alt', 'content', lineOf(src, noAlt[0].index), noAlt.length + ' of ' + imgs.length + ' <img> without alt', '',
      'Alt text is copy, not a tag fix.');
  }

  // Internal links that point at nothing in the tree
  const broken = [];
  for (const m of src.matchAll(/<a\b[^>]*href\s*=\s*["']([^"'#]+)["']/gi)) {
    const href = decode(m[1]);
    if (/^(mailto:|tel:|javascript:|#|\/\/)/i.test(href)) continue;
    let abs;
    try { abs = new URL(href, page.url).toString(); } catch { continue; }
    const host = new URL(abs).host.replace(/^www\./, '');
    if (host !== new URL(ctx.base).host.replace(/^www\./, '')) continue;
    const target = pathOf(abs) || '/';
    if (!fileForPath(ctx.pubDir, target)) broken.push(target);
  }
  if (broken.length) {
    const uniq = [...new Set(broken)];
    push('internal-link-broken', 'content', 1, uniq.slice(0, 5).join(', '), '',
      uniq.length + ' internal link target(s) missing from the tree.');
  }

  return { title, desc, types: [...types] };
}

// Use the site's own og:site_name from its pages when the config has no brand,
// so a missing tag is proposed with the brand the rest of the site uses.
function detectBrand(pages, fallback) {
  const counts = new Map();
  for (const page of pages) {
    const src = fs.readFileSync(page.file, 'utf8');
    const m = src.match(/<meta\b[^>]*property\s*=\s*["']og:site_name["'][^>]*>/i);
    const value = m ? (attr(m[0], 'content') || '').trim() : '';
    if (value) counts.set(value, (counts.get(value) || 0) + 1);
  }
  if (!counts.size) return fallback;
  return [...counts.entries()].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))[0][0];
}

function auditSite(site) {
  const entry = cfgAll[site];
  if (!entry) throw new Error('unknown site ' + site);
  const { pubDir, base, pages } = pagesOfSite(site, entry);
  const brand = (entry.brand || detectBrand(pages, entry.worker || site)).toString();
  const ctx = { pubDir, base, brand };
  const out = [];
  const titles = new Map();
  const pageTypes = new Map();

  for (const page of pages) {
    const findings = [];
    const meta = scanPage(site, page, ctx, findings);
    if (meta.title) {
      if (!titles.has(meta.title)) titles.set(meta.title, []);
      titles.get(meta.title).push(page);
    }
    pageTypes.set(page.file, meta.types);
    out.push({ url: page.url, file: path.relative(ROOT, page.file).split(path.sep).join('/'), findings });
  }

  // Duplicated titles are a copy decision: two pages need distinct wording.
  for (const [title, list] of titles) {
    if (list.length < 2) continue;
    for (const page of list.slice(1)) {
      const rel = path.relative(ROOT, page.file).split(path.sep).join('/');
      out.find(p => p.file === rel).findings.push({
        id: idFor(site, 'title-duplicate', rel),
        kind: 'title-duplicate',
        file: rel,
        line: 1,
        current: title,
        proposed: '',
        confidence: 'content',
        summary: 'Title is shared with ' + (list.length - 1) + ' other page(s); distinct wording is a copy decision.',
        url: page.url,
      });
    }
  }

  const findings = out.flatMap(p => p.findings);
  return {
    site,
    base,
    dir: entry.dir,
    pages: out,
    counts: {
      pages: out.length,
      safe: findings.filter(f => f.confidence === 'safe').length,
      content: findings.filter(f => f.confidence === 'content').length,
    },
  };
}

const args = process.argv.slice(2);
const only = args.filter(a => !a.startsWith('--'));
const pretty = args.includes('--pretty');
const targets = only.length ? only : SITES;
const unknown = targets.filter(t => !SITES.includes(t));
if (unknown.length) {
  console.error('unknown site(s): ' + unknown.join(', ') + ' (known: ' + SITES.join(', ') + ')');
  process.exit(2);
}

const sites = [];
for (const site of targets) {
  try {
    sites.push(auditSite(site));
  } catch (e) {
    console.error('audit failed for ' + site + ': ' + e.message);
    process.exit(1);
  }
}

const all = sites.flatMap(s => s.pages.flatMap(p => p.findings));
const summary = {
  sites: sites.length,
  pages: sites.reduce((n, s) => n + s.pages.length, 0),
  findings: all.length,
  safe: all.filter(f => f.confidence === 'safe').length,
  content: all.filter(f => f.confidence === 'content').length,
  by_kind: all.reduce((acc, f) => (acc[f.kind] = (acc[f.kind] || 0) + 1, acc), {}),
  by_site: Object.fromEntries(sites.map(s => [s.site, s.counts])),
};

const result = { generated_at: new Date().toISOString(), root: ROOT, sites, summary };
process.stdout.write(JSON.stringify(result, null, pretty ? 2 : 0) + '\n');
