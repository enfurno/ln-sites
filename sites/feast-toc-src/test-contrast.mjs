// Guards the Feast and Taste of China contrast fixes from the 2026-12-18 launch audit:
// Feast menu-off heading and family numerals, and the 9px Taste of China menu-off label.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(HERE, '../..');
const read = p => fs.readFileSync(path.join(ROOT, p), 'utf8');

function rules(src, selector) {
  const out = [];
  let from = 0;
  for (;;) {
    const i = src.indexOf(selector + '{', from);
    if (i === -1) break;
    const end = src.indexOf('}', i);
    out.push(src.slice(i + selector.length + 1, end));
    from = end + 1;
  }
  assert.ok(out.length, 'missing CSS rule ' + selector);
  return out;
}
function pick(src, selector, re, label) {
  const found = rules(src, selector).find(body => re.test(body));
  assert.ok(found, 'missing ' + label + ' (' + selector + ')');
  return found;
}
function hex(s) {
  const m = s.match(/^#([0-9a-f]{6})$/i);
  assert.ok(m, 'expected 6-digit hex, got ' + s);
  return [0, 2, 4].map(i => parseInt(m[1].slice(i, i + 2), 16));
}
function rgb(s) {
  const m = s.match(/^rgb\((\d+),\s*(\d+),\s*(\d+)\)$/);
  assert.ok(m, 'expected rgb(), got ' + s);
  return [1, 2, 3].map(i => Number(m[i]));
}
function rgba(s) {
  const m = s.match(/^rgba\((\d+),\s*(\d+),\s*(\d+),\s*([0-9.]+)\)$/);
  assert.ok(m, 'expected rgba(), got ' + s);
  return { rgb: [1, 2, 3].map(i => Number(m[i])), a: Number(m[4]) };
}
function blend(fg, bg) {
  return fg.rgb.map((v, i) => Math.round(v * fg.a + bg[i] * (1 - fg.a)));
}
function lum(c) {
  const f = v => { v /= 255; return v <= 0.04045 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4); };
  return 0.2126 * f(c[0]) + 0.7152 * f(c[1]) + 0.0722 * f(c[2]);
}
function ratio(a, b) {
  const la = lum(a), lb = lum(b);
  return (Math.max(la, lb) + 0.05) / (Math.min(la, lb) + 0.05);
}
function check(selector, prop, fg, bg, need, label) {
  const r = ratio(fg, bg);
  assert.ok(r + 0.001 >= need, `${label}: ${selector} ${prop} contrast ${r.toFixed(2)}:1, needs ${need}:1`);
  return r;
}

const tpl = read('sites/feast-toc-src/worker.tpl.js');

// Feast: menu-off heading on #141217 at 40-69px (large text, needs 3:1).
const big = pick(tpl, '.menu-off .big', /color:rgba\(244,239,230,/, 'Feast menu-off heading');
const bigColor = big.match(/color:(rgba\([^)]+\))/);
assert.ok(bigColor, 'Feast .menu-off .big color must be an rgba() value');
const feastBg = hex('#141217');
check('.menu-off .big', 'color', blend(rgba(bigColor[1]), feastBg), feastBg, 4.5, 'Feast');

