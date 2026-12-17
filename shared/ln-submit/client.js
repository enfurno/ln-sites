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
