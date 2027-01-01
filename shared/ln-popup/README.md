# ln-popup

Shared loyalty capture popup for the legacy single-file site workers (`sites/meiji`, `sites/cove`,
`sites/canrocks`, `sites/loadednacho`) and the Feast / Taste of China template
(`sites/feast-toc-src/worker.tpl.js`). It implements the same contract as the Tier A template
(`tools/site-template/worker.js`): `data-ln-lp` markup, `/ln-popup.js`, and `POST /api/loyalty`.

- Source: `worker.js`. Injected between `LN-POPUP:START` / `LN-POPUP:END` markers by
  `tools/popup.mjs --sync`; `node tools/popup.mjs --check` fails when a marked worker differs.
- Gating: renders only when `modules.loyalty === true` and `loyalty_popup.on === true` in the
  public `/api/site/<slug>` payload. If the payload is unreachable with no last-known-good copy,
  or either switch is off, HTML is returned untouched and `/ln-popup.js` answers 404.
- Styles: `birthday` (fixed trigger opens the dialog), `center`, `corner`. Copy comes from the
  payload with the template defaults; all copy is escaped.
- Client behaviour: `show_on_entry` / `show_on_repeat` (once per session), never auto-opens after
  joining (`localStorage`), never runs with `?ln_preview=1` or `?ln_test=1`, ESC/backdrop/close
  button and focus trap, inline validation, success message.
- `POST /api/loyalty`: validates name, email, optional phone, optional birthday, consent (and
  location when the site has more than one), drops the honeypot, then sends `loyalty-member`
  through the shared `lnSubmit` client using `SITE_SUBMIT_SECRET`. The secret never reaches the
  browser.
- Tests: `tools/test-popup-legacy.mjs` (shared module contract, client behaviour in a fake DOM,
  all four legacy workers and both Feast/Taste production bundles).
