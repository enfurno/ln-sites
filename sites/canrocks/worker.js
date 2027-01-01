/* LN-BRIDGE:START — generated from shared/ln-bridge/hours.js, do not edit in place */
// LN bridge — hours half, v1. The only hours-rendering implementation in this repo.
// Deployed sites get this file injected into worker.js between the LN-BRIDGE markers by
// tools/bridge.mjs; tools/bridge.mjs --check fails when a site block differs from this file.
//
// Payload: GET https://mothersauce.app/api/site/<slug> (base follows env.SITE_SUBMIT_URL), public JSON.
// If that payload is unavailable, lnBridge falls back to /api/hours/<slug> and adapts it to v1.
//
// Rules: served HTML must be right with JS off; data-live="1" marks bridge values;
// an empty/TBD block is never rendered over hours the payload has; a failed fetch keeps
// the last known good payload, and the caller keeps the existing markup when there is none.

const LNBR_D = ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday'];
const LNBR_S = { Monday: 'Mon', Tuesday: 'Tue', Wednesday: 'Wed', Thursday: 'Thu', Friday: 'Fri', Saturday: 'Sat', Sunday: 'Sun' };
const LNBR_SO = { Monday: 'Mo', Tuesday: 'Tu', Wednesday: 'We', Thursday: 'Th', Friday: 'Fr', Saturday: 'Sa', Sunday: 'Su' };
const LNBR_MEMO = new Map(); // slug -> { t, v }
const LNBR_TTL = 60000;

function lnbrEsc(s) {
  return String(s).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
}
function lnbrTime(v, lower) {
  const p = String(v || '').split(':'), h = +p[0] || 0, m = p[1] || '00';
  const s = (h % 12 || 12) + (m !== '00' ? ':' + m : '');
  return s + (h < 12 ? (lower ? 'am' : ' AM') : (lower ? 'pm' : ' PM'));
}
function lnbrOk(hours) {
  return Array.isArray(hours) && hours.some(x => x && (x.closed || (x.open && x.close)));
}
function lnbrGroups(hours) {
  const by = {};
  (hours || []).forEach(x => { if (x && x.day) by[x.day] = x });
  const key = d => { const x = by[d]; return !x ? '?' : x.closed ? 'closed' : (x.open && x.close ? x.open + '-' + x.close : '?') };
  let start = 0;
  if (key('Sunday') === key('Monday')) {
    start = 6; let n = 0;
    while (n++ < 6 && key(LNBR_D[start - 1]) === key(LNBR_D[start])) start--;
    if (n >= 7) start = 0;
  }
  const out = [];
  for (let j = 0; j < 7; j++) {
    const d = LNBR_D[(start + j) % 7], v = key(d);
    if (out.length && out[out.length - 1].v === v) out[out.length - 1].e = d;
    else out.push({ s: d, e: d, v });
  }
  return out.filter(g => g.v !== '?');
}
function lnbrFmt(hours, lower, sep) {
  return lnbrGroups(hours).map(g => {
    const dd = LNBR_S[g.s] + (g.e !== g.s ? (lower ? ' – ' : '–') + LNBR_S[g.e] : '');
    if (g.v === 'closed') return dd + ' closed';
    const p = g.v.split('-');
    return dd + ' ' + lnbrTime(p[0], lower) + (lower ? ' – ' : '–') + lnbrTime(p[1], lower);
  }).join(sep);
}
function lnbrPick(data, loc) {
  const ls = (data && data.locations) || [];
  if (loc) return ls.find(l => l.slug === loc) || null;
  if (ls.length) return ls.find(l => l.status === 'open') || ls[0];
  return null;
}
function lnbrAttrs(tag) {
  const g = n => {
    const m = tag.match(new RegExp('\\b' + n + '\\s*=\\s*"([^"]*)"', 'i'));
    return m ? m[1] : '';
  };
  return { loc: g('data-loc'), lo: g('data-fmt') === 'lower', br: g('data-sep') === 'br' };
}
function lnbrList(hours, lower) {
  return lnbrGroups(hours).map(g => {
    const dt = LNBR_S[g.s] + (g.e !== g.s ? (lower ? ' – ' : '–') + LNBR_S[g.e] : '');
    if (g.v === 'closed') return '<dt>' + lnbrEsc(dt) + '</dt><dd>Closed</dd>';
    const p = g.v.split('-');
    return '<dt>' + lnbrEsc(dt) + '</dt><dd>' + lnbrEsc(lnbrTime(p[0], lower) + (lower ? ' – ' : '–') + lnbrTime(p[1], lower)) + '</dd>';
  }).join('');
}

// /api/hours/<slug> -> v1 payload, for the window before the payload ships.
export function lnBridgeAdapt(d, slug) {
  const locs = ((d && d.locations) || []).map(l => ({
    slug: l.slug, name: l.name || '', status: l.status || 'open',
    address: l.address || '', phone: l.phone || '', email: l.email || '',
    hours: Array.isArray(l.hours) ? l.hours : [],
    holidays: Array.isArray(l.holidays) ? l.holidays : [],
    specials: Array.isArray(l.specials) ? l.specials : [],
  }));
  if (!locs.length && d && Array.isArray(d.hours) && d.hours.length) {
    locs.push({ slug: '', name: d.client || '', status: 'open', address: '', phone: '', email: '', hours: d.hours, holidays: Array.isArray(d.holidays) ? d.holidays : [], specials: [] });
  }
  return {
    v: 1, slug: String(slug || ''), name: (d && d.client) || '', site_url: '',
    updated: (d && d.updated) || null, tz: (d && d.tz) || 'America/Chicago',
    contact: {}, locations: locs, modules: {}, ordering: { on: false, url: null, locations: [] }, social: {},
  };
}

// One portal call per slug per 60s; last known good is returned when the portal is down.
export async function lnBridge(env, slug) {
  const k = String(slug || '');
  if (!k || !env) return null;
  const base = String(env.SITE_SUBMIT_URL || 'https://mothersauce.app').replace(/\/+$/, '');
  const get = path => fetch(base + path, { headers: { accept: 'application/json' }, signal: AbortSignal.timeout(2500) });
  const hit = LNBR_MEMO.get(k), now = Date.now();
  if (hit && now - hit.t < LNBR_TTL) return hit.v;
  let data = null;
  try {
    const r = await get('/api/site/' + encodeURIComponent(k));
    if (r.ok) {
      const j = await r.json();
      if (j && j.v === 1 && Array.isArray(j.locations)) data = j;
    }
  } catch (e) { }
  if (!data) {
    try {
      const r = await get('/api/hours/' + encodeURIComponent(k));
      if (r.ok) {
        const j = await r.json();
        // A valid but empty feed is still a payload (a coming-soon site): adapt it so
        // /api/site answers instead of 503 and the site keeps its TBD placeholders.
        if (j && (Array.isArray(j.locations) || Array.isArray(j.hours))) data = lnBridgeAdapt(j, k);
      }
    } catch (e) { }
  }
  if (data) { LNBR_MEMO.set(k, { t: now, v: data }); return data; }
  return hit ? hit.v : null;
}

// Server-side rewrite of the three markers. Returns the HTML unchanged when data is null.
export function lnBridgeRender(html, data) {
  if (!data || !html) return html;
  html = html.replace(/<(dl)([^>]*\bdata-ln-hours-list\b[^>]*)>[\s\S]*?<\/dl>/gi, (m, tag, at) => {
    const a = lnbrAttrs(at), l = lnbrPick(data, a.loc);
    if (!l || !lnbrOk(l.hours)) return m;
    const live = /\bdata-live\s*=/.test(at) ? '' : ' data-live="1"';
    return '<' + tag + at + live + '>' + lnbrList(l.hours, a.lo) + '</' + tag + '>';
  });
  html = html.replace(/<([a-z][\w-]*)([^>]*\bdata-ln-hours(?![\w-])[^>]*)>[\s\S]*?<\/\1>/gi, (m, tag, at) => {
    const a = lnbrAttrs(at), l = lnbrPick(data, a.loc);
    if (!l || !lnbrOk(l.hours)) return m;
    const s = lnbrFmt(l.hours, a.lo, a.br ? '<br>' : ' · ');
    const live = /\bdata-live\s*=/.test(at) ? '' : ' data-live="1"';
    return '<' + tag + at + live + '>' + (a.br ? s : lnbrEsc(s)) + '</' + tag + '>';
  });
  html = html.replace(/(<script[^>]*\bdata-ln-hours-ld\b[^>]*>)([\s\S]*?)(<\/script>)/gi, (m, open, body, close) => {
    try {
      const a = lnbrAttrs(open.slice(1)), l = lnbrPick(data, a.loc);
      if (!l || !lnbrOk(l.hours)) return m;
      const j = JSON.parse(body), sp = [], oh = [];
      let target = j;
      if (Array.isArray(j['@graph'])) target = j['@graph'].find(x => x && (
        x.openingHours || x.openingHoursSpecification ||
        x['@type'] === 'Restaurant' || (Array.isArray(x['@type']) && x['@type'].includes('Restaurant'))
      ));
      if (!target) return m;
      lnbrGroups(l.hours).forEach(g => {
        if (g.v === 'closed') return;
        const p = g.v.split('-'), days = [];
        let i = LNBR_D.indexOf(g.s), n = 0;
        while (n++ < 8) { days.push(LNBR_D[i]); if (LNBR_D[i] === g.e) break; i = (i + 1) % 7 }
        sp.push({ '@type': 'OpeningHoursSpecification', dayOfWeek: days.length === 1 ? days[0] : days, opens: p[0], closes: p[1] });
        oh.push(LNBR_SO[g.s] + (g.e !== g.s ? '-' + LNBR_SO[g.e] : '') + ' ' + p[0] + '-' + p[1]);
      });
      target.openingHoursSpecification = sp;
      target.openingHours = oh;
      return open + JSON.stringify(j) + close;
    } catch (e) { return m }
  });
  return html;
}

