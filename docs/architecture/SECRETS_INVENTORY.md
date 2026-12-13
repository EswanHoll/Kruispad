# Secrets inventory — Kruispad

**Status:** READY_FOR_OPERATOR  
**Product / project:** Kruispad · **Repo:** [EswanHoll/Kruispad](https://github.com/EswanHoll/Kruispad)  
**Linear:** [CT-1](https://linear.app/gekkotech/issue/CT-1/kruispad-decouple-to-dedicated-supabase-vercel-projects) · [GST-565](https://linear.app/gekkotech/issue/GST-565/kruispad-adr-0006-v2-bitwarden-secret-dual-name-fallback) · [GST-459](https://linear.app/gekkotech/issue/GST-459/kruispad-payment-request-workflow-app-v1) · **Date:** 2026-12-11  

> **Names and scopes only. Never paste values into this file, PRs, or agent chat.**  
> Runtime store: **Bitwarden Secrets Manager** ([ADR-0017](https://github.com/EswanHoll/GekkoStack/blob/main/docs/portfolio-architecture/decisions/ADR-0017-bitwarden-secrets-manager-runtime.md)). Naming: [ADR-0006](https://github.com/EswanHoll/GekkoStack/blob/main/docs/portfolio-architecture/decisions/ADR-0006-secret-naming-convention.md) (**2026-12-07** plain scope; dual-read during cutover). **Never GitHub secrets.**  
> **BWS project:** existing GekkoStack Secrets Manager project only.  
> **Host:** dedicated **Vercel project `kruispad`** ([ADR-0005](adr/0005-dedicated-projects.md)).  
> **Supabase:** dedicated **Kruispad-DB** (schema `kruispad`). Prefer `SUPABASE_*__KRUISPAD`; dual-read `__SHARED` during cutover.

## Bootstrap

| Name | Scope | Notes |
|------|-------|-------|
| `BWS_ACCESS_TOKEN` | machine account | Only host bootstrap credential (unsuffixed). Portfolio may also use `BWS_ACCESS_TOKEN__GEKKOTECH` — **not referenced in this repo’s runtime code**. |

## Dedicated Supabase — Kruispad-DB (`__KRUISPAD`; dual-read `__SHARED`)

| # | Secret name (exact) | Scope | Required for | Notes |
|---|---------------------|-------|--------------|-------|
| 1 | `SUPABASE_URL__KRUISPAD` | KRUISPAD | Build / runtime | Kruispad-DB project URL. Dual-read: `SUPABASE_URL__SHARED`, `SUPABASE_URL`, `VITE_SUPABASE_URL`. |
| 2 | `SUPABASE_ANON_KEY__KRUISPAD` | KRUISPAD | Browser | Anon key (RLS). Dual-read: `SUPABASE_ANON_KEY__SHARED`, `SUPABASE_ANON_KEY`. |
| 3 | `SUPABASE_SERVICE_ROLE_KEY__KRUISPAD` | KRUISPAD | Server / migrations / notify / action | **Server only**. Dual-read: `SUPABASE_SERVICE_ROLE_KEY__SHARED`, `SUPABASE_SERVICE_ROLE_KEY`. |
| 4 | `SUPABASE_PROJECT_REF__KRUISPAD` | KRUISPAD | CLI | Project ref (`suifeqwrwfezkavydsez`). Dual-read: `SUPABASE_PROJECT_REF__SHARED`. |
| 5 | `SUPABASE_DB_PASSWORD__KRUISPAD` | KRUISPAD | Migrations | DB password. Dual-read: `SUPABASE_DB_PASSWORD__SHARED`. |

Owner step: expose PostgREST schema **`kruispad`** on Kruispad-DB (Dashboard → Settings → API → Exposed schemas).

Legacy shared-project names (`SUPABASE_*__SHARED`) remain valid only during cutover; delete after every consumer reads `__KRUISPAD`.

## Email — existing SendGrid (reuse; do not mint a new key)

| # | Secret name (exact) | Scope | Required for | Notes |
|---|---------------------|-------|--------------|-------|
| 6 | `SENDGRID_API_KEY__GEKKOTECH` | GEKKOTECH | Email notify | ADR-0006 v2. Dual-read also accepts `SENDGRID_API_KEY__ORG_GEKKOTECH`, `SENDGRID_API_KEY__ORG`, unsuffixed `SENDGRID_API_KEY`. |
| 7 | `SENDGRID_FROM__KRUISPAD_NOREPLY` | KRUISPAD | Email notify | ADR-0006 v2 noreply name (Shield Bot rename target). Dual-read also accepts `SENDGRID_FROM__KRUISPAD`, `SENDGRID_FROM__PROJ_KRUISPAD`, host `SENDGRID_FROM_EMAIL` / `SENDGRID_FROM`. Prefer a verified sender on `kruispadhazeldean.co.za` when available; otherwise verified `noreply@gekkoflow.com`. |

## Kruispad app (`__KRUISPAD`; legacy `__PROJ_KRUISPAD`)

| # | Secret name (exact) | Scope | Required for | Notes |
|---|---------------------|-------|--------------|-------|
| 8 | `APP_BASE_URL__KRUISPAD` | KRUISPAD | Email + magic-link redirects | Production `https://app.kruispadhazeldean.co.za`. Dual-read: `APP_BASE_URL__PROJ_KRUISPAD`, `APP_BASE_URL`, `VITE_APP_BASE_URL`. |
| 9 | `KRUISPAD_NOTIFY_SECRET__KRUISPAD` | KRUISPAD | POST `/api/notify` | Shared secret for server→notify; browser uses Bearer JWT. Dual-read: `KRUISPAD_NOTIFY_SECRET__PROJ_KRUISPAD`, `KRUISPAD_NOTIFY_SECRET`. |
| 10 | `CRON_SECRET` | host / Vercel | GET/POST `/api/cron/reminders` | Vercel Cron Bearer secret (Hobby daily). Dual-read: `CRON_SECRET__KRUISPAD`. **Owner step:** set in Vercel + Bitwarden. |
| 11 | `VITE_SUPABASE_URL` | host sync | Frontend build | Synced from `SUPABASE_URL__KRUISPAD` into the `kruispad` Vercel project |
| 12 | `VITE_SUPABASE_ANON_KEY` | host sync | Frontend build | Synced from `SUPABASE_ANON_KEY__KRUISPAD` |

**Removed:** `VERCEL_PROJECT_ID__PROJ_KRUISPAD`, `RESEND_API_KEY__PROJ_KRUISPAD`, `RESEND_FROM__PROJ_KRUISPAD`.

**Not referenced in this repo (portfolio shared keys — no code/docs sync here):** `CLOUDFLARE_ACCOUNT_ID__GEKKOTECH`, `LINEAR_API_KEY__GEKKOTECH`, `GITHUB_PAT__GEKKOTECH`, `BWS_ACCESS_TOKEN__GEKKOTECH`.

## Dual-read cutover ([ADR-0006](https://github.com/EswanHoll/GekkoStack/blob/main/docs/portfolio-architecture/decisions/ADR-0006-secret-naming-convention.md))

Runtime resolvers (`api/_env.ts`, `api/_supabaseAdmin.ts`) try **canonical first**, then grandfathered aliases, then older unsuffixed host names. `scripts/check_secrets.sh` reports `SET` / `SET (legacy)` / `MISSING` — never values. Delete old Bitwarden keys only after every consumer reads the new name.

## Presence checklist

| Secret name | Verdict (`SET` / `SET (legacy)` / `MISSING`) |
|-------------|---------------------------------------------|
| `SUPABASE_URL__KRUISPAD` | |
| `SUPABASE_ANON_KEY__KRUISPAD` | |
| `SUPABASE_SERVICE_ROLE_KEY__KRUISPAD` | |
| `SUPABASE_PROJECT_REF__KRUISPAD` | |
| `SUPABASE_DB_PASSWORD__KRUISPAD` | |
| `SENDGRID_API_KEY__GEKKOTECH` | |
| `SENDGRID_FROM__KRUISPAD_NOREPLY` | |
| `SENDGRID_FROM__KRUISPAD` | (legacy dual-read during rename) |
| `APP_BASE_URL__KRUISPAD` | |
| `KRUISPAD_NOTIFY_SECRET__KRUISPAD` | |
| `CRON_SECRET` | |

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
| 2026-12-11 | Cursor agent | ADR-0005: dedicated Kruispad-DB + Vercel `kruispad`; add `SUPABASE_*__KRUISPAD`; dual-read `__SHARED` ([CT-1](https://linear.app/gekkotech/issue/CT-1/kruispad-decouple-to-dedicated-supabase-vercel-projects)) |