// Feast: family numerals on the amber band #F5A623 at 30-40px (large text, needs 3:1).
const famB = pick(tpl, '.fam li b', /color:#[0-9a-fA-F]{6}/, 'Feast family numeral');
const famColor = famB.match(/color:(#[0-9a-fA-F]{6})/);
assert.ok(famColor, 'Feast .fam li b color must be a hex value');
const amber = hex('#F5A623');
check('.fam li b', 'color', hex(famColor[1]), amber, 4.5, 'Feast');

// Taste of China: menu-off label on #F3E9D2; must be at least 12px and meet 4.5:1.
const tocLabel = pick(tpl, '.menu-off .mo-facts span', /'Jost'/, 'Taste of China menu-off label');
const tocFont = tocLabel.match(/font:500 (\d+)px\//);
assert.ok(tocFont, 'Taste of China .mo-off .mo-facts span must declare a font size');
assert.ok(Number(tocFont[1]) >= 12, `Taste of China menu-off label is ${tocFont[1]}px; needs at least 12px`);
const tocColor = tocLabel.match(/color:(rgba\([^)]+\))/);
assert.ok(tocColor, 'Taste of China .mo-facts span color must be an rgba() value');
const tocBg = hex('#F3E9D2');
check('.menu-off .mo-facts span', 'color', blend(rgba(tocColor[1]), tocBg), tocBg, 4.5, 'Taste of China');

// Extra contrast misses found when the live audit ran on the first upload.
const feastMn = pick(tpl, '.mod .mn', /color:rgba\(244,239,230,/, 'Feast module numeral');
const feastMnColor = feastMn.match(/color:(rgba\([^)]+\))/);
assert.ok(feastMnColor, 'Feast .mod .mn color must be an rgba() value');
check('.mod .mn', 'color', blend(rgba(feastMnColor[1]), feastBg), feastBg, 4.5, 'Feast');
const feastDlvMn = pick(tpl, '.dlv .mn', /color:rgba\(244,239,230,/, 'Feast delivery numeral');
const feastDlvMnColor = feastDlvMn.match(/color:(rgba\([^)]+\))/);
assert.ok(feastDlvMnColor, 'Feast .dlv .mn color must be an rgba() value');
check('.dlv .mn', 'color', blend(rgba(feastDlvMnColor[1]), feastBg), feastBg, 4.5, 'Feast');

const tocBrand = hex('#9E1B14');
const tocRn = pick(tpl, '.chapter .body .ch .rn', /color:var\(--brand\)/, 'Taste of China chapter numeral');
check('.chapter .body .ch .rn', 'color', tocBrand, tocBg, 4.5, 'Taste of China');
const tocModMn = pick(tpl, '.mod .mn', /color:var\(--brand\)/, 'Taste of China module numeral');
check('.mod .mn', 'color', tocBrand, tocBg, 4.5, 'Taste of China');
const tocDlvMn = pick(tpl, '.dlv .mn', /'Jost'/, 'Taste of China delivery numeral');
const tocDlvColor = tocDlvMn.match(/color:(rgba\([^)]+\))/);
assert.ok(tocDlvColor, 'Taste of China .dlv .mn color must be an rgba() value');
check('.dlv .mn', 'color', blend(rgba(tocDlvColor[1]), tocBg), tocBg, 4.5, 'Taste of China');

const mfh = pick(tpl, '.mod .mform .mfh', /var\(--acc2/, 'module form heading');
assert.ok(mfh.includes('var(--acc2,var(--acc,currentColor))'), 'module form heading must use --acc2');
check('.mod .mform .mfh', 'color', hex('#9E1B14'), tocBg, 4.5, 'Taste of China');
check('.mod .mform .mfh', 'color', hex('#F5A623'), feastBg, 4.5, 'Feast');

// The committed production snapshots must carry the same rules as the template.
const requiredFragments = [
  `.menu-off .big{font-family:'Anton',Impact,sans-serif;text-transform:uppercase;font-size:var(--t-h2);line-height:.94;color:rgba(244,239,230,.5)}`,
  `.fam li b{font-family:'Anton',Impact,sans-serif;font-weight:400;font-size:40px;line-height:1;color:#7A120C}`,
  `.mod .mn{font-family:'Anton',Impact,sans-serif;font-size:14px;letter-spacing:.08em;color:rgba(244,239,230,.6);padding-top:6px}`,
  `.dlv .mn{font-family:'Anton',Impact,sans-serif;font-size:14px;letter-spacing:.08em;color:rgba(244,239,230,.6);padding-top:6px}`,
  `.mod .mform .mfh{font:700 13px/1.2 'Space Grotesk',sans-serif;letter-spacing:.14em;text-transform:uppercase;color:var(--acc2,var(--acc,currentColor))}`,
  `.chapter .body .ch .rn{font-size:14px;color:var(--brand)}`,
  `.mod .mn{font-family:'Cormorant Garamond',Georgia,serif;font-style:italic;font-size:20px;line-height:1;letter-spacing:.02em;color:var(--brand);padding-top:4px}`,
  `.dlv .mn{font:500 11px/1 'Jost';letter-spacing:.2em;color:rgba(20,17,15,.68);padding-top:9px}`,
];
for (const f of ['sites/feast/worker.js', 'sites/toc/worker.js']) {
  const src = read(f);
  for (const frag of requiredFragments) {
    assert.ok(src.includes(frag), `${f}: stale snapshot, missing ${frag.slice(0, 60)}… (run node build.mjs in sites/feast-toc-src and refresh)`);
  }
  const tocLabelFound = rules(src, '.menu-off .mo-facts span').some(body => {
    const f = body.match(/font:500 (\d+)px\//);
    const c = body.match(/color:(rgba\([^)]+\))/);
    return f && Number(f[1]) === Number(tocFont[1]) && c && c[1] === tocColor[1];
  });
  assert.ok(tocLabelFound, `${f}: stale .menu-off .mo-facts span rule (size and color must match the template)`);
}

console.log('feast-toc contrast: ok');
