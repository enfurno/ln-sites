# Deploys

Work on a branch and open a pull request. The PR workflow runs pre-checks only: config paths, `run_worker_first`, the binding list, and the generated upload script. It does not deploy, and it does not receive the Cloudflare token.

Merging to `main` deploys. The push workflow looks at which `sites/<name>/` paths changed. For each changed production site it runs the existing pipeline: pre-checks, refuse if a live binding is missing, upload assets, deploy while keeping every binding and `run_worker_first`, read the settings back, `node tools/smoke.mjs`, and roll back to the previous version if that fails.

Production sites: `loadednacho`, `meiji`, `cove`, `canrocks`, `rexters`. The first four are live
client sites on the business Cloudflare account `c430c37a…` and deploy from this workflow by
default; `rexters` is still on the personal account `1dff9fd0…` and is not deployed by Actions
(see Deploy targets).

Never deployed from this workflow: `sites/feast`, `sites/toc`, `sites/feast-toc-src`, `shared/ln-portal`, and the rest of `shared/`.

The workflow does not use `wrangler deploy`.

A merge deploys a site only when files under that `sites/<name>/` directory change. Editing `tools/` alone does not redeploy.

## Merging

Eric authorized this on 2026-11-15: merges to `main` no longer wait for him. When a pull request's checks are green (`precheck` passing) and the PR is mergeable, squash-merge it. Never merge on a red check, and never while checks are still running.

A merge is the deploy. The push run deploys only the sites whose `sites/<name>/` paths changed, using the repo secrets. Report every merge and deploy in Deploys: the PR number and title, the merge commit, the deploy run id, which sites deployed, and the live evidence actually read — the smoke step passing, or a read of the live site showing the change. When only `tools/` changed, say nothing deployed rather than implying a deploy.

If the deploy fails or rolls back, or the live site does not match the merge, that is 🔴 NEEDS YOU.

The Cloudflare token stays in GitHub Actions. No token is needed on a working machine and none should be asked for. Never run `wrangler deploy`, and never change Cloudflare settings, bindings, Workers config or D1 directly.

This workflow applies to `enfurno/ln-sites` only. Mother Sauce merges under the same rule — green and mergeable, squash, no approval — per its own `.clinerules`, and deploys by hand with `node deploy.mjs` on that merge commit.


## Deploy targets

The same site code can deploy to more than one Cloudflare account, because a Workers route binds
only zones that live in the account that owns the script.

| target | account | serves | worker name |
| --- | --- | --- | --- |
| `business` (default) | `c430c37a…` | the four live client sites: `loadednacho`, `meiji`, `cove`, `canrocks` | unchanged, e.g. `meiji-loadednacho` |
| `personal` | `1dff9fd0…` | `rexters` only (domain pending; not wired to Actions) | unchanged, e.g. `rexters-preview` |
| `agency` | `c430c37a…` (business) | **new sites only** | `-agency` suffix, e.g. `meiji-loadednacho-agency` |

History: on 2026-12-14 Eric decided existing sites stayed in the personal account and new sites
were born in business. On 2026-12-30 and 2027-01-01 the client zones and their live workers moved
to business `c430c37a5bc0fd4e33716cfb20cc8bd7`. Since 2027-01-01 **business is the default
production target**: `node tools/deploylib.mjs dry-run` and `deploy <site>` act on business, and
`deploy.yml` uses the business repository secrets. The old personal account still holds
`rexters-preview` (its worker was not copied to business) plus old preview/portal scripts; the
personal token is never in the workflow, so a `sites/rexters` change is reported as not deployed
and must be done by hand with a personal token if it should ship.

```bash
node tools/deploylib.mjs dry-run                           # business, the default
node tools/deploylib.mjs --target personal dry-run         # old account (rexters, previews)
node tools/deploylib.mjs --target agency dry-run           # agency new-site target
node tools/deploylib.mjs --target personal deploy rexters  # by hand, personal env vars
```

The live client-site workers are API-only after the portal cutover: they use `ASSETS`,
`SITE_SUBMIT_SECRET`, Turnstile/Brevo bindings and the plain-text notify values, and carry no
`DB`, `PORTAL` or `RESUMES` bindings. `tools/sites.config.json` lists exactly those bindings, and
a deploy refuses if one is missing live. Every deploy keeps all live bindings, including every
`secret_text` binding through `keep_bindings:['secret_text']`.

