// ===== LN form guard v1 (DRAFT, Oct 26 2026) — inlined into each site worker by build.mjs =====
// 1) Duplicate filter: same site (brand) + same form (table) + same normalized email OR phone + identical normalized fields
//    + within 2 minutes  ->  answer the normal success, save nothing, alert nothing. Anything different gets through.
// 2) Timing: honeypot ("website" filled) is still dropped. A too-fast submission (< 2.5 s after page load) is SAVED with
//    spam=1: no email alert, no Mother Sauce alert, no Brevo sync, until someone marks it "Not spam" in Mother Sauce.
const FG_WINDOW_SEC = 120, FG_MIN_MS = 2500;
const fgEmail = v => String(v ?? '').trim().toLowerCase();
const fgPhone = v => { const d = String(v ?? '').replace(/\D/g, ''); return d.length === 11 && d[0] === '1' ? d.slice(1) : d };
const fgText = v => String(v ?? '').normalize('NFKC').toLowerCase().replace(/\s+/g, ' ').trim();
// 'honeypot' | 'fast' | 'ok'. strictMissing: a missing/zero elapsed counts as fast (Meiji club already treated it that way).
function fgTiming(d, strictMissing) {
  if (d && d.website) return 'honeypot';
  const e = Number(d && d.elapsed);
  if (Number.isFinite(e) && e > 0) return e < FG_MIN_MS ? 'fast' : 'ok';
  return strictMissing ? 'fast' : 'ok';
}
// Same person = same normalized email (both non-empty) OR same normalized phone (both non-empty).
function fgSamePerson(a, b) {
  const ea = fgEmail(a.email), eb = fgEmail(b.email), pa = fgPhone(a.phone), pb = fgPhone(b.phone);
  return !!((ea && ea === eb) || (pa && pa === pb));
}
// Every listed field must match after normalization. Phone/email fields use their own normalizers.
function fgSameFields(a, b, cols) {
  return cols.every(c => c === 'phone' ? fgPhone(a[c]) === fgPhone(b[c]) : c === 'email' ? fgEmail(a[c]) === fgEmail(b[c]) : fgText(a[c]) === fgText(b[c]));
}
// Looks for an identical submission in the last 2 minutes. `row` holds the values exactly as they would be stored.
// A normal (not spam) submission only matches normal rows, so a person whose first try was flagged "fast" still gets through.
// Returns the earlier row's id, or null. Never throws (a failed check must not lose a real request).
async function fgFindDup(env, o) {
  try {
    const cols = o.cols, bw = o.brand == null ? 'brand IS NULL' : 'brand=?', args = o.brand == null ? [] : [o.brand];
    const tw = o.updatedCol ? `max(created_at,COALESCE(${o.updatedCol},''))` : 'created_at';
    const sql = `SELECT id,COALESCE(spam,0) spam,${[...new Set(['email', 'phone', ...cols])].join(',')} FROM ${o.table} WHERE ${bw} AND ${tw}>datetime('now','-${FG_WINDOW_SEC} seconds') ORDER BY id DESC LIMIT 50`;
    const rows = (await env.DB.prepare(sql).bind(...args).all()).results || [];
    const hit = rows.find(r => (o.spam || !r.spam) && fgSamePerson(r, o.row) && fgSameFields(r, o.row, cols));
    return hit ? hit.id : null;
  } catch (e) { console.log('fgFindDup', o.table, String(e)); return null }
}
// ===== end LN form guard =====

async function __rcpt(env,ev,fb){if(env.NOTIFY_TEST_ONLY==='true')return fb.split(',').map(e=>({email:e.trim()}));try{const r=await env.PORTAL.fetch('https://ln-portal/internal/recipients?client=catfishcove&event='+ev);if(r.ok){const j=await r.json();if(j.emails&&j.emails.length)return j.emails.map(e=>({email:e}))}}catch(e){}return fb.split(',').map(e=>({email:e.trim()}))}
/* LN-SUBMIT:START — generated from shared/ln-submit/client.js, do not edit in place */
// Shared client for client-site form submissions over the Mother Sauce HTTPS API.
// Injected into each single-module site worker between the LN-SUBMIT markers by
// tools/submit-client.mjs; do not copy or edit it in a worker by hand.
//
// Contract: POST /api/site-submit/v1/{kind} with Authorization: Bearer <site secret>,
// Idempotency-Key: UUID and body { site, submitted_at, data }.
// Retries only network, 429 and 503, at most three retries reusing the same key.
// A 400, 401 or 409 is never retried. No personal D1 fallback.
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

function lnSubmitSleep(ms) {
  return new Promise(resolve => setTimeout(resolve, ms));
}

function lnSubmitOutcome(status, j) {
  if (status === 409) return { ok: false, status: 409, error: LN_SUBMIT_ALREADY, code: (j && j.error) || 'already_received' };
  if (status === 400) return { ok: false, status: 400, error: LN_SUBMIT_CHECK, code: (j && j.error) || 'invalid_submission' };
  if (status === 401) return { ok: false, status: 503, error: LN_SUBMIT_OUTAGE, code: 'unauthorized' };
  if ((status === 201 || status === 200) && j && j.ok === true) {
    return {
      ok: true,
      status,
      id: j.id == null ? null : j.id,
      duplicate: !!j.duplicate,
      key: j.key || j.attachment_key || (j.attachment && j.attachment.key) || (j.attachment && j.attachment.id) || null,
    };
  }
  return { ok: false, status: status || 503, error: LN_SUBMIT_OUTAGE, code: (j && j.error) || 'temporarily_unavailable' };
}

async function lnSubmitRequest(env, path, init, opts) {
  const base = String((env && env.SITE_SUBMIT_URL) || 'https://mothersauce.app').replace(/\/+$/, '');
  const url = base + path;
  const key = (opts && opts.idempotencyKey) || lnSubmitKey();
  const headers = Object.assign({}, init.headers || {}, {
    authorization: 'Bearer ' + String((env && env.SITE_SUBMIT_SECRET) || ''),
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
      return { ok: false, status: 0, error: LN_SUBMIT_OUTAGE, code: 'network' };
    }
    let j = null;
    try { j = await res.json(); } catch (e) {}
    if ((res.status === 429 || res.status === 503) && attempt + 1 < attempts) continue;
    return lnSubmitOutcome(res.status, j);
  }
  return { ok: false, status: 0, error: LN_SUBMIT_OUTAGE, code: 'network' };
}

async function lnSubmit(env, site, kind, data, opts) {
  const body = JSON.stringify({ site, submitted_at: new Date().toISOString(), data });
  return lnSubmitRequest(env, '/api/site-submit/v1/' + encodeURIComponent(kind), {
    headers: { 'content-type': 'application/json' },
    body,
  }, opts);
}

