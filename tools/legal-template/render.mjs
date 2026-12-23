// Render a client-site legal content fragment from tools/legal-template.
// Usage: node tools/legal-template/render.mjs <privacy|terms> <client.json> [--out FILE]
// Tokens use {Business}, {Domain}, {Email}, {PhoneDisplay}, {PhoneTel}, {Address},
// {EffectiveDate}. The rendered fragment goes inside the client's own
// <main id="main"><section class="sec wrap legal-doc"> shell so each site keeps its design.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));
export const TOKENS = ['Business', 'Domain', 'Email', 'PhoneDisplay', 'PhoneTel', 'Address', 'EffectiveDate'];

export function renderLegalContent(kind, cfg) {
  if (!['privacy', 'terms'].includes(kind)) throw new Error('kind must be privacy or terms');
  const tplPath = path.join(HERE, kind + '.html');
  let html = fs.readFileSync(tplPath, 'utf8');
  for (const key of TOKENS) {
    if (typeof cfg[key] !== 'string' || !cfg[key].trim()) throw new Error('client config missing ' + key);
    html = html.replaceAll('{' + key + '}', cfg[key].trim());
  }
  const left = html.match(/\{[A-Z][A-Za-z]+\}/g);
  if (left) throw new Error('unfilled template tokens: ' + [...new Set(left)].join(', '));
  return html.trim() + '\n';
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const [, , kind, cfgArg, flag, out] = process.argv;
  if (!kind || !cfgArg) {
    console.error('usage: node tools/legal-template/render.mjs <privacy|terms> <client.json> [--out FILE]');
    process.exit(2);
  }
  const cfg = JSON.parse(fs.readFileSync(cfgArg, 'utf8'));
  const html = renderLegalContent(kind, cfg);
  if (flag === '--out' && out) {
    fs.writeFileSync(out, html);
  } else {
    process.stdout.write(html);
  }
}
