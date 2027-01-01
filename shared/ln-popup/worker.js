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
