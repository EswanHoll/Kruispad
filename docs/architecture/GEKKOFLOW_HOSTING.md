# GekkoFlow hosting contract — Kruispad (historical)

**Status:** Superseded · **Date:** 2026-10-28 · **Updated:** 2026-12-11 · **Linear:** [GST-459](https://linear.app/gekkotech/issue/GST-459/kruispad-payment-request-workflow-app-v1)  
**Decision:** [ADR-0001](adr/0001-stack-and-host.md)  
**Superseded by:** [ADR-0005](adr/0005-dedicated-projects.md) — dedicated Vercel project `kruispad` + Supabase `Kruispad-DB`, SPA at root.

This document records the **former** mount contract. Do not use it for new deploys. Current architecture: [ARCHITECTURE.md](ARCHITECTURE.md).

## URL map (historical)

| Surface | Path |
|---------|------|
| SPA | `https://gekkoflow.com/kruispad/` |
| Notify API | `POST /api/kruispad/notify` |
| Action API | `GET|POST /api/kruispad/action` |
| Email / magic-link base | `APP_BASE_URL__KRUISPAD` = `https://gekkoflow.com/kruispad` (legacy: `APP_BASE_URL__PROJ_KRUISPAD`) |

Deep links (relative to basename `/kruispad`): `/`, `/requests/new`, `/requests/:id`, `/my-requests`, `/queues/*`, `/login`, `/action/:token`.

## Prepare mount (this repo) — deprecated

```bash
pnpm install
pnpm run prepare:gekkoflow-mount
```

Writes `mount/`:

- `mount/public/kruispad/**` — Vite build (`base: /kruispad/`)
- `mount/api/kruispad/notify.js` · `action.js` — esbuild bundles of `api/*.ts`

## GekkoFlow integration (host repo) — historical

1. **Rewrites** (before SPA catch-all): `/kruispad` and `/kruispad/*` → `/kruispad/index.html`. Serverless files under `api/kruispad/` win over the GekkoFlow `/api` catch-all via filesystem routing.
2. **Build:** `scripts/mount-kruispad.mjs` copies from `KRUISPAD_MOUNT` (or sibling `../Kruispad/mount`) into `dist/public/kruispad` and `api/kruispad`.
3. **Hub:** Finance L2 item **Kruispad** → full-page navigation to `/kruispad/` (not wouter in-app routing).
4. **Env on GekkoFlow Vercel:** hydrate from BWS — previously `SUPABASE_*__SHARED`, SendGrid, `APP_BASE_URL__KRUISPAD`, `KRUISPAD_NOTIFY_SECRET__KRUISPAD`, plus `VITE_SUPABASE_*`.

## Current local / deploy

```bash
pnpm dev                    # http://localhost:5173/
pnpm build                  # dist/ for dedicated Vercel project kruispad
```
