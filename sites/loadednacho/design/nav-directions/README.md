# Loaded Nacho nav directions

Render-only exploration for the four desktop text links (`Services`, `Work`, `Process`, `About`). No production `style.css` change, no PR, no deploy.

## Variants

- **A — one restrained accent.** Cream at rest. Hover: cream + a single full orange rule. `Work` active: orange text + the same rule. No glow, no per-link accent colours.
- **B — no colour signal.** Ink stays ink. Hover: 55% 1px ink rule at 400. `Work` active: 800 weight, full 2px rule, 5px ink dot.
- **C — editorial top rail.** Text stays ink. Hover: a 12% orange tick above the word. `Work` active: the full 3px orange top rail.

## Renders

`renders/` has the 36 individual frames: each variant × 1280/390 × dark/light × rest/hover/Work-active at 1280×900 / 390×812. The three contact sheets are the review paths:

- `renders/nav-variant-a-contact-sheet.png`
- `renders/nav-variant-b-contact-sheet.png`
- `renders/nav-variant-c-contact-sheet.png`

At 390 the nav is the open mobile menu, because the text links are not in the closed header.

## Measured

- Header height: **68.78px** for all three at 1280.
- Header buttons: **x 798.94, y 14.39, 176.53×40px** unchanged across variants.
- Rest text: A/B/C all use the same muted ink: **9.96:1 light**, **11.85:1 dark** against the page background.
- Variant A active orange: **4.58:1 light**, **8.03:1 dark**.
- B/C active ink: **16.93:1 light**, **17.65:1 dark**.
- Hover states never go below the active contrast; no text-shadow is present in any state.

## Reproduce

From the repo root, serve it and open the preview:

```sh
python3 -m http.server 8000
# http://127.0.0.1:8000/sites/loadednacho/design/nav-directions/preview.html?variant=a&theme=dark&state=work
```

`state` is `rest`, `hover` or `work`. Hover is pointer-fine only in `variants.css`; `state=hover` uses the `.is-hover` render hook because a headless touch/phone frame has no real hover.