// Browser refresh, generated from the same formatter. The worker serves this at /ln-hours.js.
export function lnBridgeClient() {
  const helpers = [lnbrEsc, lnbrTime, lnbrOk, lnbrGroups, lnbrFmt, lnbrPick, lnbrList].map(f => String(f)).join('\n');
  return `(function(){
var LNBR_D=${JSON.stringify(LNBR_D)},LNBR_S=${JSON.stringify(LNBR_S)},LNBR_SO=${JSON.stringify(LNBR_SO)};
${helpers}
var E=document.querySelectorAll('[data-ln-hours]'),K=document.querySelectorAll('[data-ln-hours-list]'),L=document.querySelector('script[type="application/ld+json"][data-ln-hours-ld]');
if(!E.length&&!K.length&&!L)return;
function attrs(el){return{loc:el.getAttribute('data-loc')||'',lo:el.getAttribute('data-fmt')==='lower',br:el.getAttribute('data-sep')==='br'}}
fetch('/api/site',{credentials:'omit'}).then(function(r){return r.ok?r.json():null}).then(function(d){if(!d)return;
[].forEach.call(E,function(el){var a=attrs(el),l=lnbrPick(d,a.loc);if(!l||!lnbrOk(l.hours))return;var s=lnbrFmt(l.hours,a.lo,a.br?'\\n':' · ');if(a.br){el.textContent='';s.split('\\n').forEach(function(x,i){if(i)el.appendChild(document.createElement('br'));el.appendChild(document.createTextNode(x))})}else el.textContent=s;el.setAttribute('data-live','1')});
[].forEach.call(K,function(el){var a=attrs(el),l=lnbrPick(d,a.loc);if(!l||!lnbrOk(l.hours))return;el.textContent='';lnbrGroups(l.hours).forEach(function(g){var dt=document.createElement('dt'),dd=document.createElement('dd');dt.textContent=LNBR_S[g.s]+(g.e!==g.s?(a.lo?' – ':'–')+LNBR_S[g.e]:'');if(g.v==='closed')dd.textContent='Closed';else{var p=g.v.split('-');dd.textContent=lnbrTime(p[0],a.lo)+(a.lo?' – ':'–')+lnbrTime(p[1],a.lo)}el.appendChild(dt);el.appendChild(dd)});el.setAttribute('data-live','1')});
if(L){try{var j=JSON.parse(L.textContent),a=attrs(L),l=lnbrPick(d,a.loc);if(l&&lnbrOk(l.hours)){var t=j;if(Array.isArray(j['@graph']))t=j['@graph'].filter(function(x){return x&&(x.openingHours||x.openingHoursSpecification||x['@type']==='Restaurant'||(Array.isArray(x['@type'])&&x['@type'].indexOf('Restaurant')>=0))})[0];if(t){var sp=[],oh=[];lnbrGroups(l.hours).forEach(function(g){if(g.v==='closed')return;var p=g.v.split('-'),days=[],i=LNBR_D.indexOf(g.s),n=0;while(n++<8){days.push(LNBR_D[i]);if(LNBR_D[i]===g.e)break;i=(i+1)%7}sp.push({'@type':'OpeningHoursSpecification',dayOfWeek:days.length===1?days[0]:days,opens:p[0],closes:p[1]});oh.push(LNBR_SO[g.s]+(g.e!==g.s?'-'+LNBR_SO[g.e]:'')+' '+p[0]+'-'+p[1])});t.openingHoursSpecification=sp;t.openingHours=oh;L.textContent=JSON.stringify(j)}}}catch(e){}}
}).catch(function(){})})();`;
}
/* LN-BRIDGE:END */
async function lnBridgeHtml(r,e){const ct=r.headers.get('content-type')||'';if(!ct.includes('text/html')||!r.body)return r;const html=await r.text();if(!html.includes('data-ln-hours'))return new Response(html,r);const d=await lnBridge(e,LN_CFG.biz);if(!d)return new Response(html,r);return new Response(lnBridgeRender(html,d,{slug:LN_CFG.biz}),{status:r.status,statusText:r.statusText,headers:r.headers})}
const __lnInner ={async fetch(r,e,__x){if(new URL(r.url).pathname==='/api/hit'){if(r.method!=='POST')return new Response(null,{status:405});const __u=new URL(r.url);let d={};try{d=JSON.parse(await r.text())}catch(e){}if(!d||typeof d!=='object'||Array.isArray(d))d={};__x.waitUntil(lnEventsHit(e,{host:__u.hostname,path:String(d.p||'/').slice(0,200),ref:String(d.r||'').slice(0,300),q:String(d.q||'').slice(0,500),t:d.t?1:0,ua:r.headers.get('user-agent')||'',country:(r.cf&&r.cf.country)||'',city:(r.cf&&r.cf.city)||''}));return new Response(null,{status:204,headers:{'cache-control':'no-store'}})}if(new URL(r.url).pathname==='/api/hours'){const __c=caches.default,__k=new Request('https://'+new URL(r.url).hostname+'/api/hours?v=1');let __r=await __c.match(__k);if(!__r){let __p=null;try{__p=await lnPortalGet(e,'/api/hours/canrocks',2500)}catch(e){}if(!__p||!__p.ok)return new Response('{"error":"unavailable"}',{status:503,headers:{'content-type':'application/json','cache-control':'no-store'}});__r=new Response(await __p.text(),{headers:{'content-type':'application/json; charset=utf-8','cache-control':'public, max-age=60','x-content-type-options':'nosniff'}});__x.waitUntil(__c.put(__k,__r.clone()))}return new Response(await __r.text(),{headers:{'content-type':'application/json; charset=utf-8','cache-control':'public, max-age=60','x-content-type-options':'nosniff'}})}const __u=new URL(r.url);
if(__u.pathname==='/api/site'){const d=await lnBridge(e,LN_CFG.biz);if(!d)return new Response('{"error":"unavailable"}',{status:503,headers:{'content-type':'application/json','cache-control':'no-store'}});return new Response(JSON.stringify(d),{headers:{'content-type':'application/json; charset=utf-8','cache-control':'public, max-age=60','x-content-type-options':'nosniff'}})}
if(__u.pathname==='/ln-hours.js')return new Response(lnBridgeClient(),{headers:{'content-type':'application/javascript; charset=utf-8','cache-control':'public, max-age=300'}});
return e.ASSETS.fetch(r)}}
;const LN_CFG={"biz": "canrocks", "base": "https://canrocks.loadednacho.com", "phone": "us", "locs": ["norman"], "pages": {"/careers": "applications", "/reservations": "reservations", "/catering": "catering"}, "api": {"/api/apply": "applications", "/api/reserve": "reservations", "/api/catering": "catering"}, "newApi": ["/api/apply", "/api/reserve", "/api/catering"]};
// ===== LN module gate v1 =====
// Append this to a site Worker whose own handler is renamed: `export default` -> `const __lnInner =`.
// Needs bindings: ASSETS and SITE_SUBMIT_SECRET. Public modules are read over HTTPS from Mother Sauce.
// Config: const LN_CFG = { biz, base, phone, locs:[slug,...], pages:{'/careers':'applications',...}, api:{'/api/apply':'applications',...}, newApi:['/api/apply',...] };
// Rules: a module is OFF only when the feed explicitly says false. If the feed is unreachable, everything shows (fallback).
const __LNJ = (o, s = 200) => new Response(JSON.stringify(o), { status: s, headers: { 'content-type': 'application/json', 'cache-control': 'no-store' } });
let __lnMem = null;
async function lnMods(env, ctx) {
  if (__lnMem && Date.now() - __lnMem.t < 30000) return __lnMem.m;
  const key = new Request('https://ln-gate.cache/modules/' + LN_CFG.biz), c = caches.default;
  try { const hit = await c.match(key); if (hit) { const m = await hit.json(); __lnMem = { t: Date.now(), m }; return m } } catch { }
  try {
    const r = await lnPortalGet(env, '/api/public/modules/' + LN_CFG.biz, 2500);
    if (!r.ok) return null; const m = await r.json(); __lnMem = { t: Date.now(), m };
    ctx.waitUntil(c.put(key, new Response(JSON.stringify(m), { headers: { 'content-type': 'application/json', 'cache-control': 'public, max-age=30' } })).catch(() => { }));
    return m;
  } catch { return null }
}
const lnOff = (m, k) => !!(m && k && m[k] === false);
const lnNorm = p => { p = p.replace(/\/+$/, '') || '/'; return p.endsWith('.html') ? (p.slice(0, -5).replace(/\/index$/, '') || '/') : p };
function lnPageMod(p) { const n = lnNorm(p); if (n === '/blog' || n.startsWith('/blog/')) return 'blog'; return LN_CFG.pages[n] || null }
async function ln404(req, env, m) {
  let body = 'Not found', h = { 'content-type': 'text/plain' };
  try { const r = await env.ASSETS.fetch(new Request(new URL('/404.html', req.url))); if (r.ok || r.status === 404) { body = await r.text(); h = { 'content-type': 'text/html; charset=utf-8' } } } catch { }
  return lnStrip(new Response(body, { status: 404, headers: { ...h, 'x-robots-tag': 'noindex', 'cache-control': 'no-store' } }), m);
}
function lnStrip(res, m) {
  const off = m ? Object.keys(m).filter(k => m[k] === false && k !== 'blog_nav') : [], hideBlogNav = !!m && m.blog !== false && m.blog_nav === false; if (!off.length && !hideBlogNav) return res;
  let rw = new HTMLRewriter(); for (const k of off) rw = rw.on(`[data-ln-mod="${k}"]`, { element(e) { e.remove() } });
  if (hideBlogNav) for (const sel of ['header [data-ln-mod="blog"]', 'nav [data-ln-mod="blog"]', 'footer [data-ln-mod="blog"]', '.drawer [data-ln-mod="blog"]', '.mnav [data-ln-mod="blog"]']) rw = rw.on(sel, { element(e) { e.remove() } });
  return rw.transform(res);
}
// ---- new form APIs (no email sends anywhere) ----
const __POS = ['Server', 'Cook', 'Host', 'Busser', 'Dishwasher', 'Manager', 'Other'], __DAYS = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'], __SH = ['Lunch', 'Dinner', 'Weekends', 'Open (any)'];
const __S = (v, n) => String(v ?? '').trim().slice(0, n);
const __EM = /^[^\s@<>"']{1,64}@[a-z0-9.-]{1,190}\.[a-z]{2,}$/i;
const __PHONE_RE = /^[0-9+()\-.\s]{7,40}$/;
const __lnPhoneOk = v => { const s = String(v ?? '').trim(); if (!s) return false; const d = s.replace(/\D/g, ''); return __PHONE_RE.test(s) && d.length >= 7 && d.length <= 15 };
const __lnRealDate = s => { const v = String(s ?? ''); if (!/^\d{4}-\d{2}-\d{2}$/.test(v)) return false; const t = Date.parse(v + 'T00:00:00Z'); return Number.isFinite(t) && new Date(t).toISOString().slice(0, 10) === v };
const __lnElapsed = d => { const n = Number(d && d.elapsed); return Number.isFinite(n) && n > 0 ? Math.min(n, 3600000) : 0 };
const __lnConsent = v => v === true || v === 1 || ['1', 'true', 'yes'].includes(String(v).toLowerCase());
/* LN-SUBMIT:START — generated from shared/ln-submit/client.js, do not edit in place */
// Shared client for client-site form submissions over the Mother Sauce HTTPS API.
// Injected into each single-module site worker between the LN-SUBMIT markers by
// tools/submit-client.mjs; do not copy or edit it in a worker by hand.
//
// Contract: POST /api/site-submit/v1/{kind} with Authorization: Bearer <current secret>,
// Idempotency-Key: UUID and body { site, submitted_at, data }.
// SITE_SUBMIT_SECRET is JSON text {"current":"<token>","previous":"<token or empty>"};
// only the current token is sent as Bearer, never the raw JSON text.
// Retries only network, 429, 503 and broken 200/201 response streams, at most three retries
// reusing the same key. Malformed JSON and 400, 401, 403 or 409 are never retried.
// No personal D1 fallback.
const LN_SUBMIT_OUTAGE = 'We couldn’t send your form right now. Your information has not been submitted. Please try again.';
const LN_SUBMIT_ALREADY = 'We already have this submission. Please wait while we process it.';
const LN_SUBMIT_CHECK = 'Please check the form and try again.';
const LN_SUBMIT_RETRY_DELAYS = [250, 750, 1500];

function lnSubmitKey() {
  try {
    if (globalThis.crypto && typeof crypto.randomUUID === 'function') return crypto.randomUUID();
  } catch (e) {}
  try {
    const b = new Uint8Array(16);
    crypto.getRandomValues(b);
    b[6] = (b[6] & 0x0f) | 0x40;
    b[8] = (b[8] & 0x3f) | 0x80;
    const h = [...b].map(x => x.toString(16).padStart(2, '0')).join('');
    return h.slice(0, 8) + '-' + h.slice(8, 12) + '-' + h.slice(12, 16) + '-' + h.slice(16, 20) + '-' + h.slice(20);
  } catch (e) {}
  return 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, c => {
    const r = Math.floor(Math.random() * 16);
    return (c === 'x' ? r : (r & 3) | 8).toString(16);
  });
}

