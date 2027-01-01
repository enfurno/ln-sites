// Proves the shared LN loyalty popup module on the legacy site workers and the Feast/Taste template:
// gating (popup switch, modules.loyalty, unreachable payload), markup/CSS/JS injection for each
// style, /ln-popup.js gating, POST /api/loyalty validation + forwarding, and the client behaviour
// (entry/repeat/joined/preview guards, dialog open/close, inline validation, submit success/error).
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import vm from 'node:vm';
import * as popup from '../shared/ln-popup/worker.js';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(HERE, '..');
const UUID_V4 = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

globalThis.caches ??= { default: { match: async () => null, put: async () => {} } };
const realSetTimeout = globalThis.setTimeout;
globalThis.setTimeout = (fn, ms) => realSetTimeout(fn, 0);

const json = (o, status = 200) => new Response(typeof o === 'string' ? o : JSON.stringify(o), { status, headers: { 'content-type': 'application/json' } });
const popupCfg = (over = {}) => ({
  on: true, style: 'center', heading: 'Sweet deals', body: 'Get our news.', button: 'Sign me up', success: 'Thanks for joining!',
  show_on_entry: true, show_on_repeat: false, ...over,
});
const payloadFor = (site, over = {}) => ({
  v: 1, slug: site.slug, name: site.name || 'Test Site', site_url: site.host, updated: null, tz: 'America/Chicago',
  contact: { phone: null, email: null }, locations: site.locations,
  modules: { applications: false, reservations: false, catering: false, loyalty: true, blog: false, ordering: false, reviews: false },
  ordering: { on: false, url: null, locations: [] }, social: {}, reviews: [],
  loyalty_popup: popupCfg(),
  ...over,
});

// ---- 1. Shared module: pure config/markup/CSS/injection contract ----
assert.equal(popup.lnpCfg(payloadFor({ slug: 'x', locations: [] }, { modules: { loyalty: true }, loyalty_popup: popupCfg() })).style, 'center');
assert.equal(popup.lnpCfg(payloadFor({ slug: 'x', locations: [] }, { modules: { loyalty: true }, loyalty_popup: popupCfg({ style: 'birthday' }) })).style, 'birthday');
assert.equal(popup.lnpCfg(payloadFor({ slug: 'x', locations: [] }, { modules: { loyalty: true }, loyalty_popup: popupCfg({ style: 'corner' }) })).style, 'corner');
assert.equal(popup.lnpCfg(payloadFor({ slug: 'x', locations: [] }, { modules: { loyalty: true }, loyalty_popup: popupCfg({ style: 'bogus' }) })).style, 'center');
assert.equal(popup.lnpCfg(payloadFor({ slug: 'x', locations: [] }, { loyalty_popup: null })), null, 'missing popup config is off');
assert.equal(popup.lnpCfg(payloadFor({ slug: 'x', locations: [] }, { loyalty_popup: popupCfg({ on: false }) })), null, 'switch off is off');
assert.equal(popup.lnpCfg(payloadFor({ slug: 'x', locations: [] }, { modules: { loyalty: false } })), null, 'module off hides popup');
assert.equal(popup.lnpCfg(payloadFor({ slug: 'x', locations: [] }, { modules: {} })), null, 'missing loyalty flag is off');