async function lnSubmitAttachment(env, file, opts) {
  const fd = new FormData();
  fd.append('file', file, (file && file.name) || 'resume');
  return lnSubmitRequest(env, '/api/site-submit/v1/application-attachment', { body: fd }, opts);
}
/* LN-SUBMIT:END */
const J=(o,s=200)=>new Response(JSON.stringify(o),{status:s,headers:{'content-type':'application/json','cache-control':'no-store'}});
const clean=(v,n)=>typeof v==='string'?v.trim().slice(0,n):'';
const EM=/^[^\s@<>"']{1,64}@[a-z0-9.-]{1,190}\.[a-z]{2,}$/i;
// Yukon hours come live from Mother Sauce (/api/hours, 60s cache); the constants below are
// only the fallback if that feed is unreachable. Slots every 30 min, from open to 1h before close.
// Keep in sync with public/assets/app.js reserveTimes().
const LAST_SLOT={0:'19:00'},LAST_DEFAULT='20:00';
const timesFor=date=>{const dow=new Date(date+'T12:00:00Z').getUTCDay(),last=LAST_SLOT[dow]||LAST_DEFAULT,out=[];for(let m=660;;m+=30){const t=String(m/60|0).padStart(2,'0')+':'+String(m%60).padStart(2,'0');out.push(t);if(t===last)break}return out};
const LN_DOW=['Sunday','Monday','Tuesday','Wednesday','Thursday','Friday','Saturday'];
const lnMins=t=>{const p=String(t||'').split(':');return (+p[0])*60+(+p[1]||0)};
const lnHM=m=>String(Math.floor(m/60)).padStart(2,'0')+':'+String(m%60).padStart(2,'0');
let __lnHoursMemo={t:0,v:null};
async function lnHoursLive(env){if(__lnHoursMemo.v&&Date.now()-__lnHoursMemo.t<60000)return __lnHoursMemo.v;
 let d=null;try{const r=await env.PORTAL.fetch('https://ln-portal/api/hours/catfishcove');if(r.ok)d=await r.json()}catch(e){}
 if(!d)return __lnHoursMemo.v;const ls=d.locations||[],l=ls.filter(x=>x.slug==='yukon')[0]||ls.filter(x=>x.status==='open')[0]||ls[0];
 const h=(l&&l.hours&&l.hours.length?l.hours:d.hours)||[];if(!h.length)return __lnHoursMemo.v;
 const m={};h.forEach(x=>{if(x&&x.day)m[x.day]={closed:!!x.closed,open:x.open||'',close:x.close||''}});
 m.__holidays=lnHolMerge(d.holidays,l&&l.holidays);
 __lnHoursMemo={t:Date.now(),v:m};return m}
// Holidays from the business and its location merge by date; the location wins.
const lnHolMerge=(a,b)=>{const o={};(Array.isArray(a)?a:[]).forEach(h=>{if(h&&h.date)o[h.date]=h});(Array.isArray(b)?b:[]).forEach(h=>{if(h&&h.date)o[h.date]=h});return Object.keys(o).map(k=>o[k])};
// Holiday hours + past slots (v1.80.38 site side): a date listed in Mother Sauce's Holiday hours overrides
// Weekly hours for that day, closed days give no times, and today's list drops slots less than 30 min away.
const ctMins=()=>{try{const p=new Intl.DateTimeFormat('en-GB',{timeZone:'America/Chicago',hour:'2-digit',minute:'2-digit',hourCycle:'h23'}).formatToParts(new Date()),o={};p.forEach(x=>o[x.type]=x.value);return (+o.hour)*60+(+o.minute)}catch(e){return 0}}
async function liveTimesFor(env,date){const m=await lnHoursLive(env);const dow=new Date(date+'T12:00:00Z').getUTCDay(),day=m&&m[LN_DOW[dow]];
 const hol=(m&&Array.isArray(m.__holidays)?m.__holidays.find(h=>h&&h.date===date):null)||null;
 if(hol&&hol.closed)return [];
 if(day&&day.closed&&!(hol&&hol.open&&hol.close))return [];
 let first='11:00',closeM=lnMins(LAST_SLOT[dow]||LAST_DEFAULT)+60;
 if(hol&&hol.open&&hol.close){first=hol.open;closeM=lnMins(hol.close)}
 else if(day&&day.open&&day.close){first=day.open;closeM=lnMins(day.close)}
 let out=[];for(let i=lnMins(first);i<=closeM-60;i+=30)out.push(lnHM(i));
 if(date===todayCT()){const now=ctMins()+30;out=out.filter(t=>lnMins(t)>=now)}
 return out}
/* LN-BRIDGE:START — generated from shared/ln-bridge/hours.js, do not edit in place */
// LN bridge — hours half, v1. The only hours-rendering implementation in this repo.
// Deployed sites get this file injected into worker.js between the LN-BRIDGE markers by
// tools/bridge.mjs; tools/bridge.mjs --check fails when a site block differs from this file.
//
// Payload: GET /api/site/<slug> on Mother Sauce through the PORTAL service binding.
// Until that payload is live, lnBridge falls back to /api/hours/<slug> and adapts it to v1.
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
  if (!k || !env || !env.PORTAL) return null;
  const hit = LNBR_MEMO.get(k), now = Date.now();
  if (hit && now - hit.t < LNBR_TTL) return hit.v;
  let data = null;
  try {
    const r = await env.PORTAL.fetch('https://ln-portal/api/site/' + encodeURIComponent(k));
    if (r.ok) {
      const j = await r.json();
      if (j && j.v === 1 && Array.isArray(j.locations)) data = j;
    }
  } catch (e) { }
  if (!data) {
    try {
      const r = await env.PORTAL.fetch('https://ln-portal/api/hours/' + encodeURIComponent(k));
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
// Server-side hours: the bridge payload rewrites the footer, Visit block and JSON-LD before first paint.
// If the portal is unreachable and there is no last-known-good payload, the markup is left untouched.
async function lnBridgeHtml(r,env){const ct=r.headers.get('content-type')||'';if(!ct.includes('text/html')||!r.body)return r;const html=await r.text();if(!html.includes('data-ln-hours'))return new Response(html,r);const d=await lnBridge(env,LN_CFG.biz);if(!d)return new Response(html,r);return new Response(lnBridgeRender(html,d,{slug:LN_CFG.biz}),{status:r.status,statusText:r.statusText,headers:r.headers})}
const PARTY=new Set([...Array.from({length:20},(_,i)=>String(i+1)),'21+']);
const todayCT=()=>new Intl.DateTimeFormat('en-CA',{timeZone:'America/Chicago'}).format(new Date());
const esc=s=>String(s).replace(/[&<>"]/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;'}[c]));

// EMAIL NOTIFICATION: DISABLED. Sends only if env.RESERVE_EMAIL_ENABLED === 'true' AND env.BREVO_API_KEY is set.
// Neither is configured on catfishcove-preview, so this never runs. Recipient/sender come from env vars.
async function notify(env,r){
 if(env.RESERVE_EMAIL_ENABLED!=='true'||!env.BREVO_API_KEY)return 'disabled';
 // MS recipients (owner/admins + anyone ticked for "New reservation request"), plus the restaurant inbox always.
 const fb=env.RESERVE_NOTIFY_TO||'catfishcoveyukon@gmail.com';
 const seen=new Set(),to=[...await __rcpt(env,'reservation',fb),...fb.split(',').map(e=>({email:e.trim()}))].filter(x=>x.email&&!seen.has(x.email.toLowerCase())&&seen.add(x.email.toLowerCase()));
 const when=new Date(r.date+'T12:00:00Z').toLocaleDateString('en-US',{weekday:'short',month:'short',day:'numeric',timeZone:'UTC'}),[hh,mm]=r.time.split(':'),t12=((+hh%12)||12)+':'+mm+(+hh<12?' AM':' PM');
 const html=lnResvEmail(r,when,t12);
 const res=await fetch('https://api.brevo.com/v3/smtp/email',{method:'POST',headers:{'api-key':env.BREVO_API_KEY,'content-type':'application/json',accept:'application/json'},
  body:JSON.stringify({sender:{name:'Catfish Cove Reservations',email:env.RESERVE_FROM||'reservations@catfishcove.co'},to,replyTo:r.email?{email:r.email,name:r.name}:undefined,subject:`New reservation request: ${r.name}, party of ${r.party}, ${when} ${t12}`,htmlContent:html,tags:['cove-reservation']})});
 return res.ok?'sent '+(await res.text()).slice(0,120):'error '+res.status+' '+(await res.text()).slice(0,300);
}

// v61 (t668u): reservation alert email. Light layout, Mother Sauce header, ONE "Manage reservation" deep link (no confirm/decline buttons).
// Deep link /?client=catfishcove&reservation=<id> opens that card; signed-out users go through /login?next=... and land on it.
function lnResvEmail(r,when,t12){const ms='https://mothersauce.app',link=ms+'/?client=catfishcove&reservation='+encodeURIComponent(r.id||''),row=(k,v)=>`<tr><td style="padding:6px 0;color:#6b5a4c;font-size:14px;width:96px;vertical-align:top">${k}</td><td style="padding:6px 0;color:#1f1a16;font-size:15px">${v}</td></tr>`;
 return `<!doctype html><html><head><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="color-scheme" content="light"><meta name="supported-color-schemes" content="light"><title>New reservation request</title></head><body style="margin:0;padding:0;background:#f4efe9;-webkit-text-size-adjust:100%"><table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:#f4efe9"><tr><td align="center" style="padding:24px 12px">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:560px;background:#ffffff;border-radius:14px;border:1px solid #eadfd3;font-family:-apple-system,Segoe UI,Roboto,Helvetica,Arial,sans-serif">
<tr><td style="padding:18px 24px;border-bottom:1px solid #f0e6dc"><table role="presentation" cellpadding="0" cellspacing="0"><tr><td style="vertical-align:middle;padding-right:10px"><img src="${ms}/a/mark-2x.png" width="36" height="36" alt="Loaded Nacho Mother Sauce logo" style="display:block;border:0;width:36px;height:36px"></td><td style="vertical-align:middle;font-size:17px;line-height:1.15;color:#1f1a16">Loaded <b>Nacho</b><br><span style="font-size:12px;letter-spacing:.06em;text-transform:uppercase;color:#c4571b;font-weight:700">Mother Sauce</span></td></tr></table></td></tr>
<tr><td style="padding:22px 24px 6px"><div style="font-size:13px;color:#6b5a4c;text-transform:uppercase;letter-spacing:.06em;font-weight:700">Catfish Cove · New reservation request</div><h1 style="margin:6px 0 4px;font-size:22px;line-height:1.25;color:#1f1a16">${esc(r.name)}, party of ${esc(r.party)}</h1><div style="font-size:17px;color:#1f1a16;font-weight:700">${esc(when)} at ${esc(t12)}</div></td></tr>
<tr><td style="padding:10px 24px 4px"><table role="presentation" width="100%" cellpadding="0" cellspacing="0">${row('Phone',`<a href="tel:${esc(r.phone)}" style="color:#c4571b">${esc(r.phone)}</a>`)}${r.email?row('Email',`<a href="mailto:${esc(r.email)}" style="color:#c4571b">${esc(r.email)}</a>`):''}${r.notes?row('Notes',esc(r.notes)):''}</table>${r.grat?`<div style="margin:12px 0 0;padding:10px 12px;border-radius:8px;background:#fff4e8;border:1px solid #f6d3ad;font-size:14px;color:#5a3412">A ${esc(r.grat.pct)}% gratuity applies: parties of ${esc(r.grat.min)} or more. The guest saw this notice when booking.</div>`:''}</td></tr>
<tr><td style="padding:20px 24px 8px"><table role="presentation" cellpadding="0" cellspacing="0" width="100%"><tr><td align="center" style="border-radius:10px;background:#f7892b"><a href="${link}" style="display:block;padding:14px 18px;font-size:16px;font-weight:700;color:#1a0f08;text-decoration:none;border-radius:10px">Manage reservation</a></td></tr></table></td></tr>
<tr><td style="padding:8px 24px 22px;font-size:13px;line-height:1.5;color:#6b5a4c">Request #${esc(r.id)}. ${r.email?'Reply to this email to answer the guest directly.':'No guest email given; please call or text to confirm.'}</td></tr>
</table><div style="font-size:12px;color:#8a7a6c;padding:14px 8px;font-family:Arial,sans-serif">Sent by Mother Sauce for Catfish Cove.</div></td></tr></table></body></html>`}
// CAREERS EMAIL: DISABLED. Sends only if env.CAREERS_EMAIL_ENABLED === 'true' AND env.BREVO_API_KEY is set.
const POSITIONS=new Set(['Server','Cook','Host','Busser','Dishwasher','Manager','Other']),DAYS=new Set(['Mon','Tue','Wed','Thu','Fri','Sat','Sun']),SHIFTS=new Set(['Lunch','Dinner','Weekends','Open (any)']);
async function notifyCareers(env,a){
 if(env.CAREERS_EMAIL_ENABLED!=='true'||!env.BREVO_API_KEY)return 'disabled';
 const to=await __rcpt(env,'application',env.CAREERS_NOTIFY_TO||'careers@catfishcove.co');
 const html=`<h2>New job application: ${esc(a.position)}</h2><p><b>${esc(a.name)}</b> &middot; ${esc(a.phone)}${a.email?' &middot; '+esc(a.email):''}</p><p>Availability: ${esc(a.availability||'-')}<br>Start: ${esc(a.start||'-')}</p>${a.experience?'<p>Experience: '+esc(a.experience)+'</p>':''}${a.notes?'<p>Notes: '+esc(a.notes)+'</p>':''}<p>Application #${a.id}.</p>`;
 const res=await fetch('https://api.brevo.com/v3/smtp/email',{method:'POST',headers:{'api-key':env.BREVO_API_KEY,'content-type':'application/json',accept:'application/json'},
  body:JSON.stringify({sender:{name:'Catfish Cove Careers',email:env.CAREERS_FROM||'careers@catfishcove.co'},to,replyTo:a.email?{email:a.email,name:a.name}:undefined,subject:`Job application: ${a.position} (${a.name})`,htmlContent:html})});
 return res.ok?'sent '+(await res.text()).slice(0,120):'error '+res.status+' '+(await res.text()).slice(0,300);
}

// RESUMES: private R2 bucket ln-cove-resumes (no public access). Only ln-portal serves files, behind Access.
const RESUME_MAX=10*1024*1024,RT={'.pdf':'application/pdf','.doc':'application/msword','.docx':'application/vnd.openxmlformats-officedocument.wordprocessingml.document'};
async function checkResume(f){
 const name=String(f.name||'resume').replace(/[\\/\u0000-\u001f]+/g,'_').trim().slice(-120)||'resume',m=name.toLowerCase().match(/\.(pdf|docx?)$/);
 if(!m)return{error:'Resume must be a PDF, DOC or DOCX file.'};
 if(f.size>RESUME_MAX)return{error:'That resume is too big. Please keep it under 10 MB.'};
 const ext='.'+m[1],buf=await f.arrayBuffer(),h=new Uint8Array(buf.slice(0,8)),hex=[...h].map(x=>x.toString(16).padStart(2,'0')).join('');
 const ok=ext==='.pdf'?hex.startsWith('25504446'):ext==='.doc'?hex.startsWith('d0cf11e0a1b11ae1'):hex.startsWith('504b0304');
 if(!ok)return{error:"That file doesn't look like a real "+ext.slice(1).toUpperCase()+'. Please attach a PDF, DOC or DOCX.'};
 return{buf,ext,name,type:RT[ext],size:buf.byteLength};
}

// MENU (Oct 25): live from Loaded Nacho Mainframe (ln-portal public /api/menu/catfishcove, Access-bypassed).
// Edge-cached 60s. Category blurbs and item tags come from the static menu.json (matched by category id / item name).
// Any failure -> 502 and the browser falls back to /menu.json.
const PORTAL_MENU='https://portal.loadednacho.com/api/menu/catfishcove';
const fmtPrice=p=>{p=String(p??'').trim();return /^\d+(\.\d{1,2})?$/.test(p)?'$'+(+p).toFixed(2):p};
async function liveMenu(req,env){
 const [pr,sr]=await Promise.all([fetch(PORTAL_MENU,{cf:{cacheTtl:60,cacheEverything:true}}),env.ASSETS.fetch(new Request(new URL('/menu.json',req.url)))]);
 if(!pr.ok)throw new Error('portal '+pr.status);
 const d=await pr.json(),s=sr.ok?await sr.json():{categories:[]};
 if(!Array.isArray(d.categories)||!d.categories.length)throw new Error('empty');
 const cats=d.categories.map(c=>{const sc=s.categories.find(x=>x.id===c.id||x.name===c.name)||{},si=sc.items||[];
  return{id:c.id,name:c.name,blurb:sc.blurb||'',items:(c.items||[]).map(i=>{const m=si.find(x=>x.name===i.name)||{};
   return{name:i.name+(i.soldOut?' (sold out today)':''),description:i.description||'',price:fmtPrice(i.price),...(m.tag?{tag:m.tag}:{})}})}}).filter(c=>c.items.length);
 return new Response(JSON.stringify({source:'mainframe',updated:d.updated||null,categories:cats}),{headers:{'content-type':'application/json','cache-control':'public, max-age=60','x-menu-source':'ln-portal'}});
}
const __lnInner ={async fetch(req,env,ctx){if(new URL(req.url).pathname==='/api/hit'){if(req.method!=='POST')return new Response(null,{status:405});const __u=new URL(req.url);let d={};try{d=JSON.parse(await req.text())}catch(e){}ctx.waitUntil(env.PORTAL.fetch('https://ln-portal/internal/hit',{method:'POST',body:JSON.stringify({host:__u.hostname,path:String(d.p||'/').slice(0,200),ref:String(d.r||'').slice(0,300),q:String(d.q||'').slice(0,500),t:d.t?1:0,ua:req.headers.get('user-agent')||'',country:(req.cf&&req.cf.country)||'',city:(req.cf&&req.cf.city)||''})}).catch(()=>{}));return new Response(null,{status:204,headers:{'cache-control':'no-store'}})}if(new URL(req.url).pathname==='/api/hours'){const __c=caches.default,__k=new Request('https://'+new URL(req.url).hostname+'/api/hours?v=1');let __r=await __c.match(__k);if(!__r){let __p=null;try{__p=await env.PORTAL.fetch('https://ln-portal/api/hours/catfishcove')}catch(e){}if(!__p||!__p.ok)return new Response('{"error":"unavailable"}',{status:503,headers:{'content-type':'application/json','cache-control':'no-store'}});__r=new Response(await __p.text(),{headers:{'content-type':'application/json; charset=utf-8','cache-control':'public, max-age=60','x-content-type-options':'nosniff'}});ctx.waitUntil(__c.put(__k,__r.clone()))}return new Response(await __r.text(),{headers:{'content-type':'application/json; charset=utf-8','cache-control':'public, max-age=60','x-content-type-options':'nosniff'}})}const u=new URL(req.url);
 if(u.pathname==='/api/site'){const d=await lnBridge(env,LN_CFG.biz);if(!d)return new Response('{"error":"unavailable"}',{status:503,headers:{'content-type':'application/json','cache-control':'no-store'}});return new Response(JSON.stringify(d),{headers:{'content-type':'application/json; charset=utf-8','cache-control':'public, max-age=60','x-content-type-options':'nosniff'}})}
 if(u.pathname==='/ln-hours.js')return new Response(lnBridgeClient(),{headers:{'content-type':'application/javascript; charset=utf-8','cache-control':'public, max-age=300'}});
 if(u.pathname==='/api/menu'){try{return await liveMenu(req,env)}catch(e){return J({ok:false,error:'menu unavailable'},502)}}
 // Shareable link: /reserve opens the reservation form
 if(u.pathname==='/careers/')return Response.redirect(u.origin+'/careers',301);
 if(u.pathname==='/reserve'||u.pathname==='/reserve/')return Response.redirect(u.origin+'/#reserve',301);if(u.pathname==='/catering'||u.pathname==='/catering/'||u.pathname==='/catering.html')return Response.redirect(u.origin+'/#visit',301);
 if(u.pathname==='/api/subscribe'||u.pathname==='/api/reserve'||u.pathname==='/api/apply'){
  if(req.method!=='POST')return J({ok:false,error:'Method not allowed'},405);
  let d,file=null;const ct=req.headers.get('content-type')||'';
  if(u.pathname==='/api/apply'&&ct.startsWith('multipart/form-data')){
   if(+(req.headers.get('content-length')||0)>11*1024*1024)return J({ok:false,error:'That resume is too big. Please keep it under 10 MB.'},413);
   let fd;try{fd=await req.formData();d=JSON.parse(fd.get('data')||'{}')}catch{return J({ok:false,error:'Bad request'},400)}
   const f=fd.get('resume');if(f&&typeof f!=='string'&&f.size>0)file=f;
  }else{try{d=await req.json()}catch{return J({ok:false,error:'Bad request'},400)}}
  const __tm=fgTiming(d,false);if(__tm==='honeypot')return J({ok:true});
  const ip=req.headers.get('cf-connecting-ip')||'',ua=clean(req.headers.get('user-agent')||'',300);
  const __meta={website:clean(d.website,200),elapsed:Number(d.elapsed)||0,ip,user_agent:ua};
  if(u.pathname==='/api/subscribe'){
   const email=clean(d.email,200).toLowerCase();
   if(!EM.test(email))return J({ok:false,error:'Please enter a valid email.'},400);
   const __sub=await lnSubmit(env,'catfishcove','cove-signup',{name:clean(d.name,120),email,phone:clean(d.phone,40),source:'club-cove',...__meta});
   if(!__sub.ok)return J({ok:false,error:__sub.error},__sub.status||503);
   return J({ok:true});}
  if(u.pathname==='/api/apply'){
   const arr=(v,S)=>Array.isArray(v)?[...new Set(v.filter(x=>S.has(x)))]:[];
   const a={name:clean(d.name,120),phone:clean(d.phone,40),email:clean(d.email,200).toLowerCase(),position:clean(d.position,20),job_id:null,job_title:null,start:clean(d.start,10),experience:clean(d.experience,2000),notes:clean(d.notes,1000)};
   const days=arr(d.days,DAYS),shifts=arr(d.shifts,SHIFTS);a.availability=[days.join(', '),shifts.join(', ')].filter(Boolean).join(' | ');
   if(!a.name)return J({ok:false,error:'Please enter your name.'},400);
   if(a.phone.replace(/\D/g,'').length<10)return J({ok:false,error:'Please enter a phone number we can call or text.'},400);
   if(a.email&&!EM.test(a.email))return J({ok:false,error:"That email doesn't look right (or leave it blank)."},400);
   const jid=String(d.job_id==null?'':d.job_id).trim();
   if(jid){if(!/^\d{1,10}$/.test(jid))return J({ok:false,error:'Please choose a position.'},400);
    const jc=await env.PORTAL.fetch('https://ln-portal/internal/jobcheck',{method:'POST',body:JSON.stringify({client:'catfishcove',job_id:+jid,location:d.location||null})});
    const jj=await jc.json().catch(()=>({ok:false,error:'Please try again in a minute.'}));if(!jj.ok)return J({ok:false,error:jj.error||'Please try again.'},jc.status===200?400:jc.status);
    a.position=clean(jj.title,80);a.job_id=jj.job_id;a.job_title=a.position}
   else if(a.position==='Other'){const t=clean(d.position_other,60).replace(/[<>"`\\{}\[\]]/g,'').replace(/\s+/g,' ').trim();
    if(t.length<2)return J({ok:false,error:"Please type the position you're applying for."},400);
    a.position='Other: '+t;a.job_title=t}
   else if(!POSITIONS.has(a.position))return J({ok:false,error:'Please choose a position.'},400);
   if(!days.length&&!shifts.length)return J({ok:false,error:'Please check at least one day or shift you can work.'},400);
   if(a.start&&(!/^\d{4}-\d{2}-\d{2}$/.test(a.start)||a.start<todayCT()))return J({ok:false,error:'Please pick today or a future start date (or leave it blank).'},400);
   if(d.consent!==true)return J({ok:false,error:'Please check the box at the bottom to confirm.'},400);
   let res=null;if(file){res=await checkResume(file);if(res.error)return J({ok:false,error:res.error},400)}
   let rk=null;if(file){const __up=await lnSubmitAttachment(env,file);if(!__up.ok)return J({ok:false,error:__up.error},__up.status||503);rk=__up.key}
   const __sub=await lnSubmit(env,'catfishcove','application',{name:a.name,phone:a.phone,email:a.email,position:a.position,job_id:a.job_id,job_title:a.job_title,days,shifts,start:a.start,experience:a.experience,notes:a.notes,consent:true,location:clean(d.location,60)||null,resume_key:rk,resume_name:res?res.name:null,resume_type:res?res.type:null,resume_size:res?res.size:null,...__meta});
   if(!__sub.ok)return J({ok:false,error:__sub.error},__sub.status||503);
   return J({ok:true});}
  // reservation
  const r={name:clean(d.name,120),phone:clean(d.phone,40),email:clean(d.email,200).toLowerCase(),date:clean(d.date,10),time:clean(d.time,5),party:clean(String(d.party??''),3),notes:clean(d.notes,1000)};
  if(!r.name)return J({ok:false,error:'Please enter your name.'},400);
  if(r.phone.replace(/\D/g,'').length<10)return J({ok:false,error:'Please enter a phone number we can call or text.'},400);
  if(r.email&&!EM.test(r.email))return J({ok:false,error:"That email doesn't look right (or leave it blank)."},400);
  if(!/^\d{4}-\d{2}-\d{2}$/.test(r.date)||r.date<todayCT())return J({ok:false,error:'Please pick today or a future date.'},400);
  if(!(await liveTimesFor(env,r.date)).includes(r.time))return J({ok:false,error:'Please choose a time from the list for that day.'},400);
  if(!PARTY.has(r.party))return J({ok:false,error:'Please choose your party size.'},400);
  {const __rr=await lnResvEnforce(env,r,'');if(__rr.err)return J({ok:false,error:__rr.err,code:__rr.code},__rr.code==='full'?409:400);if(__rr.note){r.grat=__rr.grat;r.notes=(r.notes?r.notes+' | ':'')+__rr.note}} // v61 booking rules
  const __sub=await lnSubmit(env,'catfishcove','reservation',{name:r.name,phone:r.phone,email:r.email,date:r.date,time:r.time,party:r.party,notes:r.notes,location:clean(d.location,60)||null,...__meta});
  if(!__sub.ok)return J({ok:false,error:__sub.error},__sub.status||503);
  return J({ok:true});}
 const ar=await env.ASSETS.fetch(req);const rr=new Response(ar.body,ar);if(new URL(req.url).hostname!=='catfishcove.co')rr.headers.set('X-Robots-Tag','noindex, nofollow');return rr;}};
;const LN_CFG={"biz": "catfishcove", "base": "https://catfishcove.co", "phone": "(405) 265-3331", "locs": ["*"], "pages": {"/careers": "applications", "/reserve": "reservations"}, "api": {"/api/apply": "applications", "/api/reserve": "reservations", "/api/catering": "catering", "/api/subscribe": "loyalty", "/api/club": "loyalty"}, "newApi": ["/api/catering"]};
// ===== LN module gate v1 =====
// Append this to a site Worker whose own handler is renamed: `export default` -> `const __lnInner =`.
// Needs bindings: ASSETS, PORTAL (service -> ln-portal). DB (LEADS) is needed only if LN_NEW_API is used.
// Config: const LN_CFG = { biz, base, phone, locs:[slug,...], pages:{'/careers':'applications',...}, api:{'/api/apply':'applications',...}, newApi:['/api/apply',...] };
// Rules: a module is OFF only when the feed explicitly says false. If the feed is unreachable, everything shows (fallback).
const __LNJ = (o, s = 200) => new Response(JSON.stringify(o), { status: s, headers: { 'content-type': 'application/json', 'cache-control': 'no-store' } });
let __lnMem = null;
async function lnMods(env, ctx) {
  if (__lnMem && Date.now() - __lnMem.t < 30000) return __lnMem.m;
  const key = new Request('https://ln-gate.cache/modules/' + LN_CFG.biz), c = caches.default;
  try { const hit = await c.match(key); if (hit) { const m = await hit.json(); __lnMem = { t: Date.now(), m }; return m } } catch { }
  try {
    const r = await Promise.race([env.PORTAL.fetch('https://ln-portal/api/modules/' + LN_CFG.biz), new Promise((_, j) => setTimeout(() => j(new Error('timeout')), 2500))]);
    if (!r.ok) return null; const m = await r.json(); __lnMem = { t: Date.now(), m };
    ctx.waitUntil(c.put(key, new Response(JSON.stringify(m), { headers: { 'content-type': 'application/json', 'cache-control': 'public, max-age=30' } })).catch(() => { }));
    return m;
  } catch { return null }
}
const lnOff = (m, k) => !!(m && k && m[k] === false);
const lnNorm = p => { p = p.replace(/\/+$/, '') || '/'; return p.endsWith('.html') ? (p.slice(0, -5).replace(/\/index$/, '') || '/') : p };
function lnPageMod(p) { const n = lnNorm(p); if (n === '/blog' || n.startsWith('/blog/')) return 'blog'; return LN_CFG.pages[n] || null }
async function ln404(req, env) {
  let body = 'Not found', h = { 'content-type': 'text/plain' };
  try { const r = await env.ASSETS.fetch(new Request(new URL('/404.html', req.url))); if (r.ok || r.status === 404) { body = await r.text(); h = { 'content-type': 'text/html; charset=utf-8' } } } catch { }
  return new Response(body, { status: 404, headers: { ...h, 'x-robots-tag': 'noindex', 'cache-control': 'no-store' } });
}
function lnStrip(res, m) {
  const off = m ? Object.keys(m).filter(k => m[k] === false) : []; if (!off.length) return res;
  let rw = new HTMLRewriter(); for (const k of off) rw = rw.on(`[data-ln-mod="${k}"]`, { element(e) { e.remove() } });
  return rw.transform(res);
}
// ---- new form APIs (no email sends anywhere) ----
const __POS = ['Server', 'Cook', 'Host', 'Busser', 'Dishwasher', 'Manager', 'Other'], __DAYS = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'], __SH = ['Lunch', 'Dinner', 'Weekends', 'Open (any)'];
const __S = (v, n) => String(v ?? '').trim().slice(0, n);
function lnAppSubmitted(env, ctx, id) {
  if (!id || !env.PORTAL) return;
  ctx.waitUntil(env.PORTAL.fetch('https://ln-portal/internal/application-submitted', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ client: LN_CFG.biz, id }) })
    .then(r => { if (!r.ok) console.log('application-submitted', r.status); })
    .catch(e => console.log('application-submitted', String(e))));
}
async function lnNewApi(req, env, k, ctx) {
  if (req.method !== 'POST') return __LNJ({ ok: false, error: 'Method not allowed' }, 405);
  const t = await req.text(); if (t.length > 12000) return __LNJ({ ok: false, error: 'Too large' }, 413);
  let b; try { b = JSON.parse(t) } catch { return __LNJ({ ok: false, error: 'Bad request' }, 400) }
  const __tm = fgTiming(b, false); if (__tm === 'honeypot') return __LNJ({ ok: true });
  const name = __S(b.name, 120), phone = __S(b.phone, 40), email = __S(b.email, 200), loc = LN_CFG.locs.includes(b.location) ? b.location : LN_CFG.locs[0];
  if (!name || !phone) return __LNJ({ ok: false, error: 'Name and phone are required.' }, 400);
  const ip = req.headers.get('cf-connecting-ip') || '', ua = __S(req.headers.get('user-agent'), 300);
  const __meta = { website: __S(b.website, 200), elapsed: Number(b.elapsed) || 0, ip, user_agent: ua };
  if (k === 'applications') {
    const pos = __POS.includes(b.position) ? b.position : null; if (!pos || !b.consent) return __LNJ({ ok: false, error: 'Pick a position and check the box.' }, 400);
    const days = (Array.isArray(b.days) ? b.days : []).filter(d => __DAYS.includes(d)), sh = (Array.isArray(b.shifts) ? b.shifts : []).filter(d => __SH.includes(d));
    const __sub = await lnSubmit(env, LN_CFG.biz, 'application', { name, phone, email, position: pos, days, shifts: sh, start: __S(b.start, 10), experience: __S(b.experience, 2000), notes: __S(b.notes, 1000), consent: true, location: loc, ...__meta });
    if (!__sub.ok) return __LNJ({ ok: false, error: __sub.error }, __sub.status || 503);
    return __LNJ({ ok: true, id: __sub.id });
  }
  if (k === 'reservations') {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(b.date || '') || !/^\d{2}:\d{2}$/.test(b.time || '')) return __LNJ({ ok: false, error: 'Pick a date and time.' }, 400);
    if (!(await liveTimesFor(env, b.date)).includes(b.time)) return __LNJ({ ok: false, error: 'Please choose a time from the list for that day.' }, 400);
    const __sub = await lnSubmit(env, LN_CFG.biz, 'reservation', { name, phone, email, date: b.date, time: b.time, party: __S(b.party, 4), notes: __S([b.occasion, b.notes].filter(Boolean).join(' | '), 1000), location: loc, ...__meta });
    if (!__sub.ok) return __LNJ({ ok: false, error: __sub.error }, __sub.status || 503);
    return __LNJ({ ok: true, id: __sub.id });
  }
  // catering -> Mainframe (same path Meiji uses). CATERING_EMAIL_ENABLED stays false on ln-portal.
  const p = await env.PORTAL.fetch('https://ln-portal/internal/catering', { method: 'POST', body: JSON.stringify({ client: LN_CFG.biz, name, phone, email, event_date: __S(b.event_date, 10), event_time: __S(b.event_time, 5), guests: __S(b.guests, 5), service: __S(b.service, 20), notes: __S(b.notes, 2000), location: loc, ip, spam: !!__spam }) });
  const j = await p.json().catch(() => ({ error: 'unavailable' })); delete j.notice; return __LNJ(j, p.status);
}
// ---- blog + sitemap ----
const __bE = s => String(s ?? '').replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
async function lnBlogFeed(env, q = '') { try { const r = await env.PORTAL.fetch('https://ln-portal/api/blog/' + LN_CFG.biz + q); return [r.status, await r.json()] } catch { return [0, null] } }
async function lnBlog(req, env, u) {
  const n = lnNorm(u.pathname);
  if (n === '/blog') return env.ASSETS.fetch(new Request(new URL('/blog/index.html', u), req));
  const s = n.slice(6); if (!/^[a-z0-9-]+$/.test(s)) return ln404(req, env);
  const [st, j] = await lnBlogFeed(env, '?post=' + s); const p = st === 200 && j && j.post; if (!p) return ln404(req, env);
  const page = await env.ASSETS.fetch(new Request(new URL('/blog/post.html', u), req)), url = LN_CFG.base + '/blog/' + p.slug;
  const set = v => ({ element(e) { e.setAttribute('content', v) } }), iso = new Date(p.publish_at).toISOString();
  return new HTMLRewriter().on('title', { element(e) { e.setInnerContent(p.title + ' | ' + j.client) } })
    .on('meta[name="description"]', set(p.excerpt || '')).on('meta[property="og:title"]', set(p.title)).on('meta[property="og:description"]', set(p.excerpt || '')).on('meta[property="og:type"]', set('article'))
    .on('meta[property="og:url"]', set(url)).on('link[rel="canonical"]', { element(e) { e.setAttribute('href', url) } })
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
const __lnSecInner0 = {
  ...__lnInner,
  async fetch(req, env, ctx) {
    const u = new URL(req.url), p = u.pathname;
    if (p.startsWith('/api/')) {
      if (p === '/api/resv-slots' && req.method === 'GET') return lnResvSlotsApi(req, env, ctx); // v61 pacing counts
      const k = LN_CFG.api[p]; if (!k) return __lnInner.fetch(req, env, ctx);
      const m = await lnMods(env, ctx); if (lnOff(m, k)) return __LNJ({ ok: false, error: `This isn't available online right now. Please call ${LN_CFG.phone}.` }, 403);
      { const g = await __lnTsGate(req, env); if (g) return g } // Turnstile (t616u)
      return LN_CFG.newApi.includes(p) ? lnNewApi(req, env, k, ctx) : __lnInner.fetch(req, env, ctx);
    }
    if (req.method !== 'GET' && req.method !== 'HEAD') return __lnInner.fetch(req, env, ctx);
    const m = await lnMods(env, ctx);
    if (p === '/sitemap.xml') { const r = await lnSitemap(req, env, m); if (r) return r }
    const k = lnPageMod(p);
    if (lnOff(m, k)) return ln404(req, env);
    if (k === 'blog' && !p.endsWith('.html')) { const r = await lnBlog(req, env, u); return lnStrip(r, m) }
    const r = await __lnInner.fetch(req, env, ctx);
    return (r.headers.get('content-type') || '').includes('text/html') ? __lnTsHtml(lnStrip(r, m), env, m && m.applications_keep_days) : r; // Turnstile widget + careers retention note (t616u)
  }
};

const __lnSecInner = { ...__lnSecInner0, async fetch(req, env, ctx) { if (new URL(req.url).pathname === '/robots.txt') return new URL(req.url).hostname === 'catfishcove.co' ? new Response('User-agent: *\nAllow: /\nSitemap: https://catfishcove.co/sitemap.xml\n', { headers: { 'content-type': 'text/plain; charset=utf-8', 'cache-control': 'public, max-age=3600' } }) : new Response('User-agent: *\nDisallow: /\n', { headers: { 'content-type': 'text/plain; charset=utf-8', 'cache-control': 'public, max-age=3600', 'x-robots-tag': 'noindex, nofollow' } }); return __lnSecInner0.fetch(req, env, ctx) } };

/* LN reservation rules v1 (DRAFT v61, Oct 26 2026). ONE source for browser (/assets/ln-resv.js) and the site Workers (inlined),
   so the form and the server always agree. Rules come from Mother Sauce: /api/forms/<biz>?module=reservations -> config.rules.
   r = {cutoff_min, notice_hours, windows:{on,days:{"0":[["17:00","20:00"]],...}}, pacing:{on,mode:"guests"|"reservations",max,slot},
        call_ahead, gratuity:{on,pct,min}, close:{"0":"20:00",...}, phone}. Everything optional; missing = no limit (old behaviour). */
var LNR=(function(){
function mn(t){var p=String(t||'').split(':');return (+p[0])*60+(+p[1]||0)}
function hhmm(m){return String(Math.floor(m/60)).padStart(2,'0')+':'+String(m%60).padStart(2,'0')}
function t12(t){var m=mn(t),h=Math.floor(m/60)%24;return ((h%12)||12)+(m%60?':'+String(m%60).padStart(2,'0'):'')+(h<12?' AM':' PM')}
function dow(d){return new Date(d+'T12:00:00Z').getUTCDay()}
function days(a,b){return Math.round((Date.parse(b+'T12:00:00Z')-Date.parse(a+'T12:00:00Z'))/864e5)}
function now(tz,at){try{var p={};new Intl.DateTimeFormat('en-US',{timeZone:tz||'America/Chicago',year:'numeric',month:'2-digit',day:'2-digit',hour:'2-digit',minute:'2-digit',hourCycle:'h23'}).formatToParts(at||new Date()).forEach(function(x){p[x.type]=x.value});return{date:p.year+'-'+p.month+'-'+p.day,min:(+p.hour%24)*60+(+p.minute)}}catch(e){var n=at||new Date();return{date:n.toISOString().slice(0,10),min:n.getUTCHours()*60+n.getUTCMinutes()}}}
function party(v){var n=parseInt(v,10);return isNaN(n)?0:n}
function on(r){return !!(r&&(r.cutoff_min||r.notice_hours||(r.windows&&r.windows.on)||(r.pacing&&r.pacing.on&&r.pacing.max)||r.call_ahead||(r.gratuity&&r.gratuity.on)))}
function timeOn(r){return !!(r&&(r.cutoff_min||r.notice_hours||(r.windows&&r.windows.on)||(r.pacing&&r.pacing.on&&r.pacing.max)))}
function slotLen(r){var s=r&&r.pacing&&+r.pacing.slot;return s>=5&&s<=240?s:15}
function bucket(r,t){var s=slotLen(r),m=mn(t);return hhmm(Math.floor(m/s)*s)}
/* used = {"HH:MM":{n:reservations,g:guests}} for one date (raw res_time keys). Returns load of t's pacing slot. */
function load(r,used,t){var b=bucket(r,t),s=slotLen(r),o={n:0,g:0};for(var k in (used||{})){if(bucket(r,k)===b){o.n+=used[k].n||0;o.g+=used[k].g||0}}return o}
function callAhead(r,p){return !!(r&&r.call_ahead&&party(p)>=+r.call_ahead)}
function callMsg(r,phone){return 'For parties of '+r.call_ahead+' or more, please call us at '+(phone||r.phone||'the restaurant')+'.'}
function grat(r,p){return r&&r.gratuity&&r.gratuity.on&&+r.gratuity.pct>0&&+r.gratuity.min>0&&party(p)>=+r.gratuity.min?{pct:+r.gratuity.pct,min:+r.gratuity.min}:null}
function gratMsg(g){return 'A '+g.pct+'% gratuity will be added for parties of '+g.min+' or more.'}
/* why a time is not bookable (null = ok). p = party (0/'' = not chosen yet). nw = now(tz). */
function why(r,date,t,p,nw,used){if(!timeOn(r))return null;var m=mn(t),d=dow(date);
 var cl=r.close&&r.close[d];if(r.cutoff_min&&cl){var c=mn(cl);if(c<=m-1&&c<360)c+=1440;if(m>c-(+r.cutoff_min))return 'cutoff'}
 if(r.windows&&r.windows.on){var w=(r.windows.days||{})[d]||[],ok=false;for(var i=0;i<w.length;i++)if(m>=mn(w[i][0])&&m<=mn(w[i][1]))ok=true;if(!ok)return 'window'}
 if(nw){var ahead=days(nw.date,date)*1440+m-nw.min;if(ahead<0)return 'past';if(r.notice_hours&&ahead<(+r.notice_hours)*60)return 'notice'}
 if(r.pacing&&r.pacing.on&&+r.pacing.max>0&&used){var L=load(r,used,t),mx=+r.pacing.max;if(r.pacing.mode==='reservations'?L.n+1>mx:L.g+Math.max(1,party(p))>mx)return 'full'}
 return null}
function msg(code,r,phone){return {cutoff:'That time is too close to closing. Please pick an earlier time.',window:'We don’t take online reservations at that time. Please pick another time.',past:'That time has already passed. Please pick a later time.',notice:'Please book at least '+(r&&r.notice_hours)+' hours ahead.',full:'That time is fully booked. Please pick another time.',call:callMsg(r||{},phone)}[code]||'Please choose another time.'}
/* filter a site's own slot list (already inside business hours) */
function slots(r,date,base,p,nw,used){return base.map(function(t){var y=why(r,date,t,p,nw,used);return{t:t,ok:!y,why:y}})}
return{timeOn:timeOn,mn:mn,hhmm:hhmm,t12:t12,now:now,on:on,party:party,bucket:bucket,load:load,slotLen:slotLen,why:why,msg:msg,slots:slots,callAhead:callAhead,callMsg:callMsg,grat:grat,gratMsg:gratMsg}})();

// ===== LN reservation rules: server side (v61 DRAFT, Oct 26 2026). Same LNR code as /assets/ln-resv.js, so form and server agree. =====
// Rules come from Mother Sauce (/api/forms/<biz>?module=reservations -> config.rules) over the PORTAL binding, cached 30 s.
// Feed unreachable or no rules -> no extra limits (old behaviour). Pacing counts non-declined, non-spam requests for that date (+location).
const __rrMem = new Map();
async function lnResvRules(env, loc) {
  const k = loc || '', hit = __rrMem.get(k); if (hit && Date.now() - hit.t < 30000) return hit.r;
  let r = null;
  try { const p = await Promise.race([env.PORTAL.fetch('https://ln-portal/api/forms/' + LN_CFG.biz + '?module=reservations' + (loc ? '&loc=' + encodeURIComponent(loc) : '')), new Promise((_, j) => setTimeout(() => j(new Error('timeout')), 2500))]); if (p.ok) { const j = await p.json(); r = (j && j.config && j.config.rules) || null } else return null } catch { return null }
  __rrMem.set(k, { t: Date.now(), r }); return r;
}
async function lnResvUsed(env, date, loc) {
  const multi = LN_CFG.locs.length > 1 || LN_CFG.locs[0] !== '*';
  const rows = (await env.DB.prepare("SELECT res_time,party_size FROM cove_reservations WHERE brand=? AND res_date=? AND status<>'declined' AND COALESCE(spam,0)=0" + (multi && loc ? ' AND COALESCE(location,?)=?' : '')).bind(...(multi && loc ? [LN_CFG.biz, date, loc, loc] : [LN_CFG.biz, date])).all()).results || [];
  const u = {}; for (const x of rows) { const t = String(x.res_time || '').slice(0, 5), o = u[t] = u[t] || { n: 0, g: 0 }; o.n++; o.g += Math.max(1, LNR.party(x.party_size)) } return u;
}
// -> {err,code} to reject, or {note,grat} (gratuity note to save with the request), or {} when nothing applies.
async function lnResvEnforce(env, b, loc) {
  const r = await lnResvRules(env, loc); if (!r) return {};
  const phone = r.phone || LN_CFG.phone;
  if (LNR.callAhead(r, b.party)) return { err: LNR.callMsg(r, phone), code: 'call_ahead' };
  if (LNR.timeOn(r)) { const used = r.pacing && r.pacing.on ? await lnResvUsed(env, b.date, loc) : null; const w = LNR.why(r, b.date, b.time, b.party, LNR.now('America/Chicago'), used); if (w) return { err: LNR.msg(w, r, phone), code: w } }
  const g = LNR.grat(r, b.party); return g ? { grat: g, note: 'Auto gratuity: ' + g.pct + '% (party of ' + g.min + ' or more)' } : {};
}
// GET /api/resv-slots?date=YYYY-MM-DD[&loc=] -> {used:{"HH:MM":{n,g}}} (counts only, no guest data). Used by the form to hide full slots.
async function lnResvSlotsApi(req, env, ctx) {
  const u = new URL(req.url), date = u.searchParams.get('date') || '', loc = LN_CFG.locs.includes(u.searchParams.get('loc')) ? u.searchParams.get('loc') : '';
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) return __LNJ({ error: 'bad date' }, 400);
  const m = await lnMods(env, ctx); if (lnOff(m, 'reservations')) return __LNJ({ error: 'off' }, 403);
  const r = await lnResvRules(env, loc); if (!r || !r.pacing || !r.pacing.on) return __LNJ({ used: {} });
  return __LNJ({ used: await lnResvUsed(env, date, loc) });
}
// ===== end LN reservation rules =====

// ---- LN security headers (Oct 26, 2026) ----
const __LN_SEC = { 'strict-transport-security': 'max-age=31536000', 'x-content-type-options': 'nosniff', 'x-frame-options': 'SAMEORIGIN', 'content-security-policy': "frame-ancestors 'self' https://mothersauce.app https://portal.loadednacho.com", 'referrer-policy': 'strict-origin-when-cross-origin' };
function __lnSec(r) { if (!r || r.webSocket || r.status === 101) return r; let o = r; try { for (const [k, v] of Object.entries(__LN_SEC)) o.headers.set(k, v) } catch { o = new Response(r.body, r); for (const [k, v] of Object.entries(__LN_SEC)) o.headers.set(k, v) } return o }

// ---- cutover: www->apex + old Wix URL 301s (Oct 26, 2026) ----
const __WIX=[[/^\/(menus(-1)?|restaurants-menu[^/]*|online-ordering|category\/.*|product-page\/.*)\/?$/i,'/menu'],[/^\/(reservations?|reservation-details)\/?$/i,'/#reserve'],[/^\/(loyalty|notifications)\/?$/i,'/#club'],[/^\/(blog|post\/.*)\/?$/i,'/'],[/^\/(experiences|experience-details|inquiry-services-page)\/?$/i,'/#visit'],[/^\/(profile\/.*|blank|tracker-page)\/?$/i,'/']];
function __lnCutover(req){const u=new URL(req.url);if(u.hostname==='www.catfishcove.co')return Response.redirect('https://catfishcove.co'+u.pathname+u.search,301);if(u.hostname!=='catfishcove.co')return null;for(const [re,to] of __WIX)if(re.test(u.pathname))return new Response(null,{status:301,headers:{location:'https://catfishcove.co'+to,'cache-control':'public, max-age=86400'}});return null}
// ---- LN Turnstile check (Oct 26, 2026, t616u; soft mode t658s2403) ----
// Public form POSTs send a Cloudflare Turnstile token in header x-ln-ts. SOFT: a real submission is NEVER dropped for a missing
// or failed token. Valid token -> logged 'turnstile ok'. Missing/failed/unreachable -> saved as normal, logged 'turnstile unverified'
// with the reason. Honeypot, timing and repeat filters still run after (they are what block obvious bots).
const __TS_PATHS = new Set(['/api/apply', '/api/reserve', '/api/subscribe', '/api/club', '/api/catering']);
async function __lnTsGate(req, env) {
  if (req.method !== 'POST') return null;
  const u = new URL(req.url); if (!__TS_PATHS.has(u.pathname)) return null;
  const unv = why => { console.log('turnstile unverified', JSON.stringify(Object.assign({ path: u.pathname, verified: false }, why))); return null };
  const tok = req.headers.get('x-ln-ts') || '', hosts = String(env.TURNSTILE_HOSTNAMES || '').split(',').map(s => s.trim().toLowerCase()).filter(Boolean);
  if (!tok || tok.length > 2048) return unv({ r: 'missing-token' });
  if (!env.TURNSTILE_SECRET || !hosts.length) return unv({ r: 'not-configured' });
  let j;
  try {
    const r = await fetch('https://challenges.cloudflare.com/turnstile/v0/siteverify', { method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded' }, body: new URLSearchParams({ secret: env.TURNSTILE_SECRET, response: tok, remoteip: req.headers.get('cf-connecting-ip') || '' }), signal: AbortSignal.timeout(8000) });
    if (!r.ok) return unv({ r: 'siteverify-' + r.status });
    j = await r.json();
  } catch (e) { return unv({ r: 'siteverify-error', m: String(e && e.message || e).slice(0, 80) }) }
  if (!j || j.success !== true || (j.action !== 'form' && !(j.metadata && j.metadata.result_with_testing_key)) || !hosts.includes(String(j.hostname || '').toLowerCase())) return unv({ r: 'failed', codes: j && j['error-codes'], action: j && j.action, host: j && j.hostname });
  console.log('turnstile ok', JSON.stringify({ path: u.pathname, verified: true }));
  return null;
}
// Browser side: one hidden widget per protected form (appearance interaction-only), placed right of the submit button; token sent as x-ln-ts. Errors/expiry reset and retry.
// On submit: wait up to 8 s for a token, then submit anyway (the server accepts and flags it).
const __TS_CLIENT = `(function(){var K=document.currentScript&&document.currentScript.getAttribute('data-k');if(!K)return;
var P=/^\\/api\\/(apply|reserve|subscribe|club|catering)$/,W=new Map(),T=new Map(),R=new Map(),D=new Map(),last=null,ready=null;
function forms(){return [].filter.call(document.querySelectorAll('form'),function(f){return !f.hasAttribute('data-demo')&&(f.hasAttribute('data-ln-form')||f.hasAttribute('data-ln-cfg')||/^(club-form|signup|reserveForm|careerForm|catf)$/.test(f.id))})}
var F=forms();if(!F.length)return;
document.addEventListener('submit',function(e){if(F.indexOf(e.target)>=0)last=e.target},true);
document.addEventListener('focusin',function(e){var f=e.target&&e.target.closest&&e.target.closest('form');if(f&&F.indexOf(f)>=0){last=f;place(D.get(f),f.querySelector('button[type=submit],button:not([type]),input[type=submit]'))}},true);
function load(){if(ready)return ready;ready=new Promise(function(res){window.__lnTsOnload=function(){res(true)};var s=document.createElement('script');s.src='https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit&onload=__lnTsOnload';s.async=true;s.defer=true;s.onerror=function(){res(null)};document.head.appendChild(s);setTimeout(function(){res(null)},15000)});return ready}
function retry(f){var n=(R.get(f)||0)+1;R.set(f,n);if(n>3)return;setTimeout(function(){var id=W.get(f);try{if(window.turnstile&&id!=null)window.turnstile.reset(id)}catch(e){}},1500*n)}
function render(f){var b=f.querySelector('button[type=submit],button:not([type]),input[type=submit]');var d=document.createElement('div');d.className='ln-ts';d.style.cssText='position:absolute;margin:0;display:flex;align-items:center;pointer-events:none';var row=b&&b.parentNode;if(row&&row.parentNode){var par=row.parentNode;try{if(getComputedStyle(par).position==='static')par.style.position='relative'}catch(e){}par.insertBefore(d,row.nextSibling);D.set(f,d);place(d,b)}else f.appendChild(d);
 try{W.set(f,window.turnstile.render(d,{sitekey:K,action:'form',appearance:'interaction-only','refresh-expired':'auto','retry':'auto','retry-interval':4000,
  callback:function(t){T.set(f,t);R.set(f,0)},'error-callback':function(){T.delete(f);retry(f);return true},'expired-callback':function(){T.delete(f);var id=W.get(f);try{window.turnstile.reset(id)}catch(e){}},'timeout-callback':function(){T.delete(f);var id=W.get(f);try{window.turnstile.reset(id)}catch(e){}}}))}catch(e){}}
load().then(function(ok){if(!ok||!window.turnstile)return;F.forEach(render)});
window.addEventListener('resize',function(){F.forEach(function(f){place(D.get(f),f.querySelector('button[type=submit],button:not([type]),input[type=submit]'))})});
try{var __st=document.createElement('style');__st.textContent='.ln-ts iframe{pointer-events:auto}';document.head.appendChild(__st)}catch(e){}
function cur(f){var t=T.get(f)||'';if(!t){var id=W.get(f);try{if(window.turnstile&&id!=null)t=window.turnstile.getResponse(id)||''}catch(e){}}return t}
function place(d,b){try{if(!d||!b)return;var par=d.parentNode;if(!par)return;var p=par.getBoundingClientRect(),r=b.getBoundingClientRect(),w=Math.min(300,Math.max(0,p.width-16)),x=r.right-p.left+12,y=r.top-p.top+r.height/2;if(p.width<520||x+w>p.width){x=Math.max(0,p.width-w);y=r.bottom-p.top+8;d.style.transform='none'}else{d.style.transform='translateY(-50%)'}d.style.left=Math.round(x)+'px';d.style.top=Math.round(y)+'px'}catch(e){}}
function token(f){if(!f)return Promise.resolve('');return load().then(function(ok){if(!ok||!W.has(f))return '';var t0=Date.now();return new Promise(function(res){(function poll(){var t=cur(f);if(t||Date.now()-t0>8000)return res(t);setTimeout(poll,250)})()})})}
var of=window.fetch;window.fetch=function(input,init){try{var url=new URL(typeof input==='string'?input:input.url,location.href),m=((init&&init.method)||(input&&input.method)||'GET').toUpperCase();
 if(m==='POST'&&url.origin===location.origin&&P.test(url.pathname)){var f=last&&F.indexOf(last)>=0?last:(F.length===1?F[0]:null);if(!f)for(var i=0;i<F.length;i++)if(W.has(F[i])){f=F[i];break}
  return token(f).then(function(t){var h=new Headers((init&&init.headers)||{});if(t)h.set('x-ln-ts',t);var o=Object.assign({},init||{},{headers:h});return of.call(window,input,o)}).finally(function(){T.delete(f);var id=W.get(f);try{if(window.turnstile&&id!=null)window.turnstile.reset(id)}catch(e){}})}}catch(e){}
 return of.apply(window,arguments)};})();`;
// Injects the client script (and the careers retention note) into HTML pages that have forms.
function __lnTsHtml(r, env, keepDays) {
  const ct = r.headers.get('content-type') || ''; if (!ct.includes('text/html') || !env.TURNSTILE_SITEKEY) return r;
  const k = String(env.TURNSTILE_SITEKEY).replace(/[^A-Za-z0-9_-]/g, '');
  let rw = new HTMLRewriter().on('body', { element(e) { e.append(`<script data-k="${k}">${__TS_CLIENT}</script>`, { html: true }) } });
  if (keepDays) rw = rw.on('form[data-ln-form="apply"], form#careerForm', { element(e) { e.append(`<p class="ln-keep" style="font-size:13px;opacity:.75;margin:10px 0 0">${keepDays === 'never' ? 'We keep applications until the hiring team deletes them.' : `Applications are kept for ${keepDays} days, then deleted.`}</p>`, { html: true }) } });
  return rw.transform(r);
}

// HTML validator: a repeat visit revalidates (304) instead of downloading the page again.
//
// Two validators, and the second one is the one that survives. While Email Obfuscation, Automatic
// HTTPS Rewrites or Replace Insecure JS is on for the zone, Cloudflare removes an ETag from
// text/html, so that tag never reaches a browser. A date describes when the content last changed,
// not what its bytes are, so a rewrite does not invalidate it: measured on canrocks through a zone
// with the same three features on, the last-modified header arrived, the exact date was answered
// with 304 and 0 bytes, and a later date got the whole page.
//
// The date is not a clock. It is derived from the bytes of the served HTML, so a contact, phone,
// social, hours or copy change moves it by itself and nothing has to be remembered or bumped. Those
// dates do not run forward, so a conditional is answered only when the date matches exactly; any
// other date, earlier or later, gets the whole page.
// HEAD is intentionally untagged: there is no body to hash, so a value invented for a HEAD would
// not match the GET.
//
// cache-control stays no-cache (store it, revalidate every time). no-transform is NOT used:
// it told Cloudflare to leave the HTML alone but it also switched off Brotli/zstd compression,
// which cost 11x the transfer size on the first view.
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

export default { ...__lnSecInner, async fetch(req, env, ctx) { const __c = __lnCutover(req); if (__c) return lnTag(req, __lnSec(__c)); return lnTag(req, await lnBridgeHtml(__lnSec(await __lnSecInner.fetch(req, env, ctx)), env)) } };
