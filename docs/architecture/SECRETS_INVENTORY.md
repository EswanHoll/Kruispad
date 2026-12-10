# Secrets inventory — Kruispad

**Status:** READY_FOR_OPERATOR  
**Product / project:** Kruispad · **Repo:** [EswanHoll/Kruispad](https://github.com/EswanHoll/Kruispad)  
**Linear:** [GST-565](https://linear.app/gekkotech/issue/GST-565/kruispad-adr-0006-v2-bitwarden-secret-dual-name-fallback) · [GST-459](https://linear.app/gekkotech/issue/GST-459/kruispad-payment-request-workflow-app-v1) · **Date:** 2026-12-10  

> **Names and scopes only. Never paste values into this file, PRs, or agent chat.**  
> Runtime store: **Bitwarden Secrets Manager** ([ADR-0017](https://github.com/EswanHoll/GekkoStack/blob/main/docs/portfolio-architecture/decisions/ADR-0017-bitwarden-secrets-manager-runtime.md)). Naming: [ADR-0006](https://github.com/EswanHoll/GekkoStack/blob/main/docs/portfolio-architecture/decisions/ADR-0006-secret-naming-convention.md) (**2026-12-07** plain scope; dual-read during cutover). **Never GitHub secrets.**  
> **BWS project:** existing GekkoStack Secrets Manager project only.  
> **Host:** existing **GekkoFlow** Vercel project — no Kruispad Vercel project ([ADR-0001](adr/0001-stack-and-host.md)).  
> **Supabase:** reuse the **existing shared** project — schema `kruispad` ([ADR-0003](adr/0003-email-action-links-and-shared-schema.md)). Do **not** create a new Supabase project.

## Bootstrap

| Name | Scope | Notes |
|------|-------|-------|
| `BWS_ACCESS_TOKEN` | machine account | Only host bootstrap credential (unsuffixed). Portfolio may also use `BWS_ACCESS_TOKEN__GEKKOTECH` — **not referenced in this repo’s runtime code**. |

## Shared Supabase (reuse — do not duplicate)

| # | Secret name (exact) | Scope | Required for | Notes |
|---|---------------------|-------|--------------|-------|
| 1 | `SUPABASE_URL__SHARED` | SHARED | Build / runtime | Existing project URL |
| 2 | `SUPABASE_ANON_KEY__SHARED` | SHARED | Browser | Anon key (RLS) |
| 3 | `SUPABASE_SERVICE_ROLE_KEY__SHARED` | SHARED | Server / migrations / notify / action | **Server only** |
| 4 | `SUPABASE_PROJECT_REF__SHARED` | SHARED | CLI | Existing project ref |
| 5 | `SUPABASE_DB_PASSWORD__SHARED` | SHARED | Migrations | Existing DB password |

Owner step: expose PostgREST schema **`kruispad`** on this project (Dashboard → Settings → API → Exposed schemas).

## Email — existing SendGrid (reuse; do not mint a new key)

| # | Secret name (exact) | Scope | Required for | Notes |
|---|---------------------|-------|--------------|-------|
| 6 | `SENDGRID_API_KEY__GEKKOTECH` | GEKKOTECH | Email notify | ADR-0006 v2. Dual-read also accepts `SENDGRID_API_KEY__ORG_GEKKOTECH`, `SENDGRID_API_KEY__ORG`, unsuffixed `SENDGRID_API_KEY` (GekkoFlow host). |
| 7 | `SENDGRID_FROM__KRUISPAD` | KRUISPAD | Email notify | ADR-0006 v2. Dual-read also accepts `SENDGRID_FROM__PROJ_KRUISPAD`, host `SENDGRID_FROM_EMAIL` / `SENDGRID_FROM`. Prefer **`noreply@gekkoflow.com`** (verified). |

## Kruispad-only (`__KRUISPAD`; legacy `__PROJ_KRUISPAD`)

| # | Secret name (exact) | Scope | Required for | Notes |
|---|---------------------|-------|--------------|-------|
| 8 | `APP_BASE_URL__KRUISPAD` | KRUISPAD | Email + magic-link redirects | Production mount, e.g. `https://gekkoflow.com/kruispad`. Dual-read: `APP_BASE_URL__PROJ_KRUISPAD`, `APP_BASE_URL`, `VITE_APP_BASE_URL`. |
| 9 | `KRUISPAD_NOTIFY_SECRET__KRUISPAD` | KRUISPAD | POST `/api/kruispad/notify` | Shared secret for server→notify; browser uses Bearer JWT. Dual-read: `KRUISPAD_NOTIFY_SECRET__PROJ_KRUISPAD`, `KRUISPAD_NOTIFY_SECRET`. |
| 10 | `VITE_SUPABASE_URL` | host sync | Frontend build | Synced from `SUPABASE_URL__SHARED` into GekkoFlow / mount build |
| 11 | `VITE_SUPABASE_ANON_KEY` | host sync | Frontend build | Synced from `SUPABASE_ANON_KEY__SHARED` |

**Removed:** `VERCEL_PROJECT_ID__PROJ_KRUISPAD`, `RESEND_API_KEY__PROJ_KRUISPAD`, `RESEND_FROM__PROJ_KRUISPAD`.

**Not referenced in this repo (portfolio shared keys — no code/docs sync here):** `CLOUDFLARE_ACCOUNT_ID__GEKKOTECH`, `LINEAR_API_KEY__GEKKOTECH`, `GITHUB_PAT__GEKKOTECH`, `BWS_ACCESS_TOKEN__GEKKOTECH`.

## Dual-read cutover ([ADR-0006](https://github.com/EswanHoll/GekkoStack/blob/main/docs/portfolio-architecture/decisions/ADR-0006-secret-naming-convention.md))

Runtime resolvers (`api/_env.ts`) try **canonical first**, then grandfathered aliases, then older unsuffixed host names. `scripts/check_secrets.sh` reports `SET` / `SET (legacy)` / `MISSING` — never values. Delete old Bitwarden keys only after every consumer reads the new name.

## Presence checklist

| Secret name | Verdict (`SET` / `SET (legacy)` / `MISSING`) |
|-------------|---------------------------------------------|
| `SUPABASE_URL__SHARED` | |
| `SUPABASE_ANON_KEY__SHARED` | |
| `SUPABASE_SERVICE_ROLE_KEY__SHARED` | |
| `SUPABASE_PROJECT_REF__SHARED` | |
| `SUPABASE_DB_PASSWORD__SHARED` | |
| `SENDGRID_API_KEY__GEKKOTECH` | |
| `SENDGRID_FROM__KRUISPAD` | |
| `APP_BASE_URL__KRUISPAD` | |
| `KRUISPAD_NOTIFY_SECRET__KRUISPAD` | |

## Status log

| When | Who | Note |
|------|-----|------|
| 2026-10-27 | Cursor agent | Inventory drafted |
| 2026-10-27 | Cursor agent | Cost decision: shared Supabase + `kruispad` schema |
| 2026-10-27 | Cursor agent | Email provider briefly Resend |
| 2026-10-28 | Cursor agent | Host: GekkoFlow Vercel only |
| 2026-10-28 | Eswan / agent | Email: **existing SendGrid** (`SENDGRID_API_KEY` + `SENDGRID_FROM_EMAIL`); drop Resend |
| | | Operator ensures `SENDGRID_FROM_EMAIL=noreply@gekkoflow.com` (or other verified) on GekkoFlow Vercel |
| 2026-12-10 | Cursor agent | ADR-0006 v2: canonical `__KRUISPAD` / `__GEKKOTECH` with dual-read of `__PROJ_*` / `__ORG*` / unsuffixed ([GST-565](https://linear.app/gekkotech/issue/GST-565/kruispad-adr-0006-v2-bitwarden-secret-dual-name-fallback)) |