for (const style of ['birthday', 'center', 'corner']) {
  const data = payloadFor({ slug: 'x', locations: [{ slug: 'main', name: 'Main' }] }, { modules: { loyalty: true }, loyalty_popup: popupCfg({ style }) });
  const html = popup.lnpMarkup(data, 'x');
  assert.ok(html.includes('ln-lp--' + style) && html.includes('data-style="' + style + '"'), 'style class/attr for ' + style);
  assert.equal(html.includes('data-ln-lp-open'), style === 'birthday', 'only birthday style has trigger button');
  assert.ok(html.includes('id="ln-loyalty-popup"') && html.includes('data-ln-lp') && html.includes('hidden'));
  assert.ok(html.includes('role="dialog"') && html.includes('aria-modal="true"') && html.includes('aria-labelledby="ln-lp-title"') && html.includes('aria-describedby="ln-lp-body"'));
  assert.ok(html.includes('aria-label="Close"') && html.includes('action="/api/loyalty"') && html.includes('data-ln-lp-form'));
  assert.ok(html.includes('name="website"') && html.includes('name="elapsed"') && html.includes('name="consent"'));
  assert.ok(html.includes('<input type="hidden" name="location" value="main">'), 'single location hidden field');
  assert.ok(html.includes('data-show-entry="1"') && html.includes('data-show-repeat="0"'));
}
{
  const multi = payloadFor({ slug: 'x', locations: [{ slug: 'a', name: 'A' }, { slug: 'b', name: 'B' }] });
  const html = popup.lnpMarkup(multi, 'x');
  assert.ok(html.includes('<select name="location" required>') && html.includes('<option value="a">A</option>') && html.includes('<option value="b">B</option>'), 'multi-location select');
  assert.ok(html.includes('Yes, email me offers, specials and news from Test Site.'), 'consent copy names the business');
  const esc = popup.lnpMarkup(payloadFor({ slug: 'x', locations: [] }, { loyalty_popup: popupCfg({ heading: '<img src=x onerror=1>', body: '<b>b</b>', button: '<i>Go</i>', success: '<u>Done</u>' }) }), 'x');
  assert.ok(esc.includes('&lt;img src=x onerror=1&gt;') && !esc.includes('<img src=x onerror=1>'), 'heading escaped');
  assert.ok(esc.includes('&lt;b&gt;b&lt;/b&gt;') && esc.includes('&lt;i&gt;Go&lt;/i&gt;') && esc.includes('&lt;u&gt;Done&lt;/u&gt;'), 'copy escaped');
  const dflt = popup.lnpMarkup(payloadFor({ slug: 'x', locations: [] }, { loyalty_popup: popupCfg({ heading: '', body: '', button: '', success: '' }) }), 'x');
  assert.ok(dflt.includes('Join the club') && dflt.includes('Sign up for specials, events and news.'), 'default copy');
  const css = popup.lnpCss();
  assert.ok(css.includes('.ln-lp--birthday') && css.includes('.ln-lp--center') && css.includes('.ln-lp--corner') && css.includes('@media (max-width:520px)'), 'styles for all three layouts');
  assert.ok(css.includes('.ln-lp [hidden]{display:none!important}'), 'hidden guard');
}
{
  const offHtml = '<!doctype html><html><head></head><body><p>Hi</p></body></html>';
  const off = payloadFor({ slug: 'x', locations: [] }, { loyalty_popup: popupCfg({ on: false }) });
  assert.equal(popup.lnpInject(offHtml, off, 'x'), offHtml, 'switch off leaves HTML byte-identical');
  const modOff = payloadFor({ slug: 'x', locations: [] }, { modules: { loyalty: false }, loyalty_popup: popupCfg() });
  assert.equal(popup.lnpInject(offHtml, modOff, 'x'), offHtml, 'module off leaves HTML byte-identical');
  assert.equal(popup.lnpInject(offHtml, null, 'x'), offHtml, 'unreachable payload leaves HTML byte-identical');
  const on = payloadFor({ slug: 'x', locations: [] });
  const injected = popup.lnpInject(offHtml, on, 'x');
  assert.ok(injected.includes('<style data-ln-lp-css>') && injected.includes('data-ln-lp') && injected.includes('<script src="/ln-popup.js?v=1" defer></script>'));
  assert.ok(injected.indexOf('data-ln-lp-css') < injected.indexOf('</head>') && injected.indexOf('data-ln-lp') < injected.indexOf('</body>'));
  assert.equal(popup.lnpInject(injected, on, 'x'), injected, 'never injects twice');
  const dollar = popup.lnpInject('<html><head></head><body><p>x</p></body></html>',
    payloadFor({ slug: 'x', locations: [] }, { loyalty_popup: popupCfg({ heading: 'Save $& today $$ $1' }) }), 'x');
  assert.ok(dollar.includes('Save $&amp; today $$ $1'), 'payload copy with $ patterns is inserted literally');
  assert.equal((dollar.match(/<\/body>/g) || []).length, 1, 'payload copy cannot duplicate the body close tag');
  const client = popup.lnpClient();
  assert.ok(client.includes('ms_lp_seen:') && client.includes('ms_lp_joined:') && client.includes('ms_lp_session:'), 'storage keys');
  assert.ok(client.includes("q.has('ln_preview')") && client.includes("q.has('ln_test')"), 'preview/test suppression');
  assert.ok(client.includes("if (joined) { root.remove(); return; }"), 'joined suppression');
  assert.ok(client.includes('showEntry') && client.includes('showRepeat') && client.includes('K.sess'), 'entry/repeat logic');
  assert.ok(client.includes('Escape') && client.includes('Tab') && client.includes('aria') === false, 'dialog keyboard handling');
  assert.ok(!client.includes('SITE_SUBMIT_SECRET') && !client.includes('/api/site-submit'), 'client has no secret or direct Mother Sauce call');
  const reLine = client.split('\n').find(l => l.includes('.test(payload.email)'));
  const re = eval(reLine.match(/(\/.*\/i)/)[1]);
  assert.ok(re.test('sam@example.com') && re.test('pat@example.com.au') && !re.test('nope') && !re.test('a@b'), 'email regex');
}

