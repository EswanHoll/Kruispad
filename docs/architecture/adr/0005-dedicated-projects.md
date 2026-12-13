# ADR-0005 — Dedicated Supabase and Vercel projects

**Status:** Accepted · **Date:** 2026-12-11 · **Deciders:** Eswan Holl (owner)  
**Supersedes:** Hosting and shared-schema portions of [ADR-0001](0001-stack-and-host.md) and [ADR-0003](0003-email-action-links-and-shared-schema.md)  
**Linear:** [CT-1](https://linear.app/gekkotech/issue/CT-1/kruispad-decouple-to-dedicated-supabase-vercel-projects)

## Context

Kruispad currently runs mounted at `/kruispad/` inside the GekkoFlow Vercel project and uses the shared GekkoFlow Supabase (schema `kruispad`). This couples deploys and forces a GekkoFlow rebuild for every Kruispad change. A dedicated pair of projects under the existing GekkoTech orgs removes that coupling while adding only the Micro compute cost on Supabase.

Owner decisions from Grill session (2026-12-11):
- Separate Supabase project inside GekkoTech Pro org (Micro instance, ~$10/mo).
- Separate Vercel project `kruispad` inside existing GekkoTech team ($0 fixed cost).
- Production domain `https://app.kruispadhazeldean.co.za`.
- Style to match the existing Kruispad Hazeldean website.
- Migrate data then clean the old schema out of GekkoFlow-DB.
- Auth: email + password, magic link, Google OAuth (restricted to `@kruispadhazeldean.co.za` and `@gekkotech.co.za`), forgot-password, admin invite, and self-registration with admin approval (`requestor` default; pending = onboarding landing only), plus email action tokens for approvers/finance/admin.
- Standalone for now; GekkoFlow hub link deferred.
- Keep the `kruispad` schema in the new project.

## Decision

1. **Host:** New Vercel project named `kruispad` under the GekkoTech team. SPA at root; APIs at `/api/*`. Domain `app.kruispadhazeldean.co.za` (CNAME controlled by operator).
2. **Data plane:** New dedicated Supabase project (Micro) inside the GekkoTech Pro org. Schema remains `kruispad`. Migrate existing data from the shared project; after verification drop the old `kruispad` schema and related Storage from GekkoFlow-DB.
3. **Secrets:** New `SUPABASE_*__KRUISPAD` rows in the existing GekkoStack BWS project (URL, anon, service role, project ref, DB password). Dual-read old `__SHARED` names during cutover. Reuse `SENDGRID_API_KEY__GEKKOTECH`; prefer a verified from-address on the church domain.
4. **Auth:**
   - Sign-in: email + password, magic link (`shouldCreateUser: false`), and Google OAuth (domain-restricted to `@kruispadhazeldean.co.za` + `@gekkotech.co.za`); `/forgot-password` for recovery.
   - Provisioning: admin auto-invite (`POST /api/admin/invite` → Auth user + set-password email) and self-registration with admin approval (default role `requestor`; `viewer` retired).
   - Approvers / finance / admin: continue single-use email action tokens for workflow actions.
5. **Branding:** Match visual identity (colors, logo, typography) of https://kruispadhazeldean.co.za.
6. **Hub:** No GekkoFlow link in this release. Future integration is optional and non-blocking.
7. **ADR:** This record supersedes the mount / shared-project decisions. Workflow behaviour, state machine, and file-storage rules remain unchanged.

**Google OAuth GCP (CT-19):** Option 1 approved — Workspace user `gekkotech@kruispadhazeldean.co.za`, External/Production OAuth client, basic scopes `openid` / `email` / `profile`; client id/secret in Bitwarden SM `GekkoStack` (never GitHub).

## Consequences

- (+) Independent deploys; no more GekkoFlow rebuilds for Kruispad changes.
- (+) Clear cost boundary (~$10/mo Supabase Micro; Vercel usage only).
- (+) Cleaner separation while still under GekkoTech orgs.
- (−) One-time migration and DNS work.
- (−) Must maintain dual-read secrets during cutover and verify data integrity before dropping the old schema.

## Related

- [ADR-0001](0001-stack-and-host.md) (hosting / shared-project **superseded**)
- [ADR-0003](0003-email-action-links-and-shared-schema.md) (shared-project portion **superseded**; schema name + email links remain)
- [SECRETS_INVENTORY.md](../SECRETS_INVENTORY.md) (`SUPABASE_*__KRUISPAD`)
- [ARCHITECTURE.md](../ARCHITECTURE.md)
- [GEKKOFLOW_HOSTING.md](../GEKKOFLOW_HOSTING.md) (historical mount contract)
- Plan: [2026-12-11-decouple.md](../../plans/2026-12-11-decouple.md)