The agency target refuses a site for two reasons, both on purpose:

1. The site is not in `sites[]` in `tools/targets.json`.
2. The site's config needs a binding that does not exist in that account yet. Today that is
   `d1:DB`, `service:PORTAL` and `r2_bucket:RESUMES`: `ln-portal` and `loadednacho-leads` live in
   the personal account, and a service binding cannot cross accounts. A deploy that silently
   dropped them would serve pages whose forms and hours calls fail, which is worse than not
   deploying. Eric's answer on 2026-12-14 is **asset-only for now**: new sites carry no DB and no
   R2, and duplicating `ln-portal` plus a D1 in the business account is deferred, not scheduled.
   The agency token has no D1 Edit and no R2 Edit either, so those bindings could not be created
   there even if the decision changed.

A site whose first deploy has no live script yet is created from its config, not from a dashboard
copy: `d1` bindings need `database_id`, `r2_bucket` needs `bucket_name`, `plain_text` needs `text`,
and a `secret_text` binding is refused because secrets are set after the script exists.

### Reading an agency run

Two things about its colour, so nobody misreads it later:

- A **skipped** `deploy-agency` run on a push to `main` is expected, not a fault. The job runs only
  when the repository variable `AGENCY_DEPLOY` is `on`; grey is by design.
- Its **green** means the upload was accepted, nothing more. The target sets `skip_live_checks`
  because a new site's domain may not answer yet, so freshness and smoke cannot run. The proof for
  the first agency site is a live read on the new domain with the version id and the rollback
  recorded, exactly as sighaus.com needed one after its runs went green with nothing live.

### What the second target needs before a new site can go live there

1. `CLOUDFLARE_AGENCY_TOKEN` and `CLOUDFLARE_AGENCY_ACCOUNT_ID` as repository secrets. The token is
   scoped to the business account: Zone Read, DNS Edit, Workers Scripts Edit, Workers Routes Edit,
   Account Settings Read.
2. The repository variable `AGENCY_DEPLOY` set to `on`. Until then the agency workflow is skipped
   and a merge only deploys through `deploy.yml` (the business default target).
3. The zone added in the business account, with its records imported and compared (never the
   dashboard auto-scan: it invents proxied address records and drops the `www` alias).
4. The route `<newdomain>/*` created **once**, by hand or by a reviewed script: this pipeline never
   creates routes, exactly as for the personal account.
5. Any binding the site's worker actually uses. A site with no `env.DB` and no `env.PORTAL` needs
   none, and is the only kind that can deploy there today.

## Secrets

Add these repository secrets (Settings → Secrets and variables → Actions):

- `CLOUDFLARE_API_TOKEN` — business-account API token with **Workers Scripts: Edit**, scoped to account `c430c37a5bc0fd4e33716cfb20cc8bd7`. Use an expiring token.
- `CLOUDFLARE_ACCOUNT_ID` — `c430c37a5bc0fd4e33716cfb20cc8bd7`

These two are the only Cloudflare secrets `deploy.yml` and `upload-feast-toc.yml` read. The
personal account token stays out of Actions; deploying `rexters` by hand uses
`CLOUDFLARE_PERSONAL_API_TOKEN` and `CLOUDFLARE_PERSONAL_ACCOUNT_ID`. Tokens and account ids are
read from the environment and are not stored in the repo.

## Legacy loyalty popup (`shared/ln-popup/worker.js`)

The legacy site workers (`meiji`, `cove`, `canrocks`, `loadednacho`, and the Feast/Taste
template) carry the shared loyalty popup module between `LN-POPUP:START` / `LN-POPUP:END`
markers. Do not edit the block by hand: edit `shared/ln-popup/worker.js`, then run
`node tools/popup.mjs --sync` (`node tools/popup.mjs --check` runs in PR pre-checks).

- Server-side: reads `loyalty_popup` and `modules.loyalty` from the public `/api/site/<slug>`
  payload (60s cache). When both are on, HTML responses get the popup CSS, markup and
  `<script src="/ln-popup.js?v=1" defer></script>`; when either is off or the payload is
  unreachable, the response is served byte-for-byte unchanged.