// ---- 2. Client script behaviour in a small fake DOM ----
function runClient({ search = '', local = {}, session = {}, attrs = {}, fields = {}, reply = { status: 200, body: { ok: true } } } = {}) {
  const defaults = { slug: 'x', style: 'center', 'show-entry': '1', 'show-repeat': '0', ...attrs };
  const attrMap = { 'data-slug': defaults.slug, 'data-style': defaults.style, 'data-show-entry': defaults['show-entry'], 'data-show-repeat': defaults['show-repeat'] };
  const state = { removed: false, listeners: {}, docListeners: {}, fetch: [], local: { ...local }, session: { ...session } };
  const mkStore = m => ({ getItem: k => Object.prototype.hasOwnProperty.call(m, k) ? m[k] : null, setItem: (k, v) => { m[k] = String(v); }, removeItem: k => { delete m[k]; } });
  let submitHandler = null;
  const errorEl = { hidden: true, textContent: '' };
  const successEl = { hidden: true };
  const submitBtn = { disabled: false };
  const form = {
    hidden: false,
    addEventListener(ev, fn) { if (ev === 'submit') submitHandler = fn; },
    querySelector(sel) { return sel === '[name="consent"]' ? { checked: !!fields.consent } : null; },
  };
  const dialog = {
    hidden: true, focused: false, focus() { this.focused = true; },
    querySelectorAll() { return []; }, contains() { return false; },
  };
  const backdrop = { hidden: true, addEventListener(ev, fn) { state.listeners.backdrop = fn; } };
  const trigger = { addEventListener(ev, fn) { state.listeners.trigger = fn; } };
  const closeBtn = { addEventListener(ev, fn) { state.listeners.close = fn; } };
  const root = {
    hidden: true, attrs: attrMap,
    getAttribute(k) { return Object.prototype.hasOwnProperty.call(attrMap, k) ? attrMap[k] : null; },
    remove() { state.removed = true; },
    querySelector(sel) {
      if (sel === '[data-ln-lp-open]') return defaults.style === 'birthday' ? trigger : null;
      if (sel === '[data-ln-lp-backdrop]') return backdrop;
      if (sel === '.ln-lp-dialog') return dialog;
      if (sel === '[data-ln-lp-form]') return form;
      if (sel === '[data-ln-lp-error]') return errorEl;
      if (sel === '[data-ln-lp-success]') return successEl;
      if (sel === '.ln-lp-submit') return submitBtn;
      return null;
    },
    querySelectorAll(sel) { return sel === '[data-ln-lp-close]' ? [closeBtn] : []; },
  };
  const document = {
    activeElement: {},
    querySelector(sel) { return sel === '[data-ln-lp]' ? root : null; },
    addEventListener(ev, fn) { state.docListeners[ev] = fn; },
    removeEventListener(ev) { delete state.docListeners[ev]; },
  };
  const ctx = {
    document, location: { search }, URLSearchParams,
    localStorage: mkStore(state.local), sessionStorage: mkStore(state.session),
    FormData: class { get(k) { return fields[k] == null ? '' : fields[k]; } },
    fetch(url, init) { state.fetch.push({ url, init, body: JSON.parse(init.body) }); return Promise.resolve({ ok: reply.status >= 200 && reply.status < 300, status: reply.status, json: () => Promise.resolve(reply.body) }); },
  };
  vm.runInNewContext(popup.lnpClient(), ctx);
  return { state, root, dialog, backdrop, errorEl, successEl, submitBtn, form, submitHandler, getSubmitHandler: () => submitHandler };
}