// Read only the current token out of the JSON Worker secret. Never log or return it.
function lnSubmitToken(env) {
  const raw = env && env.SITE_SUBMIT_SECRET;
  let cfg = raw;
  if (typeof raw === 'string') {
    try { cfg = JSON.parse(raw); } catch (e) { return ''; }
  }
  if (!cfg || typeof cfg !== 'object') return '';
  return typeof cfg.current === 'string' ? cfg.current.trim() : '';
}

function lnSubmitSleep(ms) {
  return new Promise(resolve => setTimeout(resolve, ms));
}

function lnSubmitOutcome(status, j) {
  if (status === 409) return { ok: false, status: 409, error: LN_SUBMIT_ALREADY, code: (j && j.error) || 'already_received' };
  if (status === 400) return { ok: false, status: 400, error: LN_SUBMIT_CHECK, code: (j && j.error) || 'invalid_submission' };
  if (status === 401 || status === 403) return { ok: false, status: 503, error: LN_SUBMIT_OUTAGE, code: status === 401 ? 'unauthorized' : 'forbidden' };
  if ((status === 201 || status === 200) && j && j.ok === true) {
    return {
      ok: true,
      status,
      id: j.id == null ? null : j.id,
      duplicate: !!j.duplicate,
      key: j.key || j.attachment_key || (j.attachment && j.attachment.key) || (j.attachment && j.attachment.id) || null,
    };
  }
  return { ok: false, status: 503, error: LN_SUBMIT_OUTAGE, code: (j && j.error) || 'temporarily_unavailable' };
}

async function lnSubmitRequest(env, path, init, opts) {
  const base = String((env && env.SITE_SUBMIT_URL) || 'https://mothersauce.app').replace(/\/+$/, '');
  const url = base + path;
  const key = (opts && opts.idempotencyKey) || lnSubmitKey();
  const headers = Object.assign({}, init.headers || {}, {
    authorization: 'Bearer ' + lnSubmitToken(env),
    'idempotency-key': key,
  });
  const attempts = LN_SUBMIT_RETRY_DELAYS.length + 1;
  for (let attempt = 0; attempt < attempts; attempt++) {
    if (attempt > 0) {
      const baseDelay = LN_SUBMIT_RETRY_DELAYS[attempt - 1] || LN_SUBMIT_RETRY_DELAYS[LN_SUBMIT_RETRY_DELAYS.length - 1];
      await lnSubmitSleep(baseDelay + Math.floor(Math.random() * 100));
    }
    let res;
    try {
      const signal = (typeof AbortSignal !== 'undefined' && typeof AbortSignal.timeout === 'function') ? AbortSignal.timeout(8000) : undefined;
      res = await fetch(url, { method: 'POST', headers, body: init.body, signal });
    } catch (e) {
      if (attempt + 1 < attempts) continue;
      return { ok: false, status: 503, error: LN_SUBMIT_OUTAGE, code: 'network' };
    }
    const status = res.status;
    if (status === 429 || status === 503) {
      if (attempt + 1 < attempts) continue;
      return { ok: false, status: 503, error: LN_SUBMIT_OUTAGE, code: status === 429 ? 'rate_limited' : 'temporarily_unavailable' };
    }
    let text;
    try {
      text = await res.text();
    } catch (e) {
      // A committed write can lose its response stream after headers; replay safely with the same key.
      if (status === 200 || status === 201) {
        if (attempt + 1 < attempts) continue;
        return { ok: false, status: 503, error: LN_SUBMIT_OUTAGE, code: 'network' };
      }
      return lnSubmitOutcome(status, null);
    }
    let j = null;
    if (text) { try { j = JSON.parse(text); } catch (e) { j = null; } }
    return lnSubmitOutcome(status, j);
  }
  return { ok: false, status: 503, error: LN_SUBMIT_OUTAGE, code: 'network' };
}

