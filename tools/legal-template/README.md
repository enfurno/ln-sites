# Client-site legal templates

Standard copy for client-site Privacy Policy and Terms & Conditions pages. Every client with
texting must publish both pages at live, login-free URLs before a Twilio A2P 10DLC campaign is
submitted. Each page includes the required SMS sentences:

> We do not sell or share your SMS opt-in data or personal information with third parties for marketing purposes.

It also names Twilio and the mobile carriers, names Loaded Nacho as the texting operator, links the
SMS Addendum at `https://loadednacho.com/sms-agreement`, and links between Terms and Privacy.

## Files

- `privacy.html` — Privacy Policy content. The `<!-- SMS:START -->` to `<!-- SMS:END -->` block is
  required for any client with texting; remove it only if that client has no texting.
- `terms.html` — Terms & Conditions content with `#texting` and `#opt-in` (approved opt-in wording
  from `Shared/legal/sms-agreement.md` Appendix B) and a live `/privacy#text-messages` link.
- `render.mjs` — fills `{Business}`, `{Domain}`, `{Email}`, `{PhoneDisplay}`, `{PhoneTel}`,
  `{Address}`, `{EffectiveDate}` from a client JSON and fails on any unfilled token.
- `clients/*.json` — per-client token values.

The content fragment goes inside the site's own legal shell so it keeps the site's header, footer
and styles, for example:

```html
<main id="main">
<section class="sec wrap legal-doc" id="privacy" aria-labelledby="privacy-h">
  ...rendered privacy.html...
</section>
</main>
```

and the same with `id="terms" aria-labelledby="terms-h"` for Terms. Add `/privacy` and `/terms` to
the site footer links, sitemap and `pages_200` in `tools/sites.config.json`.

## Generate a client page

```sh
node tools/legal-template/render.mjs privacy tools/legal-template/clients/catfish-cove.json
node tools/legal-template/render.mjs terms tools/legal-template/clients/catfish-cove.json
```

Set `EffectiveDate` in the config to the day the page goes live. Add the live Terms URL
(`https://<domain>/terms`) to Twilio campaign registration, and check both URLs return 200 with no
login before submitting.