{
  const preview = runClient({ search: '?ln_preview=1' });
  assert.ok(preview.state.removed && preview.dialog.hidden, '?ln_preview=1 removes popup');
  const test = runClient({ search: '?ln_test=1' });
  assert.ok(test.state.removed, '?ln_test=1 removes popup');
  const joined = runClient({ local: { 'ms_lp_joined:x': '1' } });
  assert.ok(joined.state.removed && joined.dialog.hidden, 'joined visitor never gets the popup again');

  const entry = runClient();
  assert.equal(entry.dialog.hidden, false, 'show_on_entry opens dialog on first visit');
  assert.equal(entry.root.hidden, false);
  assert.ok(entry.state.local['ms_lp_seen:x'] && entry.state.session['ms_lp_session:x'], 'entry marks seen + session');
  assert.ok(entry.dialog.focused, 'first focusable gets focus');

  const noEntry = runClient({ attrs: { 'show-entry': '0' } });
  assert.equal(noEntry.dialog.hidden, true, 'show_on_entry off does not auto-open');
  assert.equal(noEntry.root.hidden, true);

  const repeat = runClient({ local: { 'ms_lp_seen:x': '1' }, attrs: { 'show-entry': '0', 'show-repeat': '1' } });
  assert.equal(repeat.dialog.hidden, false, 'show_on_repeat opens on a return visit once per session');
  const repeatSameSession = runClient({ local: { 'ms_lp_seen:x': '1' }, session: { 'ms_lp_session:x': '1' }, attrs: { 'show-entry': '0', 'show-repeat': '1' } });
  assert.equal(repeatSameSession.dialog.hidden, true, 'repeat does not reopen twice in one session');
  const repeatOff = runClient({ local: { 'ms_lp_seen:x': '1' }, attrs: { 'show-entry': '0', 'show-repeat': '0' } });
  assert.equal(repeatOff.dialog.hidden, true, 'repeat off stays closed for a returning visitor');

  const birthday = runClient({ attrs: { style: 'birthday' }, fields: {} });
  assert.equal(birthday.dialog.hidden, true, 'birthday style does not auto-open');
  assert.equal(birthday.root.hidden, false, 'birthday trigger visible');
  birthday.state.listeners.trigger();
  assert.equal(birthday.dialog.hidden, false, 'trigger opens the birthday dialog');
  birthday.state.docListeners.keydown({ key: 'Escape', preventDefault() {} });
  assert.equal(birthday.dialog.hidden, true, 'Escape closes');
  assert.equal(birthday.root.hidden, false, 'birthday trigger stays after close');

  const center = runClient({ fields: { name: 'Pat', email: 'bad', consent: true } });
  center.state.docListeners.keydown?.({ key: 'Escape', preventDefault() {} });
  center.getSubmitHandler()({ preventDefault() {} });
  await new Promise(r => setTimeout(r, 0));
  assert.equal(center.state.fetch.length, 0, 'client rejects invalid email before fetch');
  assert.equal(center.errorEl.textContent, 'Please enter a valid email.');

  const ok = runClient({ fields: { name: 'Pat Guest', email: 'pat@example.com', phone: '405-555-0100', birthday: '1990-05-04', location: 'main', consent: true }, reply: { status: 200, body: { ok: true } } });
  ok.state.docListeners.keydown?.({ key: 'Escape', preventDefault() {} });
  ok.getSubmitHandler()({ preventDefault() {} });
  await new Promise(r => setTimeout(r, 0)); await new Promise(r => setTimeout(r, 0));
  assert.equal(ok.state.fetch.length, 1, 'valid client submit posts once');
  assert.equal(ok.state.fetch[0].url, '/api/loyalty');
  assert.equal(ok.state.fetch[0].body.email, 'pat@example.com');
  assert.equal(ok.state.fetch[0].body.consent, true);
  assert.equal(ok.form.hidden, true, 'form hides after success');
  assert.equal(ok.successEl.hidden, false, 'success message shown');
  assert.equal(ok.state.local['ms_lp_joined:x'], '1', 'joined stored after success');
  assert.equal(ok.submitBtn.disabled, false, 'submit re-enabled');

  const err = runClient({ fields: { name: 'Pat', email: 'pat@example.com', consent: true }, reply: { status: 400, body: { ok: false, error: 'Please check the form and try again.' } } });
  err.state.docListeners.keydown?.({ key: 'Escape', preventDefault() {} });
  err.getSubmitHandler()({ preventDefault() {} });
  await new Promise(r => setTimeout(r, 0)); await new Promise(r => setTimeout(r, 0));
  assert.equal(err.errorEl.textContent, 'Please check the form and try again.');
  assert.equal(err.successEl.hidden, true);
}

