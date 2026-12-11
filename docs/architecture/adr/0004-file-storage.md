# ADR-0004 — File and PDF storage

**Status:** Accepted (2026-12-05, approved by Eswan; amended 2026-12-11) · **Date:** 2026-12-05 · **Deciders:** Eswan Holl (owner)  
**Linear:** [GT-725](https://linear.app/gekkotech/issue/GT-725/kruispad-decide-filepdf-storage-supabase-vs-cloudflare-r2-vs-google) · amendment [GST-567](https://linear.app/gekkotech/issue/GST-567/kruispad-adr-0004-shared-drive-organizer-domain-q5-confirmed)  
**Related:** [ADR-0001](0001-stack-and-host.md), [ADR-0003](0003-email-action-links-and-shared-schema.md), [ADR-0005](0005-dedicated-projects.md), GekkoStack ADR-0006 (secret names) and ADR-0017 (Bitwarden Secrets Manager at runtime).

> Accepted decision. Nothing in this ADR has been built, migrated or provisioned yet. Build work follows in separate tickets. The only email addresses recorded are the role and owner accounts Eswan named as Shared Drive managers. No staff emails or export data.
>
> **Host note (2026-12-11):** The “What the app uses today” table below is a 5 Dec 2026 snapshot of the GekkoFlow mount. Hosting moved to dedicated Vercel + Kruispad-DB per [ADR-0005](0005-dedicated-projects.md); storage decision in this ADR is unchanged.

## Question

Eswan, 5 Dec 2026: Supabase Storage may not be the best place for this. Should Kruispad use Cloudflare storage or Google Drive instead, for example a Shared Drive that GekkoFlow can reach through app credentials?

## What the app uses today (checked 5 Dec 2026, read-only)

| Area | Today |
|------|-------|
| Host | Shared GekkoFlow Vercel project, mounted at `/kruispad/` and `/api/kruispad/*` |
| Database | Shared Supabase project (`GekkoFlow-DB`, eu-west-1, Pro plan), schema `kruispad`. Tables: `profiles`, `invites`, `payment_requests`, `request_attachments`, `action_tokens`, `audit_events`. DB about 51 MB for the whole shared project |
| Auth | Supabase magic link, `shouldCreateUser: false`, invite-only. Approvers, finance and admin act through single-use email action links |
| Access control | Row Level Security on every table. Roles live in `kruispad.profiles` (`initiator`, `approver_fred`, `approver_anton`, `finance`, `admin`). Writes go through `SECURITY DEFINER` RPCs and are logged in `audit_events` |
| File storage | Private bucket `kruispad-attachments`. Limit 20 MiB per file. PDF, JPG and PNG only. Path `<uploader_uid>/<request_id>/<uuid>-<name>` |
| Storage policies | `storage.objects` SELECT, INSERT, DELETE policies. SELECT follows the workflow: admin, the uploader, the initiator, approvers while `submitted`, finance from `fully_approved` on. INSERT only into your own folder. DELETE admin or uploader. Uploads go straight from the browser under these policies |
| Signed URLs | Server-side only. 30 minutes on the email action page (`api/action.ts`). 7 days in notification emails (`api/notify.ts`). GT-723 only changes the link text, not the expiry |
| Live volume | 2 requests, 2 attachments, 124,987 bytes (about 0.12 MB), in the only bucket on the project. 7 profiles (1 finance, 1 each Fred and Anton, 2 initiators, 2 admins) and 14 audit events. These are test data |
| Historic volume | Rethink export: about 1,942 files, about 407 MB, about 0.21 MB per file (figure supplied by the owner's brief, not re-measured here). The basic export holds 2,238 requests. The full export with attachments was never received |
| Backups | Supabase database backups do **not** include Storage objects ([Supabase backups docs](https://supabase.com/docs/guides/platform/backups)). Today the files have no copy outside Supabase |
| Close-off | "Document printed" is a status flag only. Nothing is filed anywhere yet |

## Options

- **(a) Supabase Storage as now.**
- **(b) Cloudflare R2.** S3-compatible object store. GekkoTech already uses Cloudflare for DNS and R2 for another project (secret names `R2_*__PROJ_GEKKOTRADER`).
- **(c) Google Shared Drive** in Kruispad's own Google Workspace, written by a service account.
- **(d) Hybrid.** Uploads stay in Supabase Storage. When Admin closes a request, the server builds the record PDF and copies it, with the attachments, to a Kruispad Shared Drive.

## Volume and cost

Assumptions, to be confirmed with Kruispad: about 1,000 requests a year, each with 1 to 2 uploads plus 1 record PDF, at the historic 0.21 MB per file. That is about 3,000 files and **about 0.6 GB a year**. A 5x pessimistic case is about 3 GB a year. Ten years at the base case is about 6 GB. Storage cost is not a deciding factor at this size.

| Option | Pricing source | Cost at about 0.6 GB/yr (10 years about 6 GB) | Marginal cost over today |
|--------|----------------|---------------------------------------------|--------------------------|
| (a) Supabase | [Storage pricing](https://supabase.com/docs/guides/storage/management/pricing): Pro includes 100 GB, then $0.0213/GB-month | Inside the 100 GB quota | **$0**. Pro plan is already paid for the whole GekkoFlow project |
| (b) R2 | [R2 pricing](https://developers.cloudflare.com/r2/pricing/): 10 GB-month free, then $0.015/GB-month, egress free, 1M Class A and 10M Class B ops free | Inside the free tier. Even 100 GB would be about $1.35/month | **$0** to about $0.15/month |
| (c) Drive | [Nonprofit editions](https://www.google.com/nonprofits/offerings/workspace/): Workspace for Nonprofits $0, 100 TB pooled, shared drives included. Business Standard $3.50/user/month. Shared drive limit 500,000 items ([Drive docs](https://developers.google.com/workspace/drive/api/guides/about-shareddrives)) | Negligible against pooled storage | **$0**. Eswan confirmed on 11 Dec 2026 that Kruispad's Workspace supports Shared Drives |
| (d) Hybrid | Supabase plus Drive | As (a) plus (c) | Same as (c) |

## Comparison

| Angle | (a) Supabase | (b) R2 | (c) Shared Drive only | (d) Hybrid |
|-------|--------------|--------|-----------------------|------------|
| Per-user access and RLS fit | Best. Storage policies read the same `kruispad` role and status tables, enforced in Postgres | Weak. No RLS. Every read and write needs a server endpoint that checks role and status, then hands out a presigned URL. The browser can no longer upload directly | Weak for workflow rules. Drive permissions are per member or per file, not per workflow state. Approvers would need to be Drive members or get per-file shares that change as status changes. Service account sees everything | Workflow-time access stays in Supabase RLS. Drive holds only closed records, so Drive membership is simple: a few named staff, read-only except one organizer |
| Segregation of duties | Enforced by RPCs and RLS | Re-implemented in app code | Weakest. Anyone with Editor can add or replace files outside the workflow | Preserved during the workflow. After close-off Drive is a copy, so Elsje should be Content manager or Contributor, not Manager, and cannot rewrite history |
| Fit with GekkoFlow and Bitwarden | Nothing new. Reuses `SUPABASE_*__SHARED` | New R2 bucket and API token in the existing Cloudflare account, for example `R2_*__KRUISPAD` (legacy `__PROJ_KRUISPAD`). Allowed, no new Vercel, Supabase or Bitwarden project | New Google Cloud service account in an existing GekkoTech GCP project, key stored as `GOOGLE_DRIVE_SA_KEY__KRUISPAD` in GekkoStack (legacy `__PROJ_KRUISPAD`). No such secret exists in Bitwarden today | As (c), for the copy step only. A Drive failure never blocks submitting or approving |
| How staff find records | In the app only. Elsje and Frikkie download one file at a time. No folder view | In the app only, same as (a) | Best. Folders, search, preview and the same place they used for the paper and Drive filing before | Same as (c) for finished records. Suggested layout: `Payment Requests / Year / Month / <request ref> - <payee>` |
| Audit and retention | Audit trail in Postgres. Files can be deleted by admin or uploader under current policy. No backup of the objects | R2 supports bucket locks for retention. More work to wire up. Own backup story needed | Drive logs file activity. Retention locks and Vault need Business Plus or higher. Organizer can delete | Best in practice. A second, org-owned copy outside GekkoFlow's infrastructure. Database remains the audit source |
| Vendor lock-in and exit | Medium. S3-compatible API and standard Postgres. Objects can be exported with the S3 protocol | Low. S3 API, free egress | Lowest for the owner. Kruispad owns the files in its own Workspace. API is Google-specific | Low. Kruispad holds a plain folder of PDFs |
| Build effort | None | Medium. Upload and download endpoints, presign, migrate paths, rewrite policies and tests | Medium to high. Rewrite upload, download, per-request permissions and notification links | Small to medium. One server job at close-off, one credential, one retry queue |
| Main failure modes | Single vendor. Files not in DB backups. Long signed URLs in email | Auth bug leaks files. No SQL-level safety net | Drive API quota or auth errors block the workflow. Service account key leak exposes all files. Domain sharing can expose records (see below) | Copy fails or drifts. Two places to look. Needs retry and a visible "filed" flag |

### Google Drive and domain sharing

The existing Rethink archive folder in the GekkoTech Workspace inherits view access for anyone at that domain. A Shared Drive avoids My Drive inheritance, but its access still depends on the Workspace's sharing settings. For Kruispad this means: use a Shared Drive in Kruispad's own Workspace, restrict membership to named staff, turn off "anyone in the organisation can view" for it, and never put records in someone's My Drive. Service accounts have no storage quota and cannot own files ([Drive docs](https://developers.google.com/workspace/drive/api/guides/about-shareddrives)), so they must write into a Shared Drive. Because the service account lives in a GekkoTech GCP project, Kruispad's Admin console must allow adding that external account as a member of the Shared Drive. This must be checked before building.

## Decision (accepted)

Adopt **(d) hybrid**. Eswan's answers on 5 Dec 2026:

1. **Drive archive (Q1).** Kruispad needs a Drive archive that staff can browse.
2. **Ownership (Q2).** Records live in Kruispad's own Google Workspace.
3. **Hybrid (Q3).** Supabase stays the workflow store and the source of truth, including the audit trail. Uploads, workflow reads and RLS stay in Supabase Storage as today, with no migration. At close-off the record is copied to a Kruispad Shared Drive, and the Drive file id and a "filed at" time are stored on the request. A failed copy shows as **filing pending**, is retried, and never blocks approval or payment.
4. **R2 (Q4).** Ruled out for now. Kept as a backup option.
5. **Workspace edition (Q5).** Confirmed 11 Dec 2026 by Eswan: Kruispad's Google Workspace supports Shared Drives. Workspace domain is `kruispadhazeldean.co.za` (not `kruispad.co.za`).
6. **Contents.** Eswan: "The Google Drive PDF must include the PDF attachment and a transcript of the workflow and approvals: all the detail of the request, the approvals, the payment, and the closure of the request." So there is **one combined PDF per request**:
   - first, a record transcript: all request fields; every approval and decline with actor, timestamp in Africa/Johannesburg and channel (app or email link); the payment; the closure;
   - then the attached PDF(s) and images, appended as pages.
7. **Managers (Q6).** The Shared Drive has Manager access for `gekkotech@kruispadhazeldean.co.za`, `[REDACTED]` and `admin@gekkotech.co.za`. Only managers can delete. The admin role (Elsje) can file but cannot delete, so she gets Contributor or Content manager access without delete rights in practice, never Manager. // pragma: allowlist secret
8. **Service account (Q7).** A GekkoTech service account in an existing GekkoTech GCP project, added to that one Shared Drive only, as Content manager. Its key comes from Bitwarden Secrets Manager (GekkoStack project) under an ADR-0006 name such as `GOOGLE_DRIVE_SA_KEY__KRUISPAD` (legacy `__PROJ_KRUISPAD`), with the drive id as `GOOGLE_DRIVE_SHARED_DRIVE_ID__KRUISPAD`, synced to the GekkoFlow Vercel project. Never GitHub secrets. No new Vercel, Supabase or Bitwarden projects. Kruispad's Workspace must allow this external service account as a Shared Drive member.
9. **Layout (Q8).** Under one top-level folder in the Shared Drive (for example `Payment Requests/YYYY/MM/`). `Year / Month` must not sit at the Shared Drive root. Files named `date - payee - amount - ref`. Reason (Eswan, 11 Dec 2026): Google Workspace does not allow non-Google email addresses as Shared Drive root members, so nesting under one top-level folder lets that folder be shared with non-Google users via Google Drive Visitor sharing (up to Contributor, no delete) when Visitor sharing is enabled in Workspace.
10. **Retention (Q9).** Keep 7 years, then review. No automatic deletion.
11. **Rethink archive (Q10).** Move the Rethink archive into the same Shared Drive as a separate read-only top-level folder (for example `Rethink Archive/`) alongside `Payment Requests/` at the drive root.

### Out of scope

- The 7-day signed-link expiry in notification emails is unchanged. Any change gets a separate ticket.
- No build, migration, new Google Cloud resource, new Cloudflare resource or new secret is created by this document. Build work is tracked in follow-up tickets.

## Strongest counter-argument

**Do nothing.** At about 0.6 GB a year, Supabase Storage is already paid for, already gives the strictest access control, and needs no new credential. A second store adds a long-lived Google credential, a sync job, a drift risk and a new thing that can break at close-off, to solve a problem (cost or scale) that does not exist. If Elsje can download one combined PDF from the app, and someone exports the bucket once a month, the same result costs nothing and has no new attack surface.

**Why it is not enough:** the original workflow ended with "print and save in Drive", staff already work from Drive, and Kruispad should own its financial records in its own Workspace rather than depend on a shared GekkoFlow project. Storage objects are also not in Supabase backups today, so (a) alone leaves a real gap. If Eswan prefers the smallest change, the fallback is (a) plus a scheduled export of the bucket to a private R2 bucket or Drive. That fixes the backup gap without changing the close-off flow.

## Why not (b) or (c) alone

- **(b) R2** is cheap and portable, but it replaces RLS with hand-written access checks and does not help staff find records. It would be a cost fix for a cost that is already zero.
- **(c) Drive alone** puts workflow-time access in the weakest place for it and makes a Google outage a workflow outage.

## Consequences

- (+) No change to the working upload path. Staff get a browsable archive in Kruispad's Workspace. Off-platform copy of each closed record.
- (−) New Google service account, one Bitwarden secret and a Drive API dependency. Kruispad's Workspace admin must create the Shared Drive and allow the service account.
- (−) Two stores to reason about. Drive is a copy and must not be edited as if it were the record.
- Retention: 7 years, then review. No automatic deletion.

## Remaining checks before the build

1. ~~Confirm Kruispad's Google Workspace edition supports Shared Drives (Q5).~~ **Confirmed 11 Dec 2026 by Eswan** — Kruispad's Workspace supports Shared Drives.
2. Confirm Kruispad's Admin settings allow an outside GekkoTech service account as a Content manager on the Shared Drive.
