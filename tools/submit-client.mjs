// Inject the shared form-submit client into the site workers that write forms.
// Workers upload as one module each (no bundler), so the shared source is copied
// between markers. Run:
//   node tools/submit-client.mjs --check   fail when a site block differs
//   node tools/submit-client.mjs --sync    write shared/ln-submit/client.js into each marked worker
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';

const HERE = path.dirname(fileURLToPath(import.meta.url));
export const ROOT = path.resolve(HERE, '..');
const SOURCE_PATH = path.join(ROOT, 'shared', 'ln-submit', 'client.js');
export const START = '/* LN-SUBMIT:START — generated from shared/ln-submit/client.js, do not edit in place */';
export const END = '/* LN-SUBMIT:END */';
const BLOCK_RE = /\/\* LN-SUBMIT:START[\s\S]*?LN-SUBMIT:END\s*\*\//;

export const FILES = [
  'sites/loadednacho/worker.js',
  'sites/meiji/worker.js',
  'sites/canrocks/worker.js',
  'sites/cove/worker.js',
  'sites/feast/worker.js',
  'sites/feast-toc-src/worker.tpl.js',
];

export function clientSource() {
  return fs.readFileSync(SOURCE_PATH, 'utf8').trim();
}

export function clientBlock() {
  return START + '\n' + clientSource() + '\n' + END;
}

export function injectClient(src) {
  if (!src.includes('LN-SUBMIT:START')) return src;
  if (!BLOCK_RE.test(src)) throw new Error('LN-SUBMIT:START without LN-SUBMIT:END');
  return src.replace(BLOCK_RE, clientBlock());
}

function check() {
  const want = clientSource();
  const bad = [];
  let converted = 0;
  for (const rel of FILES) {
    const file = path.join(ROOT, rel);
    if (!fs.existsSync(file)) continue;
    const src = fs.readFileSync(file, 'utf8');
    if (!src.includes('LN-SUBMIT:START')) continue;
    converted++;
    if (!BLOCK_RE.test(src)) { bad.push(rel + ': START marker without END marker'); continue; }
    const block = src.match(BLOCK_RE)[0];
    const body = block.replace(/^\/\* LN-SUBMIT:START[\s\S]*?\*\/\s*/, '').replace(/\s*\/\* LN-SUBMIT:END\s*\*\/\s*$/, '').trim();
    if (body !== want) bad.push(rel + ': block differs from shared/ln-submit/client.js (run node tools/submit-client.mjs --sync)');
  }
  if (bad.length) {
    console.error('submit client check failed:\n - ' + bad.join('\n - '));
    process.exit(1);
  }
  console.log('submit client check ok: ' + converted + ' marked worker(s) match shared/ln-submit/client.js');
}

function sync() {
  const block = clientBlock();
  let n = 0;
  for (const rel of FILES) {
    const file = path.join(ROOT, rel);
    if (!fs.existsSync(file)) continue;
    const src = fs.readFileSync(file, 'utf8');
    if (!src.includes('LN-SUBMIT:START')) continue;
    const next = injectClient(src);
    if (next !== src) { fs.writeFileSync(file, next); n++; }
  }
  console.log('submit client sync: updated ' + n + ' worker(s)');
}

const arg = process.argv[2] || '--check';
if (arg === '--sync') sync();
else if (arg === '--check') check();
else { console.error('usage: node tools/submit-client.mjs --check|--sync'); process.exit(2); }