async function lnSubmit(env, site, kind, data, opts) {
  const body = JSON.stringify({ site, submitted_at: new Date().toISOString(), data });
  return lnSubmitRequest(env, '/api/site-submit/v1/' + encodeURIComponent(kind), {
    headers: { 'content-type': 'application/json' },
    body,
  }, opts);
}

// Raw file bytes, exact MIME type and the encoded filename; never multipart form data.
async function lnSubmitAttachment(env, file, opts) {
  let bytes;
  if (file && typeof file.arrayBuffer === 'function') bytes = await file.arrayBuffer();
  else if (file instanceof ArrayBuffer || ArrayBuffer.isView(file)) bytes = file;
  else bytes = new Uint8Array(0);
  const filename = (opts && opts.filename) || (file && file.name) || 'file';
  const mime = (opts && opts.contentType) || (file && file.type) || 'application/octet-stream';
  return lnSubmitRequest(env, '/api/site-submit/v1/application-attachment', {
    headers: {
      'content-type': mime,
      'x-file-name': encodeURIComponent(String(filename)),
    },
    body: bytes,
  }, opts);
}

// Future reservation manage updates need the visitor IP as a header, never in data.
async function lnSubmitReservationUpdate(env, site, data, opts) {
  const headers = { 'content-type': 'application/json' };
  const visitorIp = opts && (opts.visitorIp || opts.ip);
  if (visitorIp) headers['x-visitor-ip'] = String(visitorIp);
  const body = JSON.stringify({ site, submitted_at: new Date().toISOString(), data });
  return lnSubmitRequest(env, '/api/site-submit/v1/reservation-update', { headers, body }, opts);
}

// ---- Shared portal client for public reads, visits and site events ----
// Same base and per-site SITE_SUBMIT_SECRET as the form client. The secret names the site server-side;
// these calls never use the personal ln-portal binding or personal D1.
function lnPortalUrl(env, path) {
  return String((env && env.SITE_SUBMIT_URL) || 'https://mothersauce.app').replace(/\/+$/, '') + path;
}
function lnPortalSignal(ms) {
  try { return AbortSignal.timeout(ms); } catch (e) { return undefined; }
}
// Public reads (site, hours, menu, blog, forms, public modules): no secret, short timeout.
async function lnPortalGet(env, path, timeoutMs) {
  return fetch(lnPortalUrl(env, path), { headers: { accept: 'application/json' }, signal: lnPortalSignal(timeoutMs || 2500) });
}
// Visit beacon: fire-and-forget, one attempt, 3 s cap, never throws so /api/hit always answers 204.
async function lnEventsHit(env, payload) {
  try {
    await fetch(lnPortalUrl(env, '/api/site-events/v1/hit'), {
      method: 'POST',
      headers: { accept: 'application/json', 'content-type': 'application/json', authorization: 'Bearer ' + lnSubmitToken(env) },
      body: JSON.stringify(payload),
      signal: lnPortalSignal(3000),
    });
  } catch (e) {}
}
// Authenticated events POST (/catering, /jobcheck, /reservation-booked). Returns the Response.
// No deadline by default: the portal saves catering before PDF/email, so cutting the request short can
// report failure for a request that was already stored. Pass timeoutMs only for bounded checks.
async function lnEventsPost(env, action, payload, timeoutMs) {
  const init = {
    method: 'POST',
    headers: { accept: 'application/json', 'content-type': 'application/json', authorization: 'Bearer ' + lnSubmitToken(env) },
    body: JSON.stringify(payload),
  };
  if (timeoutMs) init.signal = lnPortalSignal(timeoutMs);
  return fetch(lnPortalUrl(env, '/api/site-events/v1/' + encodeURIComponent(action)), init);
}
// Capacity counts for one date (GET /resv-slots). Returns the Response: {used:{"HH:MM":{n,g}}}.
async function lnEventsSlots(env, date, loc, timeoutMs) {
  const q = '?date=' + encodeURIComponent(date) + (loc ? '&loc=' + encodeURIComponent(loc) : '');
  return fetch(lnPortalUrl(env, '/api/site-events/v1/resv-slots' + q), {
    headers: { accept: 'application/json', authorization: 'Bearer ' + lnSubmitToken(env) },
    signal: lnPortalSignal(timeoutMs || 4000),
  });
}
/* LN-SUBMIT:END */

