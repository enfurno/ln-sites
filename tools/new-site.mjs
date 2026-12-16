// Scaffold a new client site.
//   node tools/new-site.mjs <slug>                 copy sites/_template (Custom tier scaffold)
//   node tools/new-site.mjs <slug> --template      generate from the Tier A section library + brand tokens
//   node tools/new-site.mjs <slug> --template --tokens <file>   default tokens path: tokens/<slug>.json
// Adds the site to tools/sites.config.json and refuses to overwrite an existing site. Business facts
// are never typed in here; they come from Mother Sauce through the bridge.
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import { loadTokens, renderTemplateSite } from './site-template/generate.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(HERE, '..');
const CONFIG = path.join(HERE, 'sites.config.json');
const TEMPLATE = path.join(ROOT, 'sites', '_template');

const argv = process.argv.slice(2);
let useTemplate = false;
let tokensArg = '';
const positional = [];
for (let i = 0; i < argv.length; i++) {
  if (argv[i] === '--template') useTemplate = true;
  else if (argv[i] === '--tokens') {
    tokensArg = argv[i + 1] || '';
    if (!tokensArg) { console.error('--tokens needs a file path'); process.exit(2); }
    i++;
  } else if (argv[i].startsWith('--')) {
    console.error('unknown option ' + argv[i]);
    process.exit(2);
  } else positional.push(argv[i]);
}

const slug = (positional[0] || '').trim();
if (!/^[a-z0-9][a-z0-9-]{1,40}$/.test(slug) || positional.length > 1) {
  console.error('usage: node tools/new-site.mjs <slug> [--template] [--tokens <tokens.json>]   (lowercase letters, digits, dashes)');
  process.exit(2);
}

const dir = path.join(ROOT, 'sites', slug);
const cfg = JSON.parse(fs.readFileSync(CONFIG, 'utf8'));
if (fs.existsSync(dir)) {
  console.error('refusing: sites/' + slug + ' already exists');
  process.exit(1);
}
if (cfg[slug]) {
  console.error('refusing: ' + slug + ' is already in tools/sites.config.json');
  process.exit(1);
}

const base = 'https://' + slug + '.loadednacho.com';
const entry = {
  worker: slug + '-preview',
  dir: 'sites/' + slug + '/public',
  worker_src: 'sites/' + slug + '/worker.js',
  base,
  biz: slug,
  assets: { html_handling: 'auto-trailing-slash', not_found_handling: '404-page', run_worker_first: true },
  headers_file: '_headers',
  bindings: [
    { type: 'assets', name: 'ASSETS' },
    { type: 'service', name: 'PORTAL', service: 'ln-portal' },
  ],
  crons: [],
  noindex: true,
  pages_200: ['/'],
  module_pages: {},
};

if (useTemplate) {
  const tokensPath = tokensArg ? path.resolve(process.cwd(), tokensArg) : path.join(ROOT, 'tokens', slug + '.json');
  if (!fs.existsSync(tokensPath)) {
    console.error('refusing: tokens file not found: ' + tokensPath);
    console.error('put the brand tokens at tokens/' + slug + '.json or pass --tokens <file>');
    process.exit(1);
  }
  let tokens;
  try { tokens = loadTokens(tokensPath); }
  catch (err) { console.error(err.message); process.exit(1); }
  renderTemplateSite({ root: ROOT, slug, tokens, base });
  cfg[slug] = { ...entry, fresh_files: ['assets/styles.css'] };
  fs.writeFileSync(CONFIG, JSON.stringify(cfg, null, 1) + '\n');
  console.log('created sites/' + slug + ' from the Tier A template using ' + tokensPath);
  console.log('base: ' + base + ' (change it to the client domain)');
  console.log('remaining steps:');
  console.log('  1. Put the real domain in tools/sites.config.json and the worker LN_SITE.base.');
  console.log('  2. Add "' + slug + '" to PRODUCTION_SITES in tools/deploylib.mjs and to the deploy.yml case.');
  console.log('  3. Run: node tools/bridge.mjs --check && node tools/test-site-template.mjs && node tools/deploylib.mjs dry-run');
  console.log('  4. Bear deploys; there is no design pass for Tier A.');
  process.exit(0);
}

fs.cpSync(TEMPLATE, dir, { recursive: true });
const workerPath = path.join(dir, 'worker.js');
const worker = fs.readFileSync(workerPath, 'utf8')
  .replaceAll('__SLUG__', slug)
  .replaceAll('__BASE__', base.replace(/^https:\/\//, ''));
fs.writeFileSync(workerPath, worker);

cfg[slug] = entry;
fs.writeFileSync(CONFIG, JSON.stringify(cfg, null, 1) + '\n');

console.log('created sites/' + slug + ' and added "' + slug + '" to tools/sites.config.json');
console.log('base: ' + base + ' (change it to the client domain)');
console.log('remaining steps:');
console.log('  1. Design pass: markup, CSS, images, copy. No business facts typed in.');
console.log('  2. Put the real domain in tools/sites.config.json and the worker LN_SITE.base.');
console.log('  3. Add "' + slug + '" to PRODUCTION_SITES in tools/deploylib.mjs and to the deploy.yml case.');
console.log('  4. Run: node tools/bridge.mjs --check && node tools/deploylib.mjs dry-run');
console.log('  5. Deploy, then: node tools/test-bridge.mjs ' + slug);
