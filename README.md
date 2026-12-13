# Kruispad — Payment Request Approval Workflow

Digitises expense submission, **parallel dual approval** (Fred Louw + Anton Prinsloo), Finance payment with **auto-filing**, and Admin user management for Kruispad.

| | |
|--|--|
| **Repo** | https://github.com/EswanHoll/Kruispad |
| **Linear** | [CT-1](https://linear.app/gekkotech/issue/CT-1/kruispad-decouple-to-dedicated-supabase-vercel-projects) · [GT-279](https://linear.app/gekkotech/issue/GT-279) · [CT-19](https://linear.app/gekkotech/issue/CT-19/kruispad-security-hardening-auto-filing-on-paid-and-repo-cleanup) |
| **Production** | https://app.kruispadhazeldean.co.za |
| **Spec** | [WorkflowApp/…Spec.md](WorkflowApp/Payment_Request_Approval_Workflow_Spec.md) v1.3 |
| **Architecture** | [docs/architecture/ARCHITECTURE.md](docs/architecture/ARCHITECTURE.md) |
| **Agents** | [AGENTS.md](AGENTS.md) — read [GekkoStack AGENTS.md](https://github.com/EswanHoll/GekkoStack/blob/main/AGENTS.md) first |

## Stack

React + Vite + TypeScript + Tailwind on the **dedicated Vercel project `kruispad`** (SPA at `/`, APIs at `/api/*`). Data: **dedicated Supabase project `Kruispad-DB`**, schema **`kruispad`** ([ADR-0005](docs/architecture/adr/0005-dedicated-projects.md)). Spec §2.1 Manus/MySQL stack and the former GekkoFlow mount ([ADR-0001](docs/architecture/adr/0001-stack-and-host.md) / [ADR-0003](docs/architecture/adr/0003-email-action-links-and-shared-schema.md) hosting sections) are superseded.

Approvers/Finance/Admin act via **email action links** (single-use tokens → `/action/:token`). Initiators use **invite-only** sign-in: email+password, magic link (`shouldCreateUser: false`), or Google OAuth (domains `@kruispadhazeldean.co.za` + `@gekkotech.co.za`). Admin **Send invite** calls `POST /api/admin/invite` (Auth user + set-password email); self-registration stays with admin approval (pending = onboarding landing only; `viewer` retired). Email via **existing SendGrid** (`SENDGRID_API_KEY__GEKKOTECH` / `SENDGRID_FROM__KRUISPAD_NOREPLY`, dual-read `SENDGRID_FROM__KRUISPAD` / host unsuffixed).

## Local setup

1. Node 22+, `pnpm` 10+.
2. Copy `.env.example` → `.env.local` and fill **names** from operator Bitwarden values (never commit values).
3. `pnpm install`
4. `pnpm dev` — Vite on http://localhost:5173/
5. Apply migrations when ready: `pnpm db:push` (requires CLI + BWS-hydrated credentials for `Kruispad-DB`).

```bash
pnpm install
pnpm lint
pnpm typecheck
pnpm test
pnpm build
```

## Scripts

| Script | Purpose |
|--------|---------|
| `pnpm dev` | Vite dev server (base `/`) |
| `pnpm build` | Production client build → `dist` (Vercel) |
| `pnpm lint` | ESLint |
| `pnpm typecheck` | `tsc --noEmit` |
| `pnpm test` | Vitest + API ESM smoke + authenticated-functions ACL check |
| `pnpm db:push` | `supabase db push` (needs `Kruispad-DB`) |

## Secrets

Names only: [docs/architecture/SECRETS_INVENTORY.md](docs/architecture/SECRETS_INVENTORY.md). Runtime: Bitwarden Secrets Manager (`bws`). Prefer `SUPABASE_*__KRUISPAD`; dual-read `__SHARED` during cutover. **Never GitHub secrets. Never print values.**

## Hosting

Standalone Vercel project + domain: [ARCHITECTURE.md](docs/architecture/ARCHITECTURE.md). Historical mount notes archived: [docs/archive/GEKKOFLOW_HOSTING.md](docs/archive/GEKKOFLOW_HOSTING.md) (superseded by ADR-0005).

## Owner steps (not done by agents)

1. On **Kruispad-DB** (`suifeqwrwfezkavydsez`): expose PostgREST schema `kruispad`, apply `supabase/migrations`, enable Auth magic links + email/password + Google OAuth (domain allowlist), Site URL / redirects for `https://app.kruispadhazeldean.co.za` (wildcard `/**` covers `/auth/callback` and `/set-password`).
2. Add BWS rows `SUPABASE_URL__KRUISPAD`, `SUPABASE_ANON_KEY__KRUISPAD`, `SUPABASE_SERVICE_ROLE_KEY__KRUISPAD`, `SUPABASE_PROJECT_REF__KRUISPAD`, `SUPABASE_DB_PASSWORD__KRUISPAD`; keep dual-read of `__SHARED` until cutover complete. Sync into the **kruispad** Vercel project with `APP_BASE_URL__KRUISPAD`, `KRUISPAD_NOTIFY_SECRET__KRUISPAD`, SendGrid, and `VITE_SUPABASE_*`.
3. DNS CNAME for `app.kruispadhazeldean.co.za` → Vercel (operator).
4. Migrate data + Storage from GekkoFlow-DB schema `kruispad`; verify; only then drop the old schema.
5. Admin sends invites from `/admin/users` (creates Auth user + email); users set password at `/set-password` (do not seed real emails in git).
