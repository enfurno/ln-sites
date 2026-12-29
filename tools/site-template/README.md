# Tier A template site generator

One section library, brand tokens, generated output, no per-client CSS. Both tiers read the same
data contract (`GET /api/site/<slug>` and `/api/menu/<slug>` through the `PORTAL` binding); Tier A
only changes presentation.

## Generate a site

```
node tools/new-site.mjs <slug> --template
node tools/new-site.mjs <slug> --template --tokens path/to/tokens.json
```

Without `--tokens`, the generator reads `tokens/<slug>.json` at the repo root. It copies the
template worker, the one template stylesheet, the Loaded Nacho credit mark, generates
`public/index.html` from the section partials, and writes `public/assets/tokens.css` from the token
JSON. It adds the site to `tools/sites.config.json` like the default scaffold. There is no design
pass and no per-client CSS.

## Brand tokens — the exact shape

The generator is the only consumer of this shape. Mother Sauce's Website settings panel writes the
same object under `portal_clients.features.website` (and exposes it through a portal API endpoint
when that ships); until then, the generator reads a per-site JSON file with exactly these fields.
All images are public URLs (R2 or `/assets/...`).

```json
{
  "logo": "https://.../logo.webp",
  "palette": { "ink": "#1f2933", "accent": "#c2410c", "paper": "#fbf7f0" },
  "type_pairing": { "heading": "Fraunces", "body": "Inter" },
  "hero_image": "https://.../hero.webp",
  "section_images": {
    "menu": "https://.../menu.webp",
    "hours": "https://.../hours.webp",
    "story": "https://.../story.webp",
    "gallery": ["https://.../1.webp", "https://.../2.webp", "https://.../3.webp"],
    "reviews": "https://.../reviews.webp",
    "loyalty": "https://.../loyalty.webp",
    "order": "https://.../order.webp",
    "careers": "https://.../careers.webp",
    "blog": "https://.../blog.webp",
    "contact": "https://.../contact.webp"
  },
  "tagline": "Short brand line",
  "favicon": "https://.../favicon.png",
  "share_image": "https://.../og.jpg"
}
```

`tools/site-template/tokens.example.json` is a complete example. Validation fails with the missing
field named, so a panel and the generator cannot drift silently.

## Section library

Each file in `sections/` is a partial and carries `data-ln-mod`:

| Partial | Module key(s) |
| --- | --- |
| `hero.html` | `hero` |
| `menu.html` | `menu` |
| `hours-map.html` | `hours` |
| `story.html` | `story` |
| `gallery.html` | `gallery` |
| `reviews.html` | `reviews` |
| `loyalty.html` | `loyalty` |

Reviews render server-side from the payload's `reviews` array (max 6 cards: stars, escaped quote, author, source line).
A source URL is linked only when it is an `https://` URL. When `modules.reviews` is false or `reviews` is empty, the
whole section is removed (no empty shell).

### Loyalty capture popup

The worker renders the loyalty popup only when `modules.loyalty` is true and `loyalty_popup.on` is true. Payload shape:
`{ on, style: 'birthday'|'center'|'corner', heading, body, button, success, show_on_entry, show_on_repeat }`.
`birthday` adds a persistent floating trigger button; `center` and `corner` auto-open per the show rules.
The popup never auto-opens in `?ln_preview=1` or `?ln_test=1` mode, and never shows again after joining.

Signup posts same-origin to `POST /api/loyalty`. The worker validates the body and forwards to Mother Sauce
`POST /api/site-submit/v1/loyalty-member` using the server-side `SITE_SUBMIT_SECRET` and `SITE_SUBMIT_URL` bindings;
the secret never appears in HTML or browser JavaScript. The template worker therefore needs the `SITE_SUBMIT_SECRET`
binding (JSON `{"current":"...","previous":"..."}`), the same secret every ln-sites form uses. The form uses the
site slug from `/api/site` for `location` (a select when the site has more than one location).
| `order-reserve.html` | `ordering`, `reservations` |
| `careers.html` | `applications` |
| `blog.html` | `blog` |
| `contact.html` | `contact` |
| `footer-credit.html` | `footer-credit` |

The worker removes every element whose `data-ln-mod` key is explicitly `false` in the payload's
`modules` map, and leaves it in place otherwise. No deploy is needed to change a flag.

## What stays out of markup

No business fact is typed into the generated HTML or partials: hours, address, phone, email, name,
menu, prices, social links, ordering URL and modules all come from the payload at request time.
The template keeps the three hours markers (`data-ln-hours`, `data-ln-hours-list`,
`script[data-ln-hours-ld]`) and renders the rest server-side through `tools/site-template/worker.js`.
The site therefore shows live hours, address, phone and menu with JavaScript off.

The worker keeps the shared `LN-BRIDGE` block injected by `tools/bridge.mjs`. Run
`node tools/test-site-template.mjs` (in PR pre-checks) for the zero-interaction acceptance list.
