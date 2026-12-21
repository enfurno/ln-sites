// Vanity phone display: letters are allowed only when they map to the dialled number.
import assert from 'node:assert/strict';
import fs from 'fs';
import path from 'path';
import { msContact } from './worker.js';

const payload = (display) => ({ contact: { phone: '(844) 336-2246', ...(display === undefined ? {} : { phone_display: display }) } });
const phone = (display) => msContact(payload(display));
const locPayload = (display) => ({ contact: { phone: null, locations: [{ name: 'Loaded Nacho', phone: '(844) 336-2246', ...(display === undefined ? {} : { phone_display: display }) }] } });
const locPhone = (display) => msContact(locPayload(display));

{
  const p = phone('(844) 33-NACHO');
  assert.equal(p.phoneText, '(844) 33-NACHO', 'letters display is kept');
  assert.equal(p.tel, '+18443362246', 'tel stays numeric');
}
{
  const p = phone('844-33-NACHO');
  assert.equal(p.phoneText, '844-33-NACHO', 'hyphenated letters display is kept');
  assert.equal(p.tel, '+18443362246');
}
{
  const p = phone('(844) 33-NACHX');
  assert.equal(p.phoneText, '(844) 336-2246', 'mismatched letters fall back to the formatted number');
  assert.equal(p.tel, '+18443362246');
}
{
  const p = phone('844-336-2246');
  assert.equal(p.phoneText, '844-336-2246', 'a plain display still works');
}
{
  const p = phone(undefined);
  assert.equal(p.phoneText, '(844) 336-2246', 'missing display falls back');
}
{
  const p = phone('(844) 33-<NACHO>');
  assert.equal(p.phoneText, '(844) 336-2246', 'markup is rejected');
}
{
  const p = phone('(' + ' '.repeat(35) + '844) 33-NACHO');
  assert.equal(p.phoneText, '(844) 336-2246', 'over-long display is rejected');
}
{
  const p = locPhone('(844) 33-NACHO');
  assert.equal(p.phoneText, '(844) 33-NACHO', 'display on the phone location is kept');
  assert.equal(p.tel, '+18443362246', 'location phone still dials numerically');
}
{
  const p = locPhone('(844) 33-NACHX');
  assert.equal(p.phoneText, '(844) 336-2246', 'location display with mismatched letters falls back');
}
{
  const p = msContact({ contact: { phone: '(844) 336-2246', phone_display: '(844) 33-NACHO', locations: [{ phone: '(844) 336-2246', phone_display: '(844) 99-WRONG' }] } });
  assert.equal(p.phoneText, '(844) 33-NACHO', 'top-level phone uses its own top-level display');
}
// JavaScript-off safety: contact details stay visible, the form stays hidden until app.js wires submit.
const root = path.dirname(new URL(import.meta.url).pathname);
const html = fs.readFileSync(path.join(root, 'public/index.html'), 'utf8');
const css = fs.readFileSync(path.join(root, 'public/assets/home.css'), 'utf8');
const contact = (html.match(/<section id="contact"[\s\S]*?<\/section>/) || [''])[0];
const contactDetails = (contact.match(/<div class="wrap contact-in contact-grid">\s*<div([^>]*)>/) || [])[1] || '';
assert.ok(contact && !/\breveal\b/.test(contactDetails), 'contact details stay visible with JS off');
assert.match(contact, /<form id="contact-form" class="form reveal" novalidate hidden>/, 'contact form is hidden until app.js wires the submit handler');
assert.match(css, /#contact-form\[hidden\]\{display:none\}/, '#contact-form[hidden] beats .form display:grid');
assert.match(html, /\/assets\/app\.js\?v=17/, 'app.js cache version matches the guard');
const app = fs.readFileSync(path.join(root, 'public/assets/app.js'), 'utf8');
const submitAt = app.indexOf("addEventListener('submit'");
const unhideAt = app.indexOf('f.hidden=false');
assert.ok(submitAt > -1 && unhideAt > submitAt, 'app.js unhides the form only after registering the submit handler');
console.log('loadednacho contact: vanity phone display and JS-off contact form guards pass');
