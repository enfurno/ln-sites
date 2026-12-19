// Proves Catfish Cove ships no dead ordering control or placeholder, every in-page
// anchor target exists, and the home deal cards land on real /menu anchors.
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';

const dir = new URL('./public/', import.meta.url);
const pages = ['index.html', '404.html', 'careers.html', 'contact.html', 'crab-legs.html', 'menu.html'];
const html = Object.fromEntries(await Promise.all(pages.map(async f => [f, await fs.readFile(new URL(f, dir), 'utf8')])));

// No placeholder or dead control anywhere in the static markup or app script.
const app = await fs.readFile(new URL('assets/app.js', dir), 'utf8');
for (const [name, s] of [...Object.entries(html), ['assets/app.js', app]]) {
  assert.ok(!/href\s*=\s*["']#["']/i.test(s), name + ': no dead href="#" link');
  assert.ok(!/data-placeholder\s*=\s*["']ordering["']/i.test(s), name + ': no ordering placeholder marker');
  assert.ok(!/data-order-link/i.test(s), name + ': no dead order-link control');
  assert.ok(!/coming soon/i.test(s), name + ': no coming-soon ordering copy');
}

// Every same-page #anchor resolution exists on the page it appears on.
for (const [name, s] of Object.entries(html)) {
  const ids = new Set([...s.matchAll(/\bid\s*=\s*"([^"]+)"/g)].map(m => m[1]));
  for (const m of s.matchAll(/\bhref\s*=\s*"#([^"]*)"/g)) {
    const target = m[1];
    assert.ok(target && ids.has(target), `${name}: anchor #${target} has no matching id`);
  }
}

// Deal cards on the home page point at real targets on /menu (works with JS off).
const menuIds = new Set([...html['menu.html'].matchAll(/\bid\s*=\s*"([^"]+)"/g)].map(m => m[1]));
const deals = [...html['index.html'].matchAll(/<a[^>]*\bclass="deal\b[^>]*>/g)].map(m => m[0]);
assert.equal(deals.length, 5, 'five deal cards on the home page');
for (const tag of deals) {
  const href = tag.match(/\bhref="([^"]+)"/);
  assert.ok(href, 'deal card has an href');
  const m = href[1].match(/^\/menu#(.+)$/);
  assert.ok(m, 'deal card falls back to /menu#anchor: ' + href[1]);
  assert.ok(menuIds.has(m[1]), '/menu contains ' + m[1]);
}

console.log('cove ordering: no dead ordering control or placeholder, all anchors resolve, deal cards land on /menu');