// ---- 3. Legacy workers + Feast/Taste end-to-end ----
const legacySites = [
  { key: 'meiji', file: 'sites/meiji/worker.js', slug: 'meiji', host: 'https://meijiok.com', secret: 'meiji-secret', name: 'Meiji', locations: [{ slug: 'midwest-city', name: 'Midwest City' }, { slug: 'okc-memorial', name: 'OKC Memorial' }], location: 'okc-memorial' },
  { key: 'cove', file: 'sites/cove/worker.js', slug: 'catfishcove', host: 'https://catfishcove.co', secret: 'cove-secret', name: 'Catfish Cove (Yukon)', locations: [{ slug: 'yukon', name: 'Yukon' }], location: 'yukon' },
  { key: 'canrocks', file: 'sites/canrocks/worker.js', slug: 'canrocks', host: 'https://canrocks.loadednacho.com', secret: 'canrocks-secret', name: "Canrock's", locations: [{ slug: 'norman', name: 'Norman' }], location: 'norman' },
  { key: 'loadednacho', file: 'sites/loadednacho/worker.js', slug: 'loadednacho', host: 'https://loadednacho.com', secret: 'ln-secret', name: 'Loaded Nacho', locations: [{ slug: 'okc', name: 'OKC' }], location: 'okc' },
];
execFileSync(process.execPath, ['build.mjs'], { cwd: path.join(ROOT, 'sites/feast-toc-src'), stdio: 'pipe' });
const feastSites = [
  { key: 'feast', file: 'sites/feast-toc-src/dist/feast-loadednacho.js', slug: 'feastbuffet', host: 'https://feastbuffetok.com', secret: 'feast-secret', name: 'Feast Buffet', locations: [{ slug: 'okc', name: 'Oklahoma City' }, { slug: 'midwest-city', name: 'Midwest City' }], location: 'okc', feast: true },
  { key: 'toc', file: 'sites/feast-toc-src/dist/tasteofchina-loadednacho.js', slug: 'tasteofchina', host: 'https://tasteofchinaok.com', secret: 'toc-secret', name: 'Taste of China', locations: [{ slug: 'okc', name: 'Oklahoma City' }], location: 'okc', feast: true },
];

let seq = 0;
async function freshWorker(file) {
  return (await import(pathToFileURL(path.join(ROOT, file)).href + '?popup=' + (++seq))).default;
}

function mockPortal() {
  const calls = [];
  const state = { submitReply: () => json({ ok: true, id: 1 }, 201), sitePayload: null, modules: { loyalty: true } };
  globalThis.fetch = async (url, init = {}) => {
    const u = new URL(String(url));
    const rec = { url: String(url), path: u.pathname, method: init.method || 'GET', headers: new Headers(init.headers || {}), body: init.body };
    calls.push(rec);
    if (u.pathname === '/api/site-submit/v1/loyalty-member') return state.submitReply(rec);
    if (u.pathname.startsWith('/api/site-submit/')) return json({ ok: true, id: 9 }, 201);
    if (u.pathname.startsWith('/api/site/')) return state.sitePayload ? json(state.sitePayload) : json({ error: 'not found' }, 404);
    if (u.pathname.startsWith('/api/public/modules/')) return json(state.modules);
    if (u.pathname.startsWith('/api/hours/')) return json({ client: 'Test', hours: [], locations: [], tz: 'America/Chicago' });
    if (u.pathname.startsWith('/api/contact/')) return json({ client: 'Test' });
    if (u.pathname.startsWith('/api/social/')) return json({});
    if (u.pathname.startsWith('/api/menu/')) return json({ client: 'Test', categories: [] });
    if (u.pathname.startsWith('/api/jobs/')) return json({ jobs: [] });
    if (u.pathname === '/api/version') return json({ version: '1.0.0' });
    if (u.pathname === '/api/site') return json({ error: 'unavailable' }, 503);
    return json({ error: 'not found' }, 404);
  };
  return { calls, state };
}

