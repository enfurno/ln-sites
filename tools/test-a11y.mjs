// Loaded Nacho and Meiji accessibility guards: one main landmark, a skip link
// to it before the main content, and Loaded Nacho light-theme text colours at AA.
import fs from 'fs';
import path from 'path';
import assert from 'node:assert/strict';

const root = path.join(path.dirname(new URL(import.meta.url).pathname), '..');
const pages = [];
for (const dir of ['sites/loadednacho/public', 'sites/meiji/public', 'sites/meiji/public/blog']) {
  for (const f of fs.readdirSync(path.join(root, dir)).filter(n => n.endsWith('.html'))) pages.push(path.join(dir, f));
}

for (const rel of pages) {
  const html = fs.readFileSync(path.join(root, rel), 'utf8');
  const bodyAt = html.search(/<body\b/i);
  assert.ok(bodyAt >= 0, rel + ': has a body');
  const afterBody = html.slice(bodyAt);
  const skip = afterBody.match(/<a\b[^>]*class="[^"]*\bskip-link\b[^"]*"[^>]*href="#main"[^>]*>/i);
  assert.ok(skip, rel + ': has a skip link to #main');
  const skipAt = afterBody.indexOf(skip[0]);
  const main = afterBody.match(/<main\b[^>]*>/i);
  assert.ok(main && /\bid="main"/.test(main[0]), rel + ': has <main id="main">');
  const mainAt = afterBody.indexOf(main[0]);
  assert.ok(mainAt > skipAt, rel + ': skip link comes before main');
  assert.equal((afterBody.match(/<main\b/gi) || []).length, 1, rel + ': exactly one main landmark');
  assert.equal((afterBody.match(/<\/main>/gi) || []).length, 1, rel + ': main is closed');
  const mainEnd = afterBody.indexOf('</main>');
  const footerAt = afterBody.search(/<footer\b/i);
  assert.ok(footerAt > mainAt && footerAt > mainEnd, rel + ': footer sits outside main');
}

const hex = h => [1, 3, 5].map(i => parseInt(h.slice(i, i + 2), 16));
const lum = c => {
  const f = v => { v /= 255; return v <= 0.04045 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4); };
  return 0.2126 * f(c[0]) + 0.7152 * f(c[1]) + 0.0722 * f(c[2]);
};
const ratio = (a, b) => { const la = lum(a), lb = lum(b); return (Math.max(la, lb) + 0.05) / (Math.min(la, lb) + 0.05); };

const theme = fs.readFileSync(path.join(root, 'sites/loadednacho/public/assets/theme.css'), 'utf8');
const light = (theme.match(/\[data-theme=light\]\{([^}]*)\}/) || [])[1] || '';
const v = name => {
  const m = light.match(new RegExp('--' + name + ':(#[0-9a-fA-F]{6})'));
  assert.ok(m, 'light palette defines --' + name);
  return m[1];
};
const bg = v('bg'), bg2 = v('bg2');
for (const name of ['orange', 'yellow', 'lime', 'pink', 'mute']) {
  for (const back of [bg, bg2]) {
    const r = ratio(hex(v(name)), hex(back));
    assert.ok(r >= 4.5, `light --${name} ${v(name)} on ${back} is ${r.toFixed(2)}:1, needs 4.5`);
  }
}
const brand = (theme.match(/\[data-theme=light\] \.brand b\{color:(#[0-9a-fA-F]{6})\}/) || [])[1];
assert.ok(brand, 'light .brand b colour is defined');
assert.ok(ratio(hex(brand), hex(bg)) >= 4.5, `light .brand b on ${bg} is ${ratio(hex(brand), hex(bg)).toFixed(2)}:1, needs 4.5`);

for (const [cssRel, needle] of [
  ['sites/loadednacho/public/assets/style.css', /\.skip-link\{[^}]*left:-9999px[^}]*\}\.skip-link:focus\{left:0/],
  ['sites/meiji/public/assets/styles.css', /\.skip-link\{[^}]*left:-9999px[^}]*\}\.skip-link:focus\{left:0/],
]) {
  const css = fs.readFileSync(path.join(root, cssRel), 'utf8');
  assert.match(css, needle, cssRel + ': skip link is off-screen until focused');
}

console.log(`a11y landmarks and contrast: ${pages.length} pages checked`);
