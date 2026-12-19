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