function envFor(site, html = '<!doctype html><html><head><title>T</title></head><body><main><h1>Hi</h1></main></body></html>') {
  return {
    SITE_SUBMIT_SECRET: JSON.stringify({ current: site.secret, previous: '' }),
    SITE_SUBMIT_URL: 'https://portal.example',
    ASSETS: { fetch: async () => new Response(html, { status: 200, headers: { 'content-type': 'text/html; charset=utf-8' } }) },
  };
}

async function get(worker, site, pathname, env, init) {
  const tasks = [];
  const res = await worker.fetch(new Request(site.host + pathname, init), env, { waitUntil(p) { tasks.push(Promise.resolve(p).catch(() => {})); } });
  const text = await res.text();
  await Promise.all(tasks);
  return { res, text };
}

async function apiPost(worker, site, payload, env, raw = false) {
  const body = raw ? payload : JSON.stringify(payload);
  const res = await worker.fetch(new Request(site.host + '/api/loyalty', { method: 'POST', headers: { 'content-type': 'application/json' }, body }), env, { waitUntil() {} });
  const text = await res.text();
  let j = null; try { j = JSON.parse(text); } catch (e) {}
  return { status: res.status, j, text };
}

const good = site => ({ name: ' Pat Guest ', email: 'Pat@Example.com', phone: '(405) 555-0100', birthday: '1990-05-04', location: site.location, consent: true, website: '', elapsed: 5000 });

