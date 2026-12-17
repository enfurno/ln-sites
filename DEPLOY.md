# Deploys

Work on a branch and open a pull request. The PR workflow runs pre-checks only: config paths, `run_worker_first`, the binding list, and the generated upload script. It does not deploy, and it does not receive the Cloudflare token.

Merging to `main` deploys. The push workflow looks at which `sites/<name>/` paths changed. For each changed production site it runs the existing pipeline: pre-checks, refuse if a live binding is missing, upload assets, deploy while keeping every binding and `run_worker_first`, read the settings back, `node tools/smoke.mjs`, and roll back to the previous version if that fails.

Production sites: `loadednacho`, `meiji`, `cove`, `canrocks`, `rexters`.

Never deployed from this workflow: `sites/feast`, `sites/toc`, `sites/feast-toc-src`, `shared/ln-portal`, and the rest of `shared/`.

The workflow does not use `wrangler deploy`.

A merge deploys a site only when files under that `sites/<name>/` directory change. Editing `tools/` alone does not redeploy.

## Merging

Eric authorized this on 2026-11-15: merges to `main` no longer wait for him. When a pull request's checks are green (`precheck` passing) and the PR is mergeable, squash-merge it. Never merge on a red check, and never while checks are still running.

A merge is the deploy. The push run deploys only the sites whose `sites/<name>/` paths changed, using the repo secrets. Report every merge and deploy in Deploys: the PR number and title, the merge commit, the deploy run id, which sites deployed, and the live evidence actually read — the smoke step passing, or a read of the live site showing the change. When only `tools/` changed, say nothing deployed rather than implying a deploy.

If the deploy fails or rolls back, or the live site does not match the merge, that is 🔴 NEEDS YOU.

The Cloudflare token stays in GitHub Actions. No token is needed on a working machine and none should be asked for. Never run `wrangler deploy`, and never change Cloudflare settings, bindings, Workers config or D1 directly.

This workflow applies to `enfurno/ln-sites` only. Mother Sauce merges under the same rule — green and mergeable, squash, no approval — per its own `.clinerules`, and deploys by hand with `node deploy.mjs` on that merge commit.


## Form submissions (portal API)

Client-site form writes go to the business portal over HTTPS: `POST
https://mothersauce.app/api/site-submit/v1/{kind}` with a per-site Bearer secret and a UUID
`Idempotency-Key`. Visits and analytics beacons stay on their existing path. The shared client lives in
`shared/ln-submit/client.js`; `node tools/submit-client.mjs --sync` copies it into the marked site
workers and `--check` (run by precheck) fails if a copy drifts.

Each worker that takes forms needs these bindings before a deploy can work:

| binding | type | value |
| --- | --- | --- |
| `SITE_SUBMIT_SECRET` | Worker secret | that site's portal-issued secret |
| `SITE_SUBMIT_URL` | plain text, optional | defaults to `https://mothersauce.app` |

A merge deploys the workers, so merge only once the portal route is live and each site's secret is set.
An unset secret or a missing route makes the form fail closed with the visitor copy "We couldn’t send your
form right now. Your information has not been submitted. Please try again." and nothing is written to
the personal D1. Old rows stay in the personal databases as the rollback copy; the 15-minute bridge
(`2d64fa30`) stays until every live site has a proven submission read back in the business portal.

## Two deploy targets

The same site code deploys to two Cloudflare accounts, because a Workers route binds only zones
that live in the account that owns the script.

| target | account | serves | worker name |
| --- | --- | --- | --- |
| `personal` (default) | `1dff9fd0…` | every zone that exists today | unchanged, e.g. `meiji-loadednacho` |
| `agency` | `c430c37a…` (business) | **new sites only** | `-agency` suffix, e.g. `meiji-loadednacho-agency` |

Eric's decision on 2026-12-14: **existing sites stay in the personal account, and every new site is
created in the business account.** Nothing moves, and a site joins `agency` only by being listed in
`tools/targets.json`. The default target is untouched by any of this: `node tools/deploylib.mjs
dry-run` and `deploy <site>` behave exactly as before.

