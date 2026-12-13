# ARCHITECTURE — Kruispad Payment Request Workflow

**Status:** Accepted · **Date:** 2026-10-28 · **Updated:** 2026-12-11 · **Linear:** [CT-1](https://linear.app/gekkotech/issue/CT-1/kruispad-decouple-to-dedicated-supabase-vercel-projects) · [GST-459](https://linear.app/gekkotech/issue/GST-459/kruispad-payment-request-workflow-app-v1)  
**Repo:** https://github.com/EswanHoll/Kruispad  
**Behaviour spec:** [WorkflowApp/Payment_Request_Approval_Workflow_Spec.md](../../WorkflowApp/Payment_Request_Approval_Workflow_Spec.md) v1.3

## Purpose

Digitise Kruispad expense submission, **parallel dual approval** (Fred Louw + Anton Prinsloo), Finance payment, and Admin document print/file — with role-based UI, private attachments, audit trail, and email notifications.

## Non-goals

- Multi-tenant SaaS (single organisation)
- Sandbox / Manus preview as product host ([portfolio ADR-0015](https://github.com/EswanHoll/GekkoStack/blob/main/docs/portfolio-architecture/decisions/ADR-0015-no-sandbox-product-builds.md))
- GekkoFlow hub link in this release ([ADR-0005](adr/0005-dedicated-projects.md) — deferred)
- Seeding real user accounts from this repo
- Dropping the old shared-project `kruispad` schema before verified migration

## Stack (overrides spec §2.1)

| Layer | Choice | Notes |
|-------|--------|-------|
| Host | **Dedicated Vercel project `kruispad`** | SPA at `/` + APIs at `/api/*`; domain `app.kruispadhazeldean.co.za` ([ADR-0005](adr/0005-dedicated-projects.md)) |
| Frontend | React 19 + Vite + TypeScript + Tailwind | `base` / `basename` = `/` (empty basename) |
| Auth / DB / Storage | **Dedicated Supabase `Kruispad-DB`** | Schema **`kruispad`** remains; dual-read `SUPABASE_*__KRUISPAD` → `__SHARED` during cutover |
| State machine | `kruispad` RPCs (`SECURITY DEFINER`) + `audit_events` | Concurrent dual approval under row lock |
| Email actions | SendGrid + `/action/:token` | `SENDGRID_API_KEY__GEKKOTECH` / `SENDGRID_FROM__KRUISPAD_NOREPLY` (dual-read `SENDGRID_FROM__KRUISPAD` / host unsuffixed); single-use tokens; no HTML forms in email |
| Auth UX | Email+password, magic link (`shouldCreateUser: false`), Google OAuth | Invite-only profiles; admin invite provisions Auth user + set-password email; self-registration pending = landing page only; OAuth domains `@kruispadhazeldean.co.za` + `@gekkotech.co.za`; approvers/finance/admin act via email links |
| Secrets | Bitwarden (`bws`) | `SUPABASE_*__KRUISPAD` + SendGrid + `APP_BASE_URL__KRUISPAD` + notify secret (ADR-0006 dual-read) |

Decision records: [ADR-0005](adr/0005-dedicated-projects.md) (host + data plane), [ADR-0002](adr/0002-parallel-approval-state-machine.md), [ADR-0003](adr/0003-email-action-links-and-shared-schema.md) (email links + schema name; shared-project portion superseded), [ADR-0001](adr/0001-stack-and-host.md) (hosting superseded). Historical mount: [GEKKOFLOW_HOSTING.md](GEKKOFLOW_HOSTING.md).

## Context (C4 L1)

```mermaid
C4Context
    title Kruispad Payment Request Workflow — System Context
    Person(initiator, "Initiator", "Staff / volunteer drafts and submits requests")
    Person(fred, "Fred Louw", "Approver (parallel)")
    Person(anton, "Anton Prinsloo", "Approver (parallel)")
    Person(finance, "Frikkie Geyser", "Finance — pay / decline")
    Person(admin, "Elsje / Admin", "Print queue + user admin")
    System(app, "Kruispad Workflow", "SPA + API on dedicated Vercel project")
    System_Ext(supabase, "Kruispad-DB Supabase", "Auth, Postgres schema kruispad, Storage")
    System_Ext(sendgrid, "SendGrid", "Existing org transactional email")
    Rel(initiator, app, "Uses")
    Rel(fred, app, "Approves / declines")
    Rel(anton, app, "Approves / declines")
    Rel(finance, app, "Pays / declines")
    Rel(admin, app, "Prints / manages")
    Rel(app, supabase, "Auth, RLS data, files")
    Rel(app, sendgrid, "Notifications §2.7")
```

## Container sketch

```mermaid
flowchart LR
  Browser["Browser SPA\n/"] --> Vercel["Vercel project kruispad\nstatic + /api/*"]
  Vercel --> SB[(Kruispad-DB\nkruispad schema)]
  Vercel -->|"bws at runtime"| BWS["Bitwarden SM\nGekkoStack project"]
  Vercel --> SG[SendGrid]
```

## Roles → capabilities

| Role | Capabilities |
|------|----------------|
| `requestor` | Create/edit own drafts, submit/resubmit, cancel while drafted/submitted, view own requests |
| `approver_1` | Approval queue — Approver 1 approve/decline (one active holder) |
| `approver_2` | Approval queue — Approver 2 approve/decline (one active holder) |
| `finance` | Payment queue — pay / decline with reason (one active holder; cannot act as requestor) |
| `admin` | Act as requestor on own drafts; filing queue; cancel pre-Paid; admin notes; users; view all. **Cannot** approve, decline, or pay |

`viewer` is retired (Postgres enum value may remain unused). Pending self-registration: signed-in users without an approved profile see only the pending-onboarding landing page — zero RLS access to requests, attachments, POP, or audit.

Macro statuses: `drafted` → `submitted` → `fully_approved` → `paid` → `filed`. Final `cancelled` from drafted/submitted (requestor) or any pre-Paid (admin). Decline/resubmit resets both approval lanes. Paid is one-way (only → filed or admin note).

## Production URLs

| Concern | Contract |
|---------|----------|
| Base URL | Production `https://app.kruispadhazeldean.co.za` (`APP_BASE_URL__KRUISPAD`); local `http://localhost:5173` |
| Deep links | `/` dashboard · `/requests/new` · `/requests/:id` · `/my-requests` · `/queues/*` · `/all-requests` · `/login` · `/auth/callback` · `/set-password` · `/action/:token` |
| APIs | `POST /api/notify` · `GET\|POST /api/action` · `POST /api/admin/invite` (admin JWT) |
| Auth | Dedicated Supabase Auth: password, magic link, Google OAuth (domain allowlist). Roles in `kruispad.profiles`. Redirect allowlist must include `/auth/callback` and `/set-password` (covered by `https://app.kruispadhazeldean.co.za/**`). |
| Hub | Not in this release — GekkoFlow Finance link deferred ([ADR-0005](adr/0005-dedicated-projects.md)) |

Data plane stays `kruispad.*` on **Kruispad-DB**. Do not drop the old schema on GekkoFlow-DB until migration is verified.

## Email action flow

```mermaid
sequenceDiagram
  participant App as Standalone app
  participant API as /api/notify
  participant Mail as SendGrid
  participant User as Approver/Finance
  participant Act as /action/:token
  participant DB as kruispad RPCs

  App->>DB: transition (session or prior email)
  App->>API: POST notify
  API->>DB: mint_action_token (hash stored)
  API->>Mail: summary + attachment links + Approve/Decline URLs
  User->>Act: open link (no login)
  Act->>DB: peek_action_token / execute_email_action
  Note over DB: same apply_* helpers; audit channel=email_link
```

## Constraints

- Secrets: names only in git; values only in Bitwarden ([SECRETS_INVENTORY.md](SECRETS_INVENTORY.md)).
- Attachments: private Storage bucket `kruispad-attachments` (PDF/JPG/PNG).
- PostgREST must expose schema `kruispad` on **Kruispad-DB**.
- CI: lint, typecheck, test — no secrets in GitHub Actions.
- Deploy: `pnpm build` → `dist` on Vercel project `kruispad` (no mount script required). Apply migrations to Kruispad-DB with BWS-hydrated credentials.
