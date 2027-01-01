// Inject the shared LN loyalty popup module into the legacy site workers at build/deploy time.
// Workers upload as one module each (no bundler), so the shared source is copied between markers.
// Run:
//   node tools/popup.mjs --check   fail when a site block differs from shared/ln-popup/worker.js
//   node tools/popup.mjs --sync    write the shared source into every marked worker
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';

const HERE = path.dirname(fileURLToPath(import.meta.url));
export const ROOT = path.resolve(HERE, '..');
const SOURCE_PATH = path.join(ROOT, 'shared', 'ln-popup', 'worker.js');
export const START = '/* LN-POPUP:START — generated from shared/ln-popup/worker.js, do not edit in place */';
export const END = '/* LN-POPUP:END */';
const BLOCK_RE = /\/\* LN-POPUP:START[\s\S]*?LN-POPUP:END\s*\*\//;

export const FILES = [
  'sites/loadednacho/worker.js',
  'sites/meiji/worker.js',
  'sites/canrocks/worker.js',
  'sites/cove/worker.js',
  'sites/feast-toc-src/worker.tpl.js',
];

export function popupSource() {
  return fs.readFileSync(SOURCE_PATH, 'utf8').trim();
}

export function popupBlock() {
  return START + '\n' + popupSource() + '\n' + END;
}

export function injectPopup(src) {
  if (!src.includes('LN-POPUP:START')) return src;
  if (!BLOCK_RE.test(src)) throw new Error('LN-POPUP:START without LN-POPUP:END');
  return src.replace(BLOCK_RE, () => popupBlock());
}

function check() {
  const want = popupSource();
  const bad = [];
  let converted = 0;
  for (const rel of FILES) {
    const file = path.join(ROOT, rel);
    if (!fs.existsSync(file)) continue;
    const src = fs.readFileSync(file, 'utf8');
    if (!src.includes('LN-POPUP:START')) continue;
    converted++;
    if (!BLOCK_RE.test(src)) { bad.push(rel + ': START marker without END marker'); continue; }
    const block = src.match(BLOCK_RE)[0];
    const body = block.replace(/^\/\* LN-POPUP:START[\s\S]*?\*\/\s*/, '').replace(/\s*\/\* LN-POPUP:END\s*\*\/\s*$/, '').trim();
    if (body !== want) bad.push(rel + ': block differs from shared/ln-popup/worker.js (run node tools/popup.mjs --sync)');
  }
  if (bad.length) {
    console.error('popup check failed:\n - ' + bad.join('\n - '));
    process.exit(1);
  }
  console.log('popup check ok: ' + converted + ' marked worker(s) match shared/ln-popup/worker.js');
}

function sync() {
  const block = popupBlock();
  let n = 0;
  for (const rel of FILES) {
    const file = path.join(ROOT, rel);
    if (!fs.existsSync(file)) continue;
    const src = fs.readFileSync(file, 'utf8');
    if (!src.includes('LN-POPUP:START')) continue;
    const next = src.replace(BLOCK_RE, () => block);
    if (next !== src) { fs.writeFileSync(file, next); n++; }
  }
  console.log('popup sync: updated ' + n + ' site worker(s)');
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  if (process.argv.includes('--sync')) sync();
  else if (process.argv.includes('--check')) check();
  else { console.error('usage: node tools/popup.mjs --check | --sync'); process.exit(2); }
}