for (const site of [...legacySites, ...feastSites]) {
  // A. switch off: no markup, no CSS, no script, /ln-popup.js 404, POST still validates/forwards only valid
  {
    const { calls, state } = mockPortal();
    state.sitePayload = payloadFor(site, { modules: { loyalty: true }, loyalty_popup: popupCfg({ on: false }) });
    const worker = await freshWorker(site.file);
    const env = envFor(site);
    const { res, text } = await get(worker, site, '/', env);
    assert.equal(res.status, 200, site.key + ' off page 200');
    assert.ok(!text.includes('data-ln-lp') && !text.includes('ln-popup.js?v=1') && !text.includes('data-ln-lp-css'), site.key + ' switch off exposes no popup markup/JS');
    if (site.feast) assert.ok(text.includes('<!doctype html>') && text.includes(site.name), site.key + ' page still served');
    else assert.ok(text.includes('<h1>Hi</h1>'), site.key + ' page still served');
    const js = await get(worker, site, '/ln-popup.js', env);
    assert.equal(js.res.status, 404, site.key + ' /ln-popup.js 404 when off');
  }
  // B. module off: popup switch on but modules.loyalty false -> hidden
  {
    const { state } = mockPortal();
    state.sitePayload = payloadFor(site, { modules: { loyalty: false }, loyalty_popup: popupCfg() });
    const worker = await freshWorker(site.file);
    const env = envFor(site);
    const { res, text } = await get(worker, site, '/', env);
    assert.equal(res.status, 200);
    assert.ok(!text.includes('data-ln-lp') && !text.includes('ln-popup.js?v=1'), site.key + ' module off hides popup');
    const js = await get(worker, site, '/ln-popup.js', env);
    assert.equal(js.res.status, 404, site.key + ' /ln-popup.js 404 when module off');
  }
  // C. unreachable payload: fail safe, page unchanged, JS 404
  {
    const { state } = mockPortal();
    state.sitePayload = null;
    const worker = await freshWorker(site.file);
    const env = envFor(site);
    const { res, text } = await get(worker, site, '/', env);
    assert.equal(res.status, 200);
    assert.ok(!text.includes('data-ln-lp') && !text.includes('ln-popup.js?v=1'), site.key + ' unreachable payload hides popup');
    const js = await get(worker, site, '/ln-popup.js', env);
    assert.equal(js.res.status, 404, site.key + ' /ln-popup.js 404 when payload unreachable');
  }
  // D. on: all three styles render; script + POST work
  for (const style of ['birthday', 'center', 'corner']) {
    const { calls, state } = mockPortal();
    state.sitePayload = payloadFor(site, { modules: { loyalty: true }, loyalty_popup: popupCfg({ style }) });
    const worker = await freshWorker(site.file);
    const env = envFor(site);
    const { res, text } = await get(worker, site, '/', env);
    assert.equal(res.status, 200, site.key + ' ' + style + ' page 200');
    assert.ok(text.includes('data-ln-lp') && text.includes('ln-lp--' + style) && text.includes('data-style="' + style + '"'), site.key + ' ' + style + ' markup injected');
    assert.ok(text.includes('<style data-ln-lp-css>') && text.includes('<script src="/ln-popup.js?v=1" defer></script>'), site.key + ' ' + style + ' CSS/JS injected');
    assert.ok(text.includes('Sweet deals') && text.includes('Sign me up'), site.key + ' ' + style + ' copy from payload');
    assert.equal(text.includes('data-ln-lp-open'), style === 'birthday', site.key + ' trigger only for birthday');
    assert.ok(text.indexOf('data-ln-lp-css') < text.indexOf('</head>') && text.indexOf('data-ln-lp') < text.indexOf('</body>'), site.key + ' injected in head/body');
    assert.ok(!text.includes(site.secret), site.key + ' secret never in HTML');
    if (style === 'center') {
      const js = await get(worker, site, '/ln-popup.js', env);
      assert.equal(js.res.status, 200, site.key + ' /ln-popup.js 200 when on');
      assert.ok((js.res.headers.get('content-type') || '').includes('javascript'), site.key + ' JS content-type');
      assert.ok(js.text.includes('ms_lp_seen:') && js.text.includes('ln_preview') && js.text.includes('/api/loyalty'), site.key + ' JS is the popup client');
      assert.ok(!js.text.includes(site.secret) && !js.text.includes('SITE_SUBMIT_SECRET'), site.key + ' JS has no secret');
    }
  }
  // E. POST /api/loyalty validation, forwarding, error mapping
  {
    const { calls, state } = mockPortal();
    state.sitePayload = payloadFor(site, { modules: { loyalty: true }, loyalty_popup: popupCfg() });
    const worker = await freshWorker(site.file);
    const env = envFor(site);

    const notPost = await get(worker, site, '/api/loyalty', env);
    assert.equal(notPost.res.status, 405, site.key + ' GET /api/loyalty 405');

    const wrongMethod = await apiPost(worker, site, { ...good(site), email: 'nope' }, env);
    assert.equal(wrongMethod.status, 400, site.key + ' invalid email 400');
    assert.equal(calls.filter(c => c.path === '/api/site-submit/v1/loyalty-member').length, 0, site.key + ' nothing forwarded on bad email');

    const noConsent = await apiPost(worker, site, { ...good(site), consent: false }, env);
    assert.equal(noConsent.status, 400, site.key + ' missing consent 400');

    const badPhone = await apiPost(worker, site, { ...good(site), phone: 'abc' }, env);
    assert.equal(badPhone.status, 400, site.key + ' bad phone 400');

    const badBirthday = await apiPost(worker, site, { ...good(site), birthday: '1990-02-31' }, env);
    assert.equal(badBirthday.status, 400, site.key + ' bad birthday 400');

    if (site.locations.length > 1) {
      const badLoc = await apiPost(worker, site, { ...good(site), location: 'nowhere' }, env);
      assert.equal(badLoc.status, 400, site.key + ' unknown location 400 for multi-location');
    }

    const noName = await apiPost(worker, site, { ...good(site), name: '  ' }, env);
    assert.equal(noName.status, 400, site.key + ' missing name 400');

    const honeypot = await apiPost(worker, site, { ...good(site), website: 'http://spam.example' }, env);
    assert.equal(honeypot.status, 200, site.key + ' honeypot 200');
    assert.equal(honeypot.j.ok, true);
    assert.equal(calls.filter(c => c.path === '/api/site-submit/v1/loyalty-member').length, 0, site.key + ' honeypot drops without forwarding');

    const big = await apiPost(worker, site, JSON.stringify({ ...good(site), name: 'x'.repeat(9000) }), env, true);
    assert.equal(big.status, 413, site.key + ' oversized body 413');

    const malformed = await apiPost(worker, site, '{not json', env, true);
    assert.equal(malformed.status, 400, site.key + ' malformed JSON 400');

    const before = calls.filter(c => c.path === '/api/site-submit/v1/loyalty-member').length;
    const ok = await apiPost(worker, site, good(site), env);
    assert.equal(ok.status, 200, site.key + ' valid POST 200');
    assert.deepEqual(ok.j, { ok: true });
    const submits = calls.filter(c => c.path === '/api/site-submit/v1/loyalty-member');
    assert.equal(submits.length, before + 1, site.key + ' forwarded once');
    const call = submits[submits.length - 1];
    assert.equal(call.url, 'https://portal.example/api/site-submit/v1/loyalty-member');
    assert.equal(call.method, 'POST');
    assert.equal(call.headers.get('authorization'), 'Bearer ' + site.secret, site.key + ' server-side secret sent');
    assert.match(call.headers.get('idempotency-key'), UUID_V4, site.key + ' idempotency key UUID');
    const sent = JSON.parse(call.body);
    assert.equal(sent.site, site.slug);
    assert.ok(/^\d{4}-\d{2}-\d{2}T/.test(sent.submitted_at));
    assert.deepEqual(sent.data, {
      name: 'Pat Guest', email: 'pat@example.com', phone: '(405) 555-0100', birthday: '1990-05-04',
      location: site.location, consent: true, website: '', elapsed: 5000,
    }, site.key + ' exact loyalty-member payload');

    if (site.locations.length === 1) {
      const forced = await apiPost(worker, site, { ...good(site), location: 'other' }, env);
      assert.equal(forced.status, 200, site.key + ' single-location POST 200');
      const last = calls.filter(c => c.path === '/api/site-submit/v1/loyalty-member').pop();
      assert.equal(JSON.parse(last.body).data.location, site.locations[0].slug, site.key + ' single location forced to the only slug');
    }

    state.submitReply = () => json({ ok: false, error: 'Please check the form.' }, 400);
    const up400 = await apiPost(worker, site, good(site), env);
    assert.equal(up400.status, 400, site.key + ' upstream 400 maps to 400');
    assert.equal(up400.j.error, 'Please check the form and try again.', site.key + ' upstream 400 uses the shared submit error copy');

    state.submitReply = () => json({}, 429);
    const up429 = await apiPost(worker, site, good(site), env);
    assert.equal(up429.status, 503, site.key + ' upstream 429 after retries answers 503 like the shared submit client');
    assert.equal(up429.j.error, 'We couldn’t send your form right now. Your information has not been submitted. Please try again.');

    state.submitReply = () => new Response('{}', { status: 500, headers: { 'content-type': 'application/json' } });
    const up500 = await apiPost(worker, site, good(site), env);
    assert.equal(up500.status, 503, site.key + ' upstream 500 maps to 503');
  }
}