- Routes: `GET /ln-popup.js` serves the popup client only while the popup is on (404
  otherwise); `POST /api/loyalty` validates the form and forwards `loyalty-member` through
  the shared submit client with `SITE_SUBMIT_SECRET` server-side.
- No static page in `sites/<client>/public/` is changed; the popup is added at the worker.
- Feast and Taste of China use the same module in `sites/feast-toc-src/worker.tpl.js` and
  show the popup once Mother Sauce publishes their `/api/site/<slug>` payload.

## Storage admin (`sites/storage-api`)

`sites/storage-api` is not one of the production sites above, so this workflow never deploys it; it is uploaded by hand. Its `/admin` dashboard shows tenant names, phone numbers and payment state, so it is gated by an `ADMIN_TOKEN` secret on the worker:

- No `ADMIN_TOKEN` set: `/admin` answers 503 and shows nothing.
- With it: `/admin` asks for that password, then sets an `HttpOnly; SameSite=Strict` cookie (12 hours). A script can send `Authorization: Bearer <ADMIN_TOKEN>` instead.
- `node sites/storage-api/test-admin.mjs` runs in the PR pre-checks and covers the gate.

## Branch protection

`main` is protected: a pull request is required, admins are included, force pushes and deletions are refused, and the `precheck` check must pass on a branch that is up to date with `main`. That protection — not a person — is the gate, and it is why merging on green is safe: GitHub refuses a merge on a red or missing `precheck`, or from a branch behind `main`.

## Hand uploads (`feast`, `toc`)

These two are built and uploaded from `sites/feast-toc-src` to the **business** account, which
serves both the live hosts and the previews. `node build.mjs` writes `dist/feast-preview.js`,
`dist/toc-preview.js`, `dist/feast-loadednacho.js` and `dist/tasteofchina-loadednacho.js`: each
client gets a preview variant with the preview banner and a production variant without it
(`--pvh: 0px`), and each matching `.meta.json` records `sha256`, `built_head` and bindings.
Preview uploads go through **Actions -> upload-feast-toc -> Run workflow** with the confirm word
`upload-previews` (`node upload.mjs <feast-preview|toc-preview>`); the previews live in the
business account at `feast-preview.loadednacho-agency.workers.dev` and
`toc-preview.loadednacho-agency.workers.dev` and are created on the first upload. Production
uploads go through the same workflow with the confirm word `upload-production` plus the client and
operator; the job rebuilds on the chosen head and runs `node upload-prod.mjs`, which refuses a
stale `dist` (head or hash mismatch) and refuses any account id other than business. Both scripts
read the business repository secrets `CLOUDFLARE_API_TOKEN` and `CLOUDFLARE_ACCOUNT_ID`. Three
things the upload must get right:

- **The worker name is the production one** (`feast-loadednacho`, `tasteofchina-loadednacho`), not the `dist` file name. The generated runner defaults to production; `WORKER_NAME=...` overrides it.
- **Bindings are empty in `BINDINGS` in `build.mjs`** (the bundles are API-only; the old personal D1/`PORTAL` entries were removed). The upload replaces the worker's non-secret bindings with that list and sends `keep_bindings:['secret_text']`, so secrets such as `SITE_SUBMIT_SECRET` survive; `upload-prod.mjs` refuses to report success unless `secret_text:SITE_SUBMIT_SECRET` is still live.
- **The file part must be named `worker.js`** (`filename="worker.js"`); otherwise the API answers "No such module: worker.js".

## Keeping the repo in sync with live

Live is the baseline. Before touching a worker, check the repo against what is
actually deployed:

```
CLOUDFLARE_API_TOKEN=... npm run verify:live
```

It reads the business account by default and compares the sites scoped to it in
`tools/targets.json` (`loadednacho`, `meiji`, `cove`, `canrocks`) plus `toc`, `feast`
against the live script, and exits non-zero on any difference. Set
`CLOUDFLARE_ACCOUNT_ID=1dff9fd00b30d94667191b97494a1fbe` to check the personal-account
scripts (`rexters`, `cove-staging`, `storage-api` and the old personal copies). Line
endings are unified before comparing; everything else must match exactly.

When a site has drifted, pull the live script into the repo rather than
patching from a local copy. `sites/toc`, `sites/feast` and `sites/storage-api`
are not deployed by this workflow, so their repo copy is the only record of
what is running.
