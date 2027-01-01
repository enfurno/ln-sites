# cove
- Cloudflare worker: `catfishcove-preview` (business account c430c37a…)
- Domains: catfishcove.co, cove-preview.loadednacho.com (staging copy: catfishcove-staging)
- Source: /workspace/cf/drafts-next/cove
- Deploy today: manual from the box. Static assets in `public/` are uploaded via the Cloudflare API asset-upload session (tools/mkdeploy2.mjs → up2.mjs → s2 script update), worker settings from tools/sites.config.json. No git/CI deploy: pushing to GitHub does NOT update the live site.
- worker.js = live script downloaded from Cloudflare on 2026-11-04. Secrets (BREVO_API_KEY, TURNSTILE_SECRET etc.) are bindings, not in code.