// E2. loadednacho (no lnBridge) memoizes a failed payload lookup briefly instead of waiting on every page
{
  const { calls, state } = mockPortal();
  state.sitePayload = null;
  const site = legacySites.find(s => s.key === 'loadednacho');
  const worker = await freshWorker(site.file);
  const env = envFor(site);
  await get(worker, site, '/', env);
  await get(worker, site, '/', env);
  assert.equal(calls.filter(c => c.path === '/api/site/loadednacho').length, 1, 'failed payload lookup is negatively memoized');
}

// F. Static page files untouched on disk (no rebuilds) and every worker carries the shared block
for (const rel of ['sites/loadednacho/worker.js', 'sites/meiji/worker.js', 'sites/canrocks/worker.js', 'sites/cove/worker.js', 'sites/feast-toc-src/worker.tpl.js']) {
  const src = readFileSync(path.join(ROOT, rel), 'utf8');
  assert.ok(src.includes('LN-POPUP:START') && src.includes('LN-POPUP:END'), rel + ' has LN-POPUP markers');
  assert.ok(src.includes('data-ln-lp-css') && src.includes('lnpApi(req, env'), rel + ' wired popup routes');
}
assert.ok(popup.lnpClient().includes('ms_lp_joined:'));

console.log('loyalty popup (legacy workers + feast/toc): all checks pass');
