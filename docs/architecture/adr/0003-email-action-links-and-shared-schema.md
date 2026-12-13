# ADR-0003 — Email action links and shared schema

**Status:** Accepted (email links + schema name) · **Shared-project hosting superseded** · **Date:** 2026-10-27 · **Updated:** 2026-12-11 · **Deciders:** Eswan Holl (owner)  
**Superseded in part by:** [ADR-0005](0005-dedicated-projects.md) (dedicated Supabase project; action paths at root)  
**Linear:** [GST-459](https://linear.app/gekkotech/issue/GST-459/kruispad-payment-request-workflow-app-v1) · [CT-1](https://linear.app/gekkotech/issue/CT-1/kruispad-decouple-to-dedicated-supabase-vercel-projects)

## Context

Approvers and Finance need low-friction action without full login. Spec §2.7 notifications must not embed HTML forms. A dedicated Supabase project would add cost; shared GekkoFlow Supabase already exists.

**2026-12-11:** Owner accepted dedicated Supabase cost ([ADR-0005](0005-dedicated-projects.md)). Schema name **`kruispad`**, email action-token model, magic-link invite-only auth, and SendGrid reuse remain in force. Action URLs move from `/kruispad/action/:token` to `/action/:token` on the standalone host.

## Decision

1. **Schema:** isolate Kruispad in schema **`kruispad`** (PostgREST-exposed). *(Project host: dedicated Kruispad-DB per ADR-0005; previously shared GekkoFlow Supabase.)*
2. **Email action links:** Notification emails contain **links** (not HTML forms) to `/action/:token` (standalone; historically `/kruispad/action/:token`). Tokens are opaque, single-use, expiring; hashes stored in `kruispad.action_tokens`; execute via SECURITY DEFINER RPC with `audit_events.payload.channel = email_link`.
3. **Magic-link auth:** Initiators sign in with Supabase Auth magic link using **`shouldCreateUser: false`** (invite-only). Profile rows are created only when a pending `kruispad.invites` row matches the new Auth user email. *(ADR-0005 also adds Google OAuth with domain allowlist.)*
4. **Email provider:** **Existing SendGrid** already on GekkoFlow / BWS — prefer ADR-0006 names **`SENDGRID_API_KEY__GEKKOTECH`** and **`SENDGRID_FROM__KRUISPAD_NOREPLY`** (dual-read `SENDGRID_FROM__KRUISPAD`, host unsuffixed `SENDGRID_API_KEY` / `SENDGRID_FROM_EMAIL` and legacy `__PROJ_*` / `__ORG*`). Do not create a new SendGrid key. Prefer a verified sender on `kruispadhazeldean.co.za` when available; otherwise **`noreply@gekkoflow.com`**.
5. **Resend:** not used (owner decision 28 Oct 2026 — use existing SendGrid).
6. **Secrets:** Prefer `SUPABASE_*__KRUISPAD` (dual-read `__SHARED` during cutover); reuse SendGrid; keep `APP_BASE_URL__KRUISPAD` and `KRUISPAD_NOTIFY_SECRET__KRUISPAD` (legacy `__PROJ_KRUISPAD` dual-read). See SECRETS_INVENTORY.

## Consequences

- (+) Email action model stays simple; schema name unchanged through the dedicated-project cutover.
- (−) Owner must keep SendGrid From on a verified sender and expose schema `kruispad` on Kruispad-DB.
- (−) Invite + Auth user provisioning is an operator step before first magic link.