async function lnNewApi(req, env, k, ctx) {
  if (req.method !== 'POST') return __LNJ({ ok: false, error: 'Method not allowed' }, 405);
  const t = await req.text(); if (t.length > 12000) return __LNJ({ ok: false, error: 'Too large' }, 413);
  let b; try { b = JSON.parse(t) } catch { return __LNJ({ ok: false, error: 'Bad request' }, 400) }
  if (!b || typeof b !== 'object' || Array.isArray(b)) return __LNJ({ ok: false, error: 'Bad request' }, 400);
  if (b.website) return __LNJ({ ok: true });
  const name = __S(b.name, 120), phone = __S(b.phone, 40), email = __S(b.email, 200).toLowerCase(), elapsed = __lnElapsed(b);
  if (k === 'applications') {
    if (!name || !phone) return __LNJ({ ok: false, error: 'Name and phone are required.' }, 400);
    if (!__lnPhoneOk(phone)) return __LNJ({ ok: false, error: 'Please enter a valid phone number.' }, 400);
    if (email && !__EM.test(email)) return __LNJ({ ok: false, error: 'Please enter a valid email.' }, 400);
    const locRaw = typeof b.location === 'string' ? b.location.trim() : '';
    if (locRaw && !LN_CFG.locs.includes(locRaw)) return __LNJ({ ok: false, error: 'Please choose a location.' }, 400);
    const pos = typeof b.position === 'string' ? b.position.trim() : '';
    if (!__POS.includes(pos) || !__lnConsent(b.consent)) return __LNJ({ ok: false, error: 'Pick a position and check the box.' }, 400);
    const days = (Array.isArray(b.days) ? b.days : []).filter(d => __DAYS.includes(d)), sh = (Array.isArray(b.shifts) ? b.shifts : []).filter(x => __SH.includes(x));
    const availability = __S([days.join(', '), sh.join(', ')].filter(Boolean).join(' | '), 300);
    const startRaw = typeof b.start === 'string' ? b.start.trim() : '';
    if (startRaw && !__lnRealDate(startRaw)) return __LNJ({ ok: false, error: 'Please pick a valid start date.' }, 400);
    const r = await lnSubmit(env, 'canrocks', 'application', { name, phone, email, position: pos, availability, start_date: startRaw, experience: __S(b.experience, 2000), notes: __S(b.notes, 1000), consent: true, location: locRaw || LN_CFG.locs[0], website: '', elapsed });
    if (!r.ok) return __LNJ({ ok: false, error: r.error }, r.status || 503);
    return __LNJ({ ok: true });
  }
  if (k === 'reservations') {
    if (!name || !phone) return __LNJ({ ok: false, error: 'Name and phone are required.' }, 400);
    if (!__lnPhoneOk(phone)) return __LNJ({ ok: false, error: 'Please enter a valid phone number.' }, 400);
    if (email && !__EM.test(email)) return __LNJ({ ok: false, error: 'Please enter a valid email.' }, 400);
    const locRaw = typeof b.location === 'string' ? b.location.trim() : '';
    if (locRaw && !LN_CFG.locs.includes(locRaw)) return __LNJ({ ok: false, error: 'Please choose a location.' }, 400);
    const res_date = typeof b.date === 'string' ? b.date.trim() : '', res_time = typeof b.time === 'string' ? b.time.trim() : '';
    if (!__lnRealDate(res_date) || !/^([01]\d|2[0-3]):[0-5]\d$/.test(res_time)) return __LNJ({ ok: false, error: 'Pick a date and time.' }, 400);
    const party = b.party == null ? '' : String(b.party).trim();
    if (party === '13+') return __LNJ({ ok: false, error: 'For parties of 13 or more, please call us.' }, 400);
    if (!(party === '21+' || (/^\d{1,2}$/.test(party) && Number(party) >= 1 && Number(party) <= 50))) return __LNJ({ ok: false, error: 'Please choose a valid party size.' }, 400);
    const occ = typeof b.occasion === 'string' ? b.occasion.trim() : '', nraw = typeof b.notes === 'string' ? b.notes.trim() : '';
    const notes = __S([occ, nraw].filter(Boolean).join(' | '), 1000);
    const r = await lnSubmit(env, 'canrocks', 'reservation', { name, phone, email, res_date, res_time, party_size: party, notes, location: locRaw || LN_CFG.locs[0], website: '', elapsed });
    if (!r.ok) return __LNJ({ ok: false, error: r.error }, r.status || 503);
    return __LNJ({ ok: true });
  }
  // catering -> Mother Sauce site-events API (site bound from the credential).
  if (!name || !phone) return __LNJ({ ok: false, error: 'Name and phone are required.' }, 400);
  const loc = LN_CFG.locs.includes(b.location) ? b.location : LN_CFG.locs[0];
  const ip = req.headers.get('cf-connecting-ip') || '';
  let p; try { p = await lnEventsPost(env, 'catering', { client: LN_CFG.biz, name, phone, email: __S(b.email, 200), event_date: __S(b.event_date, 10), event_time: __S(b.event_time, 5), guests: __S(b.guests, 5), service: __S(b.service, 20), notes: __S(b.notes, 2000), location: loc, ip }); } catch (e) { return __LNJ({ error: 'Please try again, or call us.' }, 502); }
  const j = await p.json().catch(() => ({ error: 'unavailable' })); delete j.notice; return __LNJ(j, p.status);
}
// ---- blog + sitemap ----
const __bE = s => String(s ?? '').replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
async function lnBlogFeed(env, q = '') { try { const r = await lnPortalGet(env, '/api/blog/' + LN_CFG.biz + q, 2500); return [r.status, await r.json()] } catch { return [0, null] } }
async function lnBlog(req, env, u, m) {
  const n = lnNorm(u.pathname);
  if (n === '/blog') return env.ASSETS.fetch(new Request(new URL('/blog/', u), req));
  const s = n.slice(6); if (!/^[a-z0-9-]+$/.test(s)) return ln404(req, env, m);
  const [st, j] = await lnBlogFeed(env, '?post=' + s); const p = st === 200 && j && j.post; if (!p) return ln404(req, env, m);
  const page = await env.ASSETS.fetch(new Request(new URL('/blog/post', u), req)), url = LN_CFG.base + '/blog/' + p.slug;
  const set = v => ({ element(e) { e.setAttribute('content', v) } }), setImg = { element(e) { if (p.cover) e.setAttribute('content', p.cover) } }, iso = new Date(p.publish_at).toISOString();
  return new HTMLRewriter().on('title', { element(e) { e.setInnerContent(p.title + ' | ' + j.client) } })
    .on('meta[name="description"]', set(p.excerpt || '')).on('meta[property="og:title"]', set(p.title)).on('meta[property="og:description"]', set(p.excerpt || '')).on('meta[property="og:type"]', set('article'))
    .on('meta[property="og:url"]', set(url)).on('meta[property="og:image"]', setImg).on('meta[name="twitter:title"]', set(p.title)).on('meta[name="twitter:description"]', set(p.excerpt || '')).on('meta[name="twitter:image"]', setImg).on('link[rel="canonical"]', { element(e) { e.setAttribute('href', url) } })
    .on('head', { element(e) { e.append((p.cover ? `<meta property="og:image" content="${__bE(p.cover)}">` : '') + `<meta property="article:published_time" content="${iso}"><script type="application/ld+json">${JSON.stringify({ '@context': 'https://schema.org', '@type': 'BlogPosting', headline: p.title, datePublished: iso, image: p.cover || undefined, url, publisher: { '@type': 'Organization', name: j.client } }).replace(/</g, '\\u003c')}</script>`, { html: true }) } })
    .transform(page);
}
async function lnSitemap(req, env, m) {
  const a = await env.ASSETS.fetch(new Request(new URL('/sitemap.xml', req.url))); if (!a.ok) return null;
  let xml = await a.text();
  xml = xml.replace(/\s*<url><loc>([^<]*)<\/loc>(?:<[^>]+>[^<]*<\/[^>]+>)*<\/url>/g, (all, loc) => { let p = '/'; try { p = new URL(loc).pathname } catch { } return lnOff(m, lnPageMod(p)) ? '' : all });
  if (!lnOff(m, 'blog')) { const [, j] = await lnBlogFeed(env); if (j && j.on) xml = xml.replace('</urlset>', (j.posts || []).map(p => `  <url><loc>${LN_CFG.base}/blog/${p.slug}</loc><lastmod>${new Date(p.updated_at || p.publish_at).toISOString().slice(0, 10)}</lastmod></url>\n`).join('') + '</urlset>'); else xml = xml.replace(/\s*<url><loc>[^<]*\/blog<\/loc><\/url>/, '') }
  return new Response(xml, { headers: { 'content-type': 'application/xml; charset=utf-8', 'cache-control': 'public, max-age=300' } });
}
const __lnSecInner = {
  ...__lnInner,
  async fetch(req, env, ctx) {
    const u = new URL(req.url), p = u.pathname;
    if (p.startsWith('/api/')) {
      const k = LN_CFG.api[p]; if (!k) return __lnInner.fetch(req, env, ctx);
      const m = await lnMods(env, ctx); if (lnOff(m, k)) return __LNJ({ ok: false, error: `This isn't available online right now. Please call ${LN_CFG.phone}.` }, 403);
      return LN_CFG.newApi.includes(p) ? lnNewApi(req, env, k, ctx) : __lnInner.fetch(req, env, ctx);
    }
    if (req.method !== 'GET' && req.method !== 'HEAD') return __lnInner.fetch(req, env, ctx);
    const m = await lnMods(env, ctx);
    if (p === '/sitemap.xml') { const r = await lnSitemap(req, env, m); if (r) return r }
    const k = lnPageMod(p);
    if (lnOff(m, k)) return ln404(req, env, m);
    if (k === 'blog' && !p.endsWith('.html')) { const r = await lnBlog(req, env, u, m); return lnStrip(r, m) }
    const r = await __lnInner.fetch(req, env, ctx);
    return (r.headers.get('content-type') || '').includes('text/html') ? lnStrip(r, m) : r;
  }
};

// ---- LN security headers (Oct 26, 2026) ----
const __LN_SEC = { 'strict-transport-security': 'max-age=31536000', 'x-content-type-options': 'nosniff', 'x-frame-options': 'SAMEORIGIN', 'content-security-policy': "frame-ancestors 'self' https://mothersauce.app", 'referrer-policy': 'strict-origin-when-cross-origin' };
function __lnSec(r) { if (!r || r.webSocket || r.status === 101) return r; let o = r; try { for (const [k, v] of Object.entries(__LN_SEC)) o.headers.set(k, v) } catch { o = new Response(r.body, r); for (const [k, v] of Object.entries(__LN_SEC)) o.headers.set(k, v) } return o }
// HTML validator: a repeat visit revalidates (304) instead of downloading the page again.
//
// Two validators, and the second one is the one that survives. While Email Obfuscation, Automatic
// HTTPS Rewrites or Replace Insecure JS is on for the zone, Cloudflare removes an ETag from
// text/html, so that tag never reaches a browser. A date describes when the content last changed,
// not what its bytes are, so a rewrite does not invalidate it: measured through a zone with the
// same three features on, the HTML came back obfuscated, last-modified was kept, and
// If-Modified-Since was answered with 304 and 0 bytes.
//
// The date is not a clock. It is derived from the bytes of the served HTML, so a contact, phone,
// social, hours or copy change moves it by itself and nothing has to be remembered or bumped. Those
// dates do not run forward, so a conditional is answered only when the date matches exactly; any
// other date, earlier or later, gets the whole page.
// The body here is final (bridge/contact injection done), so the hash is exactly what a browser
// would store. The tag is weak on purpose: while Email Obfuscation or Replace Insecure JS is on
// for the zone, Cloudflare removes or weakens a strong ETag on text/html, which is why the
// earlier strong tag never reached a browser (Cache > Using ETag Headers with Cloudflare).
// cache-control stays no-cache (store it, revalidate every time). no-transform is NOT used:
// it told Cloudflare to leave the HTML alone but it also switched off Brotli/zstd compression,
// which cost 11x the transfer size on the first view. A weak tag is what keeps the validator.
// A stable date per content version, from the first four hash bytes. The window is fixed and its
// last second is 2026-09-09, so the date never claims the future; with 10^9 slots two different
// pages share a date once in a thousand million, which is the point of the width: a shared date
// would mean a stale page passing as current, and that is a wrong phone number.
function lnContentDate(d) {
  const n = ((d[0] << 24) | (d[1] << 16) | (d[2] << 8) | d[3]) >>> 0;
  const EPOCH = 788918400;       // 1995-01-01T00:00:00Z, fixed forever
  const RANGE = 1000000000;      // a thousand million seconds: two pages share a date once in 10^9
  return EPOCH + (n % RANGE);
}

