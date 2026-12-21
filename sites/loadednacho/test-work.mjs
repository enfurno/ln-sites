// Homepage work showcase: approved Option 1 Expand-in-Place Flip Deck (seven client slots:
// five live clients + two previews), Selected work / Live clients filter wording, real full-page
// captures, keyboard/tap flip + reduced-motion handling, and the refreshed Mother Sauce capture.
import assert from 'node:assert/strict';
import crypto from 'crypto';
import fs from 'fs';
import path from 'path';

const root = path.dirname(new URL(import.meta.url).pathname);
const pub = path.join(root, 'public');
const html = fs.readFileSync(path.join(pub, 'index.html'), 'utf8');
const css = fs.readFileSync(path.join(pub, 'assets/home.css'), 'utf8');
const js = fs.readFileSync(path.join(pub, 'assets/home.js'), 'utf8');

// Old peek-pan card track is gone.
assert.ok(!/<a class="proj/.test(html), 'old peek-pan project cards removed from homepage');
assert.ok(!/class="projects"/.test(html), 'old projects scroller removed');
assert.match(html, /id="workFlipDeck"/, 'flip deck container exists');
assert.match(html, /data-work-filter="all"[^>]*>Selected work<\/button>/, 'Selected work filter present');
assert.match(html, /data-work-filter="live"[^>]*>Live clients<\/button>/, 'Live clients filter present');
assert.match(html, /aria-label="Selected client websites"/, 'flip deck has an accessible label');

// Project data in home.js.
const block = (js.match(/var PROJECTS = (\[[\s\S]*?\n  \]);/) || [])[1] || '';
assert.ok(block, 'PROJECTS data found in home.js');
const projects = new Function('return ' + block)();
assert.equal(projects.length, 7, 'seven client slots in the flip deck');
const ids = projects.map(p => p.id);
assert.deepEqual(ids, ['meiji', 'cove', 'feast', 'toc', 'jerky', 'canrocks', 'rexters'], 'client slot order');
assert.equal(projects.filter(p => p.kind === 'live').length, 5, 'five live clients');
assert.equal(projects.filter(p => p.kind === 'preview').length, 2, 'two preview builds');
assert.equal(projects.filter(p => p.kind === 'live').length, 5, 'filters can show only live clients');

// Filtering actually hides preview cards and restores all seven slots.
const filterSrc = (js.match(/function applyWorkFilter\(mode\)\{[\s\S]*?\n  \}/) || [''])[0];
assert.ok(filterSrc, 'applyWorkFilter found in home.js');
{
  const slots = projects.map(p => {
    const classes = new Set();
    return {
      id: p.id,
      getAttribute: n => n === 'data-kind' ? p.kind : null,
      classList: {
        toggle: (name, force) => { if (force) classes.add(name); else classes.delete(name); },
        contains: name => classes.has(name)
      }
    };
  });
  const buttons = ['all', 'live'].map(mode => {
    const attrs = { 'data-work-filter': mode };
    return { getAttribute: n => attrs[n], setAttribute: (n, v) => { attrs[n] = v; } };
  });
  const deck = { querySelectorAll: sel => sel === '.fd-slot' ? slots : [] };
  const applyWorkFilter = new Function('fBtns', 'deckWrap', 'setSlotActive', filterSrc + '; return applyWorkFilter;')(buttons, deck, () => {});
  applyWorkFilter('live');
  assert.deepEqual(
    slots.filter(s => !s.classList.contains('is-hidden')).map(s => s.id),
    projects.filter(p => p.kind === 'live').map(p => p.id),
    'Live clients keeps only the five live client cards visible'
  );
  assert.equal(buttons.find(b => b.getAttribute('data-work-filter') === 'live').getAttribute('aria-pressed'), 'true', 'Live clients filter pressed');
  applyWorkFilter('all');
  assert.deepEqual(
    slots.filter(s => !s.classList.contains('is-hidden')).map(s => s.id),
    ids,
    'Selected work restores all seven cards'
  );
  assert.equal(buttons.find(b => b.getAttribute('data-work-filter') === 'all').getAttribute('aria-pressed'), 'true', 'Selected work filter pressed');
}

// Live clients point at live sites with live wording; previews stay marked Preview.
const live = { meiji: 'https://meijiok.com/', cove: 'https://catfishcove.co', feast: 'https://feastbuffetok.com', toc: 'https://tasteofchinaok.com', jerky: 'https://uptownjerky.com' };
for (const p of projects) {
  assert.match(p.url, /^https:\/\//, p.id + ' opens an https URL');
  assert.ok(fs.existsSync(path.join(pub, p.logoDark.replace(/^\//, ''))), p.id + ' dark logo exists');
  assert.ok(fs.existsSync(path.join(pub, p.logoLight.replace(/^\//, ''))), p.id + ' light logo exists');
  assert.ok(fs.existsSync(path.join(pub, p.shot.replace(/^\//, ''))), p.id + ' full-page capture exists');
  if (p.kind === 'live') {
    assert.equal(p.url, live[p.id], p.id + ' links to its live site');
    assert.equal(p.kindLabel, 'Live client', p.id + ' is labelled Live client');
    assert.equal(p.cta, 'View live site', p.id + ' says View live site');
  } else {
    assert.equal(p.kindLabel, 'Preview', p.id + ' stays labelled Preview');
  }
}
assert.equal(projects[0].id, 'meiji', 'Meiji is the first flip card');
assert.equal(projects[0].loc, 'Midwest City, OK', 'Meiji location');
assert.equal(projects.find(p => p.id === 'feast').loc, '2 locations', 'Feast notes two locations');
assert.equal(projects.find(p => p.id === 'toc').loc, 'South OKC', 'Taste of China location');
assert.equal(projects.find(p => p.id === 'jerky').loc, 'Oklahoma', 'Uptown Jerky location');
assert.match(projects.find(p => p.id === 'canrocks').url, /canrocks\.loadednacho\.com/, 'CanRocks preview URL');
assert.match(projects.find(p => p.id === 'rexters').url, /rexters-preview\.loadednacho\.workers\.dev/, 'Rexter\'s preview URL');

// Seven full-page captures exist.
for (const id of ['meiji', 'cove', 'canrocks', 'jerky', 'feast', 'toc', 'rexters']) {
  assert.ok(fs.existsSync(path.join(pub, 'assets/img/work-' + id + '-full.webp')), 'asset exists: work-' + id + '-full.webp');
}

// Flip deck interaction: keyboard Enter/Space, close button, Escape, tap/click, auto-glide.
for (const needle of ["addEventListener('keydown'", "e.key === 'Enter'", "closeBtn.focus()", "e.key === 'Escape'", "classList.toggle('is-active'", 'createAutoScroller', 'prefers-reduced-motion', 'data-work-filter']) {
  assert.ok(js.includes(needle), 'home.js handles ' + needle);
}
assert.ok(!/Preview only/.test(js), 'preview-only form stub removed');

// Report modal uses a native dialog and the deck Escape handler yields while it is open.
assert.match(html, /<dialog class="modal" id="rxModal"/, 'report modal is a native dialog');
assert.ok(js.includes('modal.showModal') && js.includes('modal.close()'), 'report dialog opens and closes natively');
assert.match(js, /if\(e\.key === 'Escape' && activeSlot && \(!modal \|\| !modal\.open\)\)/, 'deck Escape ignores Escape while a report is open');
assert.match(css, /@media \(max-width:1120px\)\{[\s\S]*?nav\.ln-nav,\.head-acts \.btn\{display:none\}/, 'desktop header collapses to the drawer by 1120px');

// CSS: expand-in-place flip deck, reduced motion, mobile single column, no horizontal overflow.
assert.match(css, /\.fd-grid\{[\s\S]*?display:grid;grid-template-columns:repeat\(4,minmax\(0,1fr\)\)/, 'four-column flip deck on desktop');
assert.match(css, /\.fd-slot\.is-active \.fd-card\{[\s\S]*?width:420px;height:444px;/, 'active card grows in place');
assert.match(css, /\.fd-slot\.is-active \.fd-inner\{transform:rotateY\(180deg\)\}/, 'active card flips');
assert.match(css, /@media \(max-width:720px\)\{[\s\S]*?\.fd-grid\{grid-template-columns:1fr/, 'flip deck stacks to one column on phones');
assert.match(css, /@media \(prefers-reduced-motion:reduce\)\{[\s\S]*?\.fd-slot\.is-active \.fd-inner\{transform:none!important\}/, 'reduced motion skips the flip transform');
assert.match(css, /\.fd-slot\.is-instant \.fd-card,/, 'deep-link screenshots swap instantly');

// Refreshed Mother Sauce capture from Dot's 2026-12-21 Engraved v1.81.670 refresh.
const msPath = path.join(pub, 'assets/img/ms/ms-dashboard-hero.webp');
const msHash = crypto.createHash('sha256').update(fs.readFileSync(msPath)).digest('hex');
assert.equal(msHash, 'e1c3ed3a7a36fe8e8dbfa41e2c47c251ca20c73f7db11f82444d4e730ed89ff5', 'Mother Sauce hero is the refreshed capture');
assert.match(html, /src="\/assets\/img\/ms\/ms-dashboard-hero\.webp\?v=9"/, 'homepage uses the refreshed Mother Sauce capture');
assert.match(html, /alt="Mother Sauce Home dashboard with sample data: KPI cards, 7-day visits chart, and today's hours"/, 'refreshed capture has alt text');

console.log('loadednacho work: flip deck, filters, captures, keyboard/reduced motion and refreshed Mother Sauce capture pass');