```bash
node tools/deploylib.mjs dry-run                     # personal, as always
node tools/deploylib.mjs --target agency dry-run     # the business account
node tools/deploylib.mjs --target agency deploy <site>
```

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
   and a merge deploys to the personal account only.
3. The zone added in the business account, with its records imported and compared (never the
   dashboard auto-scan: it invents proxied address records and drops the `www` alias).
4. The route `<newdomain>/*` created **once**, by hand or by a reviewed script: this pipeline never
   creates routes, exactly as for the personal account.
5. Any binding the site's worker actually uses. A site with no `env.DB` and no `env.PORTAL` needs
   none, and is the only kind that can deploy there today.

## Secrets

Add these repository secrets (Settings → Secrets and variables → Actions):

- `CLOUDFLARE_API_TOKEN` — API token with **Workers Scripts: Edit**, scoped to account `1dff9fd00b30d94667191b97494a1fbe`. Use an expiring token.
- `CLOUDFLARE_ACCOUNT_ID` — `1dff9fd00b30d94667191b97494a1fbe`

The token and account id are read from the environment. They are not stored in the repo.

## Storage admin (`sites/storage-api`)

`sites/storage-api` is not one of the production sites above, so this workflow never deploys it; it is uploaded by hand. Its `/admin` dashboard shows tenant names, phone numbers and payment state, so it is gated by an `ADMIN_TOKEN` secret on the worker:

- No `ADMIN_TOKEN` set: `/admin` answers 503 and shows nothing.
- With it: `/admin` asks for that password, then sets an `HttpOnly; SameSite=Strict` cookie (12 hours). A script can send `Authorization: Bearer <ADMIN_TOKEN>` instead.
- `node sites/storage-api/test-admin.mjs` runs in the PR pre-checks and covers the gate.

## Branch protection

`main` is protected: a pull request is required, admins are included, force pushes and deletions are refused, and the `precheck` check must pass on a branch that is up to date with `main`. That protection — not a person — is the gate, and it is why merging on green is safe: GitHub refuses a merge on a red or missing `precheck`, or from a branch behind `main`.

## Hand uploads (`feast`, `toc`)

These two are built and uploaded by hand from `sites/feast-toc-src`: `node build.mjs` writes `dist/feast-preview.js` and `dist/toc-preview.js`, each in two variants: `dist/<preview>.js` with the preview banner and `dist/<prod-worker>.js` without it (`--pvh: 0px`), and records `sha256` and `built_head` in each matching `.meta.json`. Production uploads go through **Actions -> upload-feast-toc -> Run workflow** with the confirm word `upload-production` plus the client and operator; the job rebuilds on the chosen head and runs `node upload-prod.mjs`, which refuses a stale `dist` (head or hash mismatch). `upload.mjs` stays preview-only. Three things the upload must get right:

- **The worker name is the production one** (`feast-loadednacho`, `tasteofchina-loadednacho`), not the `dist` file name. The generated runner defaults to production; `WORKER_NAME=...` overrides it.
- **Bindings come from `BINDINGS` in `build.mjs`**, not from the dashboard. The upload replaces the worker's bindings with that list, so a binding added in Cloudflare is wiped by the next upload.
- **The file part must be named `worker.js`** (`filename="worker.js"`); otherwise the API answers "No such module: worker.js".

## Keeping the repo in sync with live

Live is the baseline. Before touching a worker, check the repo against what is
actually deployed:

```
CLOUDFLARE_API_TOKEN=... npm run verify:live
```

It compares every `worker_src` in `tools/sites.config.json` plus `toc`, `feast`
and `storage-api` against the live script and exits non-zero on any difference.
Line endings are unified before comparing; everything else must match exactly.

When a site has drifted, pull the live script into the repo rather than
patching from a local copy. `sites/toc`, `sites/feast` and `sites/storage-api`
are not deployed by this workflow, so their repo copy is the only record of
what is running.
