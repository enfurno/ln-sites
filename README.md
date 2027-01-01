# ln-sites — Loaded Nacho websites
| Site | Folder | Worker | Live URL |
|---|---|---|---|
| Loaded Nacho marketing (support/security/privacy/terms) | sites/loadednacho | loadednacho-preview | https://loadednacho.com |
| Meiji | sites/meiji | meiji-loadednacho | https://meijiok.com, meiji.loadednacho.com |
| Catfish Cove | sites/cove | catfishcove-preview | https://catfishcove.co |
| CanRocks | sites/canrocks | canrocks-loadednacho | https://canrocks.loadednacho.com |
| Feast Buffet (draft) | sites/feast | feast-preview | feast-preview.loadednacho-agency.workers.dev |
| Taste of China (draft) | sites/toc | toc-preview | toc-preview.loadednacho-agency.workers.dev |
| Feast/ToC generator | sites/feast-toc-src | — | — |
| Rexter's Self Storage (preview) | sites/rexters | rexters-preview | rexters-preview.loadednacho.workers.dev |
| Shared workers | shared/ (ln-portal, ln-media, short-redirect) | | |
| Deploy tooling | tools/ | | |

All sites are Cloudflare Workers with static assets. Production deploys for Loaded Nacho, Meiji, Catfish Cove and CanRocks run from GitHub Actions after a merge to `main`, into the business Cloudflare account `c430c37a…`. Rexter's preview is still on the personal account and is not deployed by Actions. See [DEPLOY.md](DEPLOY.md). That pipeline calls the Cloudflare API directly and does not use `wrangler deploy`. `sites/feast`, `sites/toc`, `sites/feast-toc-src`, and `shared/` are not deployed from git.

## Outside the deploy pipeline

**Uptown Jerky is a client-managed Wix site.** It is not in this repo or the deploy pipeline. The client edits its hours and business facts in Wix; we do not carry them, and it must not be converted to the bridge. Rexter's Self Storage (`sites/rexters`) is our own storage platform, preview only and built from `facilities/rexters.json`; it joined the pipeline on 2026-11-26 (it used to be a hand upload of a single-file worker), and `rexters.com` is a different site that we do not run. The complete exception list lives in `_exceptions` in `tools/sites.config.json`.
