Feast Buffet + Taste of China generator. build.mjs reads worker.tpl.js, images/, icons/inline.json and logos/ (all relative to this folder, so a build runs anywhere: `node build.mjs` here) and writes dist/feast-preview.js and dist/toc-preview.js. The footer credit mark is inlined from logos/ln-mark.png, a copy of the shared Loaded Nacho mark.

## Uploading (previews only)

Two preview workers are served from this folder's output in the business Cloudflare
account: `feast-preview` (`feast-preview.loadednacho-agency.workers.dev`) and
`toc-preview` (`toc-preview.loadednacho-agency.workers.dev`). They are **not** in
`deploy.yml`, so merging here deploys nothing. Both the preview and production uploads
use the business repository secrets `CLOUDFLARE_API_TOKEN` and `CLOUDFLARE_ACCOUNT_ID`.

- `node build.mjs` writes `dist/<brand>.js` and `dist/<brand>.meta.json` (worker name,
  bindings, compatibility date, byte size). The bundle and its metadata are always
  written together; `upload.mjs` refuses to run without the metadata.
- `node upload.mjs <feast-preview|toc-preview> [--dry-run]` uploads that bundle
  through `tools/deploylib.mjs` (Cloudflare API, never wrangler), with the bindings
  from the metadata and the workers.dev subdomain re-enabled. It prints the worker
  name, the returned script id and the byte size.
- The runner has a hard allowlist of the two preview names. `feast-loadednacho` and
  `tasteofchina-loadednacho` — the production workers — are refused, and no
  environment variable can retarget it (`WORKER_NAME` is ignored by design).
- In GitHub: Actions → **upload-feast-toc** → Run workflow, typing
  `upload-previews` in the confirm box. That workflow builds and uploads both brands.

## Uploading (production, by hand)

The two live hosts (`feastbuffetok.com`, `tasteofchinaok.com`) run the production
workers `feast-loadednacho` and `tasteofchina-loadednacho`. Nothing in git deploys
them; the only path is the confirm-gated workflow:

- In GitHub: Actions -> **upload-feast-toc** -> Run workflow, branch `main`, confirm
  word `upload-production`, then type the client (`feast` or `tasteofchina`) and your
  name as operator.
- `node build.mjs` writes two artifacts per client: `dist/<preview>.js` keeps the orange
  "Preview only" banner and its 28px offset, and `dist/<prod-worker>.js` has no `.pv` element and
  `--pvh: 0px`. Only the production artifact is ever uploaded to a live host; `upload-prod.mjs`
  refuses a bundle that still contains `data-pv`.
- The job rebuilds both bundles on that head and calls
  `node upload-prod.mjs <client> --operator "<name>"`. The script refuses a bundle
  whose sha256 does not match its metadata, and a metadata `built_head` that is not
  the checkout's HEAD, so a stale `dist` cannot ship.
- One client per run. Check the live host for exactly one `cloudflareinsights` tag
  in the head afterwards, and report the operator, head and script id.

Rollback: a PUT adds a new version and Cloudflare keeps the previous deployments, so
`GET /accounts/<id>/workers/scripts/<name>/deployments` lists them and
`POST …/deployments` with the previous `versions` puts it back. The simpler undo is a
revert commit plus a re-run of the workflow.
