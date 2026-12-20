// Guards the Meiji hero video from growing back over its weight budget and from
// loading eagerly on small screens, save-data or reduced-motion visitors.
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), 'public');
const index = await fs.readFile(path.join(root, 'index.html'), 'utf8');
const css = await fs.readFile(path.join(root, 'assets/styles.css'), 'utf8');
const app = await fs.readFile(path.join(root, 'assets/app.js'), 'utf8');

const video = index.match(/<video\b[^>]*>[\s\S]*?<\/video>/)?.[0] || '';
assert.ok(video, 'index.html has the hero video element');
assert.match(video, /class="bg-video"/);
assert.match(video, /poster="\/assets\/meiji-hero-v3-poster\.webp"/);
assert.match(video, /preload="metadata"/);
assert.match(video, /data-src-webm="\/assets\/meiji-hero-v3\.webm"/);
assert.match(video, /data-src-mp4="\/assets\/meiji-hero-v3\.mp4"/);
assert.ok(!/<source\b/i.test(video), 'sources are attached by app.js, not parsed eagerly');
assert.ok(!/\bsrc=/.test(video), 'the video element has no eager src');
assert.ok(!/\bautoplay\b/.test(video), 'autoplay is enabled by app.js only after the guards pass');

assert.match(app, /prefers-reduced-motion:reduce/);
assert.match(app, /saveData/);
assert.match(app, /max-width:860px/);
assert.match(app, /addEventListener\('load',go/);
assert.match(app, /hv\.autoplay=true/);

assert.match(css, /@media\(prefers-reduced-motion:reduce\)\{\.hero \.bg-video\{display:none\}/);
assert.match(css, /meiji-hero-v3-poster\.webp/);
assert.match(css, /\.hero \.kicker,\.hero \.two-loc,\.hero h1 span,\.hero p\.lead,\.hero \.ctas\{opacity:1!important/);

for (const [name, max] of [
  ['meiji-hero-v3.webm', 350 * 1024],
  ['meiji-hero-v3.mp4', 400 * 1024],
  ['meiji-hero-v3-poster.webp', 50 * 1024],
]) {
  const st = await fs.stat(path.join(root, 'assets', name));
  assert.ok(st.size > 0 && st.size <= max, `${name} is ${st.size} bytes, budget ${max}`);
}
for (const old of ['meiji-hero-v2.webm', 'meiji-hero-v2.mp4', 'meiji-hero-v2-poster.webp', 'meiji-hero-v2-poster.jpg']) {
  await assert.rejects(fs.stat(path.join(root, 'assets', old)), `${old} is removed`);
}

console.log('meiji hero video: ok');
