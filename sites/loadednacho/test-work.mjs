// Peek-pan work cards: seven links, seven tall captures, object-position motion only,
// the 16:10 frame kept, mobile one 3s pass, reduced motion silent. Static + file checks.
import fs from 'fs';
import path from 'path';

const root = path.dirname(new URL(import.meta.url).pathname);
const html = fs.readFileSync(path.join(root, 'public/index.html'), 'utf8');
const css = fs.readFileSync(path.join(root, 'public/assets/style.css'), 'utf8');
let pass = 0, fail = 0;
const ok = (c, n, d) => { c ? pass++ : fail++; console.log((c ? 'PASS ' : 'FAIL ') + n + (!c && d ? ' - ' + d : '')); };

const clients = ['meiji', 'cove', 'canrocks', 'jerky', 'feast', 'toc', 'rexters'];
const cards = [...html.matchAll(/<a class="proj" href="([^"]+)" target="_blank" rel="noopener">([\s\S]*?)<\/a>/g)];
ok(cards.length === 7, 'seven work cards are real <a class="proj"> links', String(cards.length));

for (const c of clients) {
  const img = new RegExp('<img src="/assets/img/work-' + c + '-full\\.webp"');
  ok(img.test(html), 'card ' + c + ' uses its full-page capture');
  const file = path.join(root, 'public/assets/img/work-' + c + '-full.webp');
  ok(fs.existsSync(file), 'asset exists: work-' + c + '-full.webp');
  const m = html.match(new RegExp('<img src="/assets/img/work-' + c + '-full\\.webp" alt="([^"]*)" width="1400" height="2400" loading="lazy" decoding="async">'));
  ok(!!m, 'card ' + c + ' reserves 1400x2400 and lazy-loads (no CLS)');
}

ok(cards.every(c => /^https:\/\//.test(c[1])), 'every card opens an https client site');
ok(/\.projects \.proj \.shot img\{object-position:50% 0%;transition:object-position 400ms ease-out\}/.test(css), 'the image rests at the top and returns in 400ms');
ok(/\.projects \.proj:hover \.shot img,\.projects \.proj:focus-visible \.shot img\{object-position:50% 100%;transition:object-position 6s linear 250ms\}/.test(css), 'desktop pans 6s linear after a 250ms delay');
ok(/\.projects \.proj:hover,\.projects \.proj:focus-visible\{transform:translateY\(-4px\)\}/.test(css), 'hover lifts the card 4px');
ok(/\.projects \.track:hover \.proj:not\(:hover\),\.projects \.track:focus-within \.proj:not\(:focus-visible\)\{opacity:\.65\}/.test(css), 'neighbours dim to 0.65');
ok(/\.projects \.proj\.is-peeking \.shot img\{object-position:50% 100%;transition:object-position 3s linear\}/.test(css), 'phones take one 3s pass');
ok(/@media \(prefers-reduced-motion:reduce\)\{[\s\S]*?\.projects \.proj \.shot img\{object-position:50% 0%!important;transition:none!important\}/.test(css), 'reduced motion pins the top and removes the pan');
ok(/aspect-ratio:16\/10/.test(css) && /flex:0 0 min\(420px,82vw\)/.test(css), 'the 16:10 frame and card width are unchanged');
ok(!/\.proj:hover \.shot img\{transform:scale/.test(css), 'the old image zoom is gone; only object-position moves');
const weights = clients.map(c => fs.statSync(path.join(root, 'public/assets/img/work-' + c + '-full.webp')).size);
console.log('image weight: ' + weights.reduce((a, b) => a + b, 0) + ' bytes across ' + weights.length + ' captures');
console.log(pass + ' passed, ' + fail + ' failed');
process.exit(fail ? 1 : 0);
