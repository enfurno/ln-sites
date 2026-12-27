// The published Loaded Nacho phone is (844) 33-NACHO / +1-844-336-2246
// (Mother Sauce contact record + brand fact sheet). JSON-LD and every static
// tel fallback must agree with it.
import fs from 'fs';
import path from 'path';
import assert from 'node:assert/strict';

const root = path.join(path.dirname(new URL(import.meta.url).pathname), 'public');
const index = fs.readFileSync(path.join(root, 'index.html'), 'utf8');
const jsonLd = [...index.matchAll(/<script type="application\/ld\+json">([\s\S]*?)<\/script>/g)].map(m => JSON.parse(m[1]));
const org = jsonLd.find(o => o['@id'] === 'https://loadednacho.com/#organization');
assert.ok(org, 'index.html has the organization JSON-LD');
assert.equal(org.telephone, '+1-844-336-2246', 'JSON-LD telephone is the published number');

// LinkedIn's media card reads schema.org logo, which needs dark text on a light
// card: the light cut, not the dark-background theme logo.
assert.equal(org.logo, 'https://loadednacho.com/assets/img/logo-full-light.png', 'JSON-LD organization logo is the light cut');
const lightLogo = path.join(root, 'assets', 'img', 'logo-full-light.png');
assert.ok(fs.existsSync(lightLogo), 'public/assets/img/logo-full-light.png exists');

for (const file of fs.readdirSync(root).filter(f => f.endsWith('.html'))) {
  const html = fs.readFileSync(path.join(root, file), 'utf8');
  assert.ok(!/405[\s.-]?407[\s.-]?6768|14054076768/.test(html), file + ': no stale 405 number');
  for (const m of html.matchAll(/href="tel:([^"]+)"/g)) {
    assert.equal(m[1], '+18443362246', file + ': tel link dials the published number');
  }
}
console.log('loadednacho schema phone: matches published number');
console.log('loadednacho schema logo: light cut');