async function lnTag(req, r) {
  if (!r || r.webSocket || r.status === 101) return r;
  const ct = r.headers.get('content-type') || '';
  if (!/^text\/html/i.test(ct)) return r;
  if (r.status !== 200) return r;
  if (req.method !== 'GET') return r; // HEAD carries no body here, so a hash of it would not match the GET
  const body = new Uint8Array(await r.arrayBuffer());
  const d = new Uint8Array(await crypto.subtle.digest('SHA-256', body));
  const tag = 'W/"' + Array.from(d.slice(0, 16), b => b.toString(16).padStart(2, '0')).join('') + '"';
  const h = new Headers(r.headers);
  h.set('etag', tag);
  h.set('cache-control', 'no-cache');
  h.delete('content-length');
  const stamp = lnContentDate(d);
  h.set('last-modified', new Date(stamp * 1000).toUTCString());
  // If-None-Match wins when both arrive (RFC 9110 13.1.2). A browser normally sends only the date,
  // because the tag was removed from the 200 it stored.
  const inmRaw = req.headers.get('if-none-match');
  if (inmRaw !== null) {
    const inm = inmRaw.split(',').map(s => s.trim().replace(/^W\//, ''));
    if (inm.includes('*') || inm.includes(tag.slice(2))) return new Response(null, { status: 304, statusText: 'Not Modified', headers: h });
  } else {
    const ims = Date.parse(req.headers.get('if-modified-since') || '');
    if (Number.isFinite(ims) && Math.floor(ims / 1000) === stamp) return new Response(null, { status: 304, statusText: 'Not Modified', headers: h });
  }
  return new Response(body, { status: r.status, statusText: r.statusText, headers: h });
}

/* LN-POPUP:START — generated from shared/ln-popup/worker.js, do not edit in place */
// LN loyalty popup — shared server + client module for legacy site workers.
// Copied into each single-module worker between the LN-POPUP markers by tools/popup.mjs.
// Reads the public Mother Sauce /api/site/<slug> payload (through lnBridge when the worker has it,
// otherwise a 60s memo fetch), renders the Tier A popup contract when modules.loyalty is true and
// loyalty_popup.on is true, serves /ln-popup.js and handles POST /api/loyalty.
// When the switch or module is off, or the payload is unreachable with no last-known-good copy,
// the HTML response is returned byte-for-byte unchanged.

export const LNP_DEFAULTS = {
  heading: 'Join the club',
  body: 'Sign up for specials, events and news.',
  button: 'Join',
  success: 'You are in. Thanks for joining!',
};
const LNP_ICON = '<svg viewBox="0 0 24 24" width="22" height="22" aria-hidden="true" focusable="false"><path fill="currentColor" d="M20 8h-2.6c.3-.5.6-1.1.6-1.8C18 4.5 16.5 3 14.5 3c-1.2 0-2.2.6-2.5 1.4C11.7 3.6 10.7 3 9.5 3 7.5 3 6 4.5 6 6.2c0 .7.3 1.3.6 1.8H4a2 2 0 0 0-2 2v2h9V8h2v4h9V10a2 2 0 0 0-2-2zM4 12v7a2 2 0 0 0 2 2h5v-9H4zm9 9h5a2 2 0 0 0 2-2v-7h-7v9z"/></svg>';
const LNP_MEMO = new Map();
const LNP_TTL = 60000;

export function lnpEsc(s) {
  return String(s == null ? '' : s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}

export function lnpCfg(data, modsOverride) {
  const mods = modsOverride || (data && data.modules) || {};
  const lp = data && data.loyalty_popup;
  if (!lp || lp.on !== true) return null;
  if (mods.loyalty !== true) return null;
  const style = ['birthday', 'center', 'corner'].includes(lp.style) ? lp.style : 'center';
  return {
    style,
    heading: String(lp.heading || '').trim() || LNP_DEFAULTS.heading,
    body: String(lp.body || '').trim() || LNP_DEFAULTS.body,
    button: String(lp.button || '').trim() || LNP_DEFAULTS.button,
    success: String(lp.success || '').trim() || LNP_DEFAULTS.success,
    showEntry: !!lp.show_on_entry,
    showRepeat: !!lp.show_on_repeat,
  };
}

export function lnpMarkup(data, slug) {
  const cfg = lnpCfg(data);
  if (!cfg) return '';
  const name = String((data && data.name) || '').trim();
  const locs = Array.isArray(data && data.locations) ? data.locations : [];
  const locField = locs.length > 1
    ? '<label class="ln-lp-field"><span>Location</span><select name="location" required>' + locs.map(l => '<option value="' + lnpEsc(l.slug || '') + '">' + lnpEsc(l.name || l.slug || '') + '</option>').join('') + '</select></label>'
    : '<input type="hidden" name="location" value="' + lnpEsc((locs[0] && locs[0].slug) || '') + '">';
  const consentText = 'Yes, email me offers, specials and news' + (name ? ' from ' + name : '') + '.';
  const trigger = cfg.style === 'birthday'
    ? '<button type="button" class="ln-lp-trigger" data-ln-lp-open aria-label="' + lnpEsc(cfg.heading) + '">' + LNP_ICON + '<span>' + lnpEsc(cfg.button) + '</span></button>'
    : '';
  const s = String(slug || '');
  return '<div class="ln-lp ln-lp--' + cfg.style + '" id="ln-loyalty-popup" data-ln-lp data-style="' + cfg.style + '" data-slug="' + lnpEsc(s) + '" data-show-entry="' + (cfg.showEntry ? '1' : '0') + '" data-show-repeat="' + (cfg.showRepeat ? '1' : '0') + '" hidden>' +
    trigger +
    '<div class="ln-lp-backdrop" data-ln-lp-backdrop hidden></div>' +
    '<div class="ln-lp-dialog" role="dialog" aria-modal="true" aria-labelledby="ln-lp-title" aria-describedby="ln-lp-body" hidden>' +
      '<button type="button" class="ln-lp-close" data-ln-lp-close aria-label="Close">×</button>' +
      '<h2 id="ln-lp-title">' + lnpEsc(cfg.heading) + '</h2>' +
      '<p id="ln-lp-body">' + lnpEsc(cfg.body) + '</p>' +
      '<form class="ln-lp-form" method="post" action="/api/loyalty" data-ln-lp-form novalidate>' +
        '<label class="ln-lp-field"><span>Name</span><input type="text" name="name" required autocomplete="name" maxlength="120"></label>' +
        '<label class="ln-lp-field"><span>Email</span><input type="email" name="email" required autocomplete="email" maxlength="200"></label>' +
        '<label class="ln-lp-field"><span>Phone <em>(optional)</em></span><input type="tel" name="phone" autocomplete="tel" maxlength="40"></label>' +
        '<label class="ln-lp-field"><span>Birthday <em>(optional)</em></span><input type="date" name="birthday"></label>' +
        locField +
        '<label class="ln-lp-consent"><input type="checkbox" name="consent" value="yes" required><span>' + lnpEsc(consentText) + '</span></label>' +
        '<input type="text" name="website" class="ln-lp-hp" tabindex="-1" autocomplete="off" aria-hidden="true">' +
        '<input type="hidden" name="elapsed" value="">' +
        '<p class="ln-lp-error" data-ln-lp-error role="alert" hidden></p>' +
        '<button type="submit" class="btn ln-lp-submit">' + lnpEsc(cfg.button) + '</button>' +
      '</form>' +
      '<div class="ln-lp-success" data-ln-lp-success hidden><p>' + lnpEsc(cfg.success) + '</p><button type="button" class="btn" data-ln-lp-close>Close</button></div>' +
    '</div>' +
  '</div>';
}

// Self-contained popup CSS (does not depend on legacy per-site custom properties).
export function lnpCss() {
  return [
    '.ln-lp{--lp-ink:#1c1a17;--lp-paper:#fffdf8;--lp-accent:#b4231b;--lp-line:rgba(28,26,23,.18);font-family:system-ui,-apple-system,"Segoe UI",Roboto,sans-serif}',
    '.ln-lp[hidden],.ln-lp [hidden]{display:none!important}',
    '.ln-lp *{box-sizing:border-box}',
    '.ln-lp-trigger{position:fixed;right:18px;top:50%;transform:translateY(-50%);z-index:9998;display:inline-flex;align-items:center;justify-content:center;gap:8px;min-height:48px;min-width:48px;padding:10px 16px;border-radius:999px;border:1px solid var(--lp-accent);background:var(--lp-accent);color:#fff;font-weight:700;font-size:.9rem;box-shadow:0 10px 28px rgba(28,26,23,.22);cursor:pointer}',
    '.ln-lp-trigger:hover{filter:brightness(1.06)}',
    '.ln-lp-trigger svg{flex:0 0 auto}',
    '.ln-lp-backdrop{position:fixed;inset:0;z-index:9999;background:rgba(10,10,12,.55);backdrop-filter:blur(2px)}',
    '.ln-lp-dialog{position:fixed;z-index:10000;width:min(440px,calc(100% - 32px));max-height:calc(100vh - 40px);overflow-y:auto;padding:28px;padding-bottom:max(28px,env(safe-area-inset-bottom,0px));border-radius:20px;background:var(--lp-paper);color:var(--lp-ink);box-shadow:0 26px 70px rgba(0,0,0,.32);border:1px solid var(--lp-line);text-align:left}',
    '.ln-lp--center .ln-lp-dialog{top:50%;left:50%;transform:translate(-50%,-50%)}',
    '.ln-lp--corner .ln-lp-dialog{right:20px;bottom:max(20px,env(safe-area-inset-bottom,0px))}',
    '.ln-lp--birthday .ln-lp-dialog{top:50%;left:50%;transform:translate(-50%,-50%)}',
    '.ln-lp-dialog h2{font-size:clamp(1.4rem,4vw,1.9rem);margin:0 28px 8px 0;color:var(--lp-ink);line-height:1.2}',
    '.ln-lp-dialog p{font-size:.95rem;margin:0 0 8px;color:var(--lp-ink)}',
    '.ln-lp-close{position:absolute;top:12px;right:12px;width:44px;height:44px;border-radius:50%;border:1px solid var(--lp-line);background:transparent;color:var(--lp-ink);font-size:1.4rem;line-height:1;cursor:pointer}',
    '.ln-lp-close:hover{border-color:var(--lp-accent);color:var(--lp-accent)}',
    '.ln-lp-form{display:grid;gap:12px;margin-top:14px}',
    '.ln-lp-field{display:grid;gap:4px;font-size:.86rem;font-weight:600;color:var(--lp-ink)}',
    '.ln-lp-field em{font-weight:400;opacity:.65;font-style:normal}',
    '.ln-lp-field input,.ln-lp-field select{width:100%;min-height:46px;padding:10px 12px;border-radius:10px;border:1px solid var(--lp-line);background:#fff;color:#1c1a17;font:inherit}',
    '.ln-lp-field input:focus,.ln-lp-field select:focus,.ln-lp-consent input:focus-visible,.ln-lp-close:focus-visible,.ln-lp-trigger:focus-visible,.ln-lp-submit:focus-visible{outline:3px solid rgba(180,35,27,.45);outline-offset:2px}',
    '.ln-lp-consent{display:flex;align-items:flex-start;gap:10px;font-size:.84rem;line-height:1.4;color:var(--lp-ink);font-weight:400}',
    '.ln-lp-consent input{flex:0 0 auto;width:22px;height:22px;margin:2px 0 0;accent-color:var(--lp-accent)}',
    '.ln-lp-hp{position:absolute;left:-9999px;width:1px;height:1px;opacity:0}',
    '.ln-lp-error{margin:0;padding:10px 12px;border-radius:10px;background:#fdecea;color:#991b1b;font-size:.86rem;font-weight:600}',
    '.ln-lp-submit{width:100%;min-height:48px;border-radius:999px;border:0;background:var(--lp-accent);color:#fff;font:inherit;font-weight:700;cursor:pointer}',
    '.ln-lp-success{margin-top:12px}',
    '.ln-lp-success .btn{border-radius:999px;border:1px solid var(--lp-line);background:transparent;color:var(--lp-ink);padding:10px 18px;font:inherit;cursor:pointer}',
    '@media (max-width:520px){.ln-lp-dialog{padding:22px 18px}.ln-lp-trigger{right:12px;padding:10px 14px}.ln-lp--corner .ln-lp-dialog{left:12px;right:12px;bottom:max(12px,env(safe-area-inset-bottom,0px));width:auto}}',
    '@media (prefers-reduced-motion:reduce){.ln-lp-trigger,.ln-lp-dialog{transition:none!important;animation:none!important}}',
  ].join('\n');
}

export function lnpClient() {
  return `(function(){
  var root = document.querySelector('[data-ln-lp]');
  if (!root) return;
  var q = new URLSearchParams(location.search);
  if (q.has('ln_preview') || q.has('ln_test')) { root.remove(); return; }
  var slug = root.getAttribute('data-slug') || '';
  var style = root.getAttribute('data-style') || 'center';
  var showEntry = root.getAttribute('data-show-entry') === '1';
  var showRepeat = root.getAttribute('data-show-repeat') === '1';
  var K = { seen: 'ms_lp_seen:' + slug, joined: 'ms_lp_joined:' + slug, sess: 'ms_lp_session:' + slug };
  function lsGet(k){ try { return localStorage.getItem(k); } catch(e){ return null; } }
  function lsSet(k,v){ try { localStorage.setItem(k,v); } catch(e){} }
  function ssGet(k){ try { return sessionStorage.getItem(k); } catch(e){ return null; } }
  function ssSet(k,v){ try { sessionStorage.setItem(k,v); } catch(e){} }
  var joined = !!lsGet(K.joined);
  if (joined) { root.remove(); return; }
  var trigger = root.querySelector('[data-ln-lp-open]');
  var backdrop = root.querySelector('[data-ln-lp-backdrop]');
  var dialog = root.querySelector('.ln-lp-dialog');
  var form = root.querySelector('[data-ln-lp-form]');
  var errorEl = root.querySelector('[data-ln-lp-error]');
  var successEl = root.querySelector('[data-ln-lp-success]');
  var submitBtn = root.querySelector('.ln-lp-submit');
  var lastFocus = null, openedAt = Date.now(), sending = false;
  function markSeen(){ lsSet(K.seen, String(Date.now())); }
  function isOpen(){ return !dialog.hidden; }
  function focusables(){
    return Array.prototype.slice.call(dialog.querySelectorAll('a[href],button:not([disabled]),input:not([disabled]):not([tabindex="-1"]),select:not([disabled]),textarea:not([disabled])')).filter(function(el){ return el.getClientRects().length > 0; });
  }
  function open(){
    if (joined) return;
    lastFocus = document.activeElement;
    openedAt = Date.now();
    root.hidden = false;
    backdrop.hidden = false;
    dialog.hidden = false;
    markSeen();
    ssSet(K.sess, '1');
    var list = focusables();
    (list[0] || dialog).focus();
    document.addEventListener('keydown', onKey);
  }
  function close(){
    if (!isOpen()) return;
    dialog.hidden = true;
    backdrop.hidden = true;
    markSeen();
    document.removeEventListener('keydown', onKey);
    if (style === 'birthday') { root.hidden = false; } else { root.hidden = true; }
    if (lastFocus && typeof lastFocus.focus === 'function') lastFocus.focus();
  }
  function onKey(ev){
    if (!isOpen()) return;
    if (ev.key === 'Escape') { ev.preventDefault(); close(); return; }
    if (ev.key === 'Tab') {
      var list = focusables();
      if (!list.length) { ev.preventDefault(); return; }
      var first = list[0], last = list[list.length - 1];
      if (ev.shiftKey && document.activeElement === first) { ev.preventDefault(); last.focus(); }
      else if (!ev.shiftKey && document.activeElement === last) { ev.preventDefault(); first.focus(); }
      else if (!dialog.contains(document.activeElement)) { ev.preventDefault(); first.focus(); }
    }
  }
  if (trigger) trigger.addEventListener('click', open);
  root.querySelectorAll('[data-ln-lp-close]').forEach(function(b){ b.addEventListener('click', close); });
  if (backdrop) backdrop.addEventListener('click', close);
  function showError(msg){ errorEl.textContent = msg; errorEl.hidden = false; }
  function clearError(){ errorEl.hidden = true; errorEl.textContent = ''; }
  if (form) form.addEventListener('submit', function(ev){
    ev.preventDefault();
    if (sending) return;
    clearError();
    var fd = new FormData(form);
    var payload = {
      name: String(fd.get('name') || '').trim(),
      email: String(fd.get('email') || '').trim(),
      phone: String(fd.get('phone') || '').trim(),
      birthday: String(fd.get('birthday') || '').trim(),
      location: String(fd.get('location') || '').trim(),
      consent: !!(form.querySelector('[name="consent"]') && form.querySelector('[name="consent"]').checked),
      website: String(fd.get('website') || ''),
      elapsed: Math.max(0, Date.now() - openedAt)
    };
    if (!payload.name) { showError('Please enter your name.'); return; }
    if (!/^[^\\s@<>"']{1,64}@[a-z0-9.-]{1,190}\\.[a-z]{2,}$/i.test(payload.email)) { showError('Please enter a valid email.'); return; }
    if (!payload.consent) { showError('Please check the consent box.'); return; }
    sending = true;
    if (submitBtn) submitBtn.disabled = true;
    fetch('/api/loyalty', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(payload), credentials: 'same-origin' })
      .then(function(r){ return r.json().catch(function(){ return {}; }).then(function(j){ return { ok: r.ok, status: r.status, j: j }; }); })
      .then(function(res){
        if (res.ok && res.j && res.j.ok) {
          lsSet(K.joined, '1');
          joined = true;
          form.hidden = true;
          successEl.hidden = false;
          return;
        }
        if (res.status === 400) showError((res.j && res.j.error) || 'Please check the form and try again.');
        else if (res.status === 429) showError('Too many signups right now. Please try again in a little while.');
        else if (res.status === 503) showError('We could not save your signup right now. Please try again.');
        else showError('Something went wrong. Please try again.');
      })
      .catch(function(){ showError('We could not reach the server. Please check your connection and try again.'); })
      .then(function(){ sending = false; if (submitBtn) submitBtn.disabled = false; });
  });
  var seen = !!lsGet(K.seen);
  var sessShown = !!ssGet(K.sess);
  var auto = false;
  if (!joined) {
    if (!seen) auto = showEntry;
    else if (showRepeat && !sessShown) auto = true;
  }
  if (style === 'birthday') {
    root.hidden = false;
  } else if (auto) {
    open();
    root.hidden = false;
  }
})();`;
}

// Load the public site payload. Workers with the LN bridge share its 60s memo + fallback;
// loadednacho has no bridge, so this keeps the same 60s memo on /api/site/<slug>.
export async function lnpLoad(env, slug) {
  const k = String(slug || '');
  if (!k || !env) return null;
  if (typeof lnBridge === 'function') return lnBridge(env, k);
  const hit = LNP_MEMO.get(k), now = Date.now();
  if (hit && now - hit.t < LNP_TTL) return hit.v;
  const base = String(env.SITE_SUBMIT_URL || 'https://mothersauce.app').replace(/\/+$/, '');
  let data = null;
  try {
    const r = await fetch(base + '/api/site/' + encodeURIComponent(k), { headers: { accept: 'application/json' }, signal: AbortSignal.timeout(2500) });
    if (r.ok) {
      const j = await r.json();
      if (j && j.v === 1 && Array.isArray(j.locations)) data = j;
    }
  } catch (e) { }
  if (data) { LNP_MEMO.set(k, { t: now, v: data }); return data; }
  if (!hit) LNP_MEMO.set(k, { t: now, v: null });
  return hit ? hit.v : null;
}

export function lnpInject(html, data, slug) {
  if (!html || !lnpCfg(data) || /\bdata-ln-lp\b/.test(html)) return html;
  const style = '<style data-ln-lp-css>' + lnpCss() + '</style>';
  const block = lnpMarkup(data, slug) + '<script src="/ln-popup.js?v=1" defer></script>';
  let out = html;
  // Function replacers so payload copy such as "$&" is inserted literally.
  if (out.includes('</head>')) out = out.replace('</head>', () => style + '</head>');
  else out = style + out;
  if (out.includes('</body>')) out = out.replace('</body>', () => block + '</body>');
  else out += block;
  return out;
}

export async function lnpHtml(req, res, env, slug) {
  try {
    if (!res || !req || req.method !== 'GET' || res.status !== 200) return res;
    const ct = res.headers.get('content-type') || '';
    if (!/text\/html/i.test(ct) || !res.body) return res;
    const data = await lnpLoad(env, slug);
    if (!lnpCfg(data)) return res;
    const html = await res.text();
    const out = lnpInject(html, data, slug);
    const r2 = new Response(out, res);
    r2.headers.delete('content-length');
    return r2;
  } catch (e) { return res; }
}

export async function lnpJs(req, env, slug) {
  try {
    if (req && req.method !== 'GET' && req.method !== 'HEAD') return new Response(null, { status: 405, headers: { allow: 'GET, HEAD, OPTIONS', 'cache-control': 'no-store' } });
    const data = await lnpLoad(env, slug);
    if (!lnpCfg(data)) return new Response('Not found', { status: 404, headers: { 'content-type': 'text/plain; charset=utf-8', 'cache-control': 'no-store' } });
    return new Response(req && req.method === 'HEAD' ? null : lnpClient(), {
      headers: { 'content-type': 'application/javascript; charset=utf-8', 'cache-control': 'public, max-age=300', 'x-content-type-options': 'nosniff' },
    });
  } catch (e) {
    return new Response('Not found', { status: 404, headers: { 'content-type': 'text/plain; charset=utf-8', 'cache-control': 'no-store' } });
  }
}

function lnpJson(o, status) {
  return new Response(JSON.stringify(o), { status: status || 200, headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store', 'x-content-type-options': 'nosniff' } });
}

export async function lnpApi(req, env, slug) {
  if (!req || req.method !== 'POST') return lnpJson({ ok: false, error: 'Method not allowed' }, 405);
  let raw = '';
  try { raw = await req.text(); } catch (e) { return lnpJson({ ok: false, error: 'Bad request' }, 400); }
  if (raw.length > 8000) return lnpJson({ ok: false, error: 'Request too large' }, 413);
  let b;
  try { b = JSON.parse(raw); } catch (e) { return lnpJson({ ok: false, error: 'Bad request' }, 400); }
  if (!b || typeof b !== 'object' || Array.isArray(b)) return lnpJson({ ok: false, error: 'Bad request' }, 400);
  const clean = (v, n) => typeof v === 'string' ? v.trim().slice(0, n) : '';
  if (clean(b.website, 200)) return lnpJson({ ok: true });
  const name = clean(b.name, 120), email = clean(b.email, 200).toLowerCase(), phone = clean(b.phone, 40);
  const consent = b.consent === true || b.consent === 'yes';
  if (!name) return lnpJson({ ok: false, error: 'Please enter your name.' }, 400);
  if (!/^[^\s@<>"']{1,64}@[a-z0-9.-]{1,190}\.[a-z]{2,}$/i.test(email)) return lnpJson({ ok: false, error: 'Please enter a valid email.' }, 400);
  if (phone && !/^[0-9+()\-.\s]{7,40}$/.test(phone)) return lnpJson({ ok: false, error: 'Please enter a valid phone number, or leave it blank.' }, 400);
  if (phone && (phone.replace(/\D/g, '').length < 7 || phone.replace(/\D/g, '').length > 15)) return lnpJson({ ok: false, error: 'Please enter a valid phone number, or leave it blank.' }, 400);
  if (!consent) return lnpJson({ ok: false, error: 'Please check the consent box.' }, 400);
  const bdRaw = clean(b.birthday, 10);
  let birthday = '';
  if (bdRaw) {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(bdRaw)) return lnpJson({ ok: false, error: 'Please enter a valid birthday.' }, 400);
    const t = Date.parse(bdRaw + 'T00:00:00Z');
    if (!Number.isFinite(t) || new Date(t).toISOString().slice(0, 10) !== bdRaw) return lnpJson({ ok: false, error: 'Please enter a valid birthday.' }, 400);
    birthday = bdRaw;
  }
  const site = await lnpLoad(env, slug);
  const locs = Array.isArray(site && site.locations) ? site.locations : [];
  let location = clean(b.location, 80);
  if (locs.length > 1) {
    if (!locs.some(l => l.slug === location)) return lnpJson({ ok: false, error: 'Please choose a location.' }, 400);
  } else if (locs.length === 1) {
    location = locs[0].slug || location;
  }
  const elapsed = Number.isFinite(+b.elapsed) && +b.elapsed > 0 ? Math.min(Math.round(+b.elapsed), 3600000) : 0;
  const r = await lnSubmit(env, slug, 'loyalty-member', {
    name, email, phone, birthday, location, consent: true, website: '', elapsed,
  });
  if (!r.ok) return lnpJson({ ok: false, error: r.error }, r.status === 429 ? 429 : (r.status === 400 ? 400 : 503));
  return lnpJson({ ok: true });
}
/* LN-POPUP:END */

export default { ...__lnSecInner, async fetch(req, env, ctx) {
  const __p = new URL(req.url).pathname;
  if (__p === '/ln-popup.js') return lnpJs(req, env, LN_CFG.biz);
  if (__p === '/api/loyalty') return lnpApi(req, env, LN_CFG.biz);
  return lnTag(req, await lnpHtml(req, await lnBridgeHtml(__lnSec(await __lnSecInner.fetch(req, env, ctx)), env), env, LN_CFG.biz));
} };
