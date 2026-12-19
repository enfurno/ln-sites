// Peek-pan work cards: seven live cards + seven aria-hidden clones, every one a tall
// full-page capture, object-position motion only, 16:10 frame kept, mobile one 3s pass.
import fs from 'fs';
import path from 'path';

const root = path.dirname(new URL(import.meta.url).pathname);
const html = fs.readFileSync(path.join(root, 'public/index.html'), 'utf8');
const css = fs.readFileSync(path.join(root, 'public/assets/style.css'), 'utf8');
let pass = 0, fail = 0;
const ok = (c, n, d) => { c ? pass++ : fail++; console.log((c ? 'PASS ' : 'FAIL ') + n + (!c && d ? ' - ' + d : '')); };

const clients = ['meiji', 'cove', 'canrocks', 'jerky', 'feast', 'toc', 'rexters'];
const cards = [...html.matchAll(/<a class="proj[^"]*"[^>]*>([\s\S]*?)<\/a>/g)];
ok(cards.length === 14, 'fourteen track children: seven cards plus seven clones', String(cards.length));
const opens = [...html.matchAll(/<a class="proj[^"]*"[^>]*>/g)].map(m => m[0]);
ok(opens.length === 14 && opens.slice(0, 7).every(o => !/aria-hidden/.test(o)) && opens.slice(7).every(o => /aria-hidden="true"/.test(o) && /tabindex="-1"/.test(o)), 'the first seven are the live cards and the last seven are aria-hidden/tabindex=-1 clones');
ok(cards.every(c => /class="proj reveal"/.test(c[0])), 'every card, including the clones, carries reveal');
ok(cards.every(c => /<div class="meta">/.test(c[0]) && /<h3>/.test(c[0])), 'every card, including the clones, keeps its copy and meta block');

for (const c of clients) {
  const img = new RegExp('<img src="/assets/img/work-' + c + '-full\\.webp"', 'g');
  ok((html.match(img) || []).length === 2, 'card ' + c + ' uses its full-page capture in both the card and its clone');
  const file = path.join(root, 'public/assets/img/work-' + c + '-full.webp');
  ok(fs.existsSync(file), 'asset exists: work-' + c + '-full.webp');
  const m = html.match(new RegExp('<img src="/assets/img/work-' + c + '-full\\.webp" alt="([^"]*)" width="1400" height="2400" loading="lazy" decoding="async">'));
  ok(!!m, 'card ' + c + ' reserves 1400x2400 and lazy-loads (no CLS)');
}

ok(/<a class="proj reveal" href="https:\/\/meijiok\.com\/"[^>]*><div class="shot"><img src="\/assets\/img\/work-meiji-full\.webp"/.test(html), 'the first card is the new Meiji capture');

// Every Work card claim matches the live destination (checked 2026-12-19).
const card = slug => (html.match(new RegExp('<a class="proj reveal" href="[^"]+"[^>]*><div class="shot"><img src="/assets/img/work-' + slug + '-full\\.webp"[\\s\\S]*?<\\/a>')) || [''])[0];
for (const [slug, live] of [['meiji', 'https://meijiok.com/'], ['cove', 'https://catfishcove.co'], ['feast', 'https://feastbuffetok.com'], ['toc', 'https://tasteofchinaok.com']]) {
  const c = card(slug);
  ok(c.includes('href="' + live + '"') && /<span class="go">View site</.test(c), 'card ' + slug + ' links to its live site and says View site');
  ok(!/concept site|View demo/.test(c), 'card ' + slug + ' does not label a live client a demo or concept');
}
ok(!/two locations|2 locations/.test(card('meiji')), 'Meiji card does not claim two open locations');
ok(/OKC – Memorial/.test(card('meiji')) && /coming soon/.test(card('meiji')), 'Meiji card notes OKC – Memorial coming soon');
ok(!/online ordering(?! and to-go coming soon)/.test(card('cove')) && /coming soon/.test(card('cove')), 'Cove card marks online ordering as coming soon');
ok(/Club Cove/.test(card('cove')), 'Cove card keeps the live Club Cove loyalty sign-up');
ok(!/rewards club/i.test(card('feast')), 'Feast card drops the rewards club the live site does not have');
ok(/Oklahoma City and Midwest City/.test(card('feast')) && /2 locations/.test(card('feast')), 'Feast card says two locations');
ok(!/live menus/i.test(card('toc')), 'Taste of China card does not claim live menus');
for (const slug of ['canrocks', 'rexters']) ok(/<span class="tag">Preview/.test(card(slug)), 'preview card ' + slug + ' stays marked Preview');
ok(cards.every(c => /^https:\/\//.test((c[0].match(/href="([^"]+)"/) || [])[1] || '')), 'every card opens an https client site');
ok(cards.slice(7).every(c => /aria-hidden="true"/.test(c[0])), 'the clones are hidden from assistive tech');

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
