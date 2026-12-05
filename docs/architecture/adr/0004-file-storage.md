# ADR-0004 — File and PDF storage

**Status:** Proposed · **Date:** 2026-12-05 · **Deciders:** Eswan Holl (owner). Not approved yet.  
**Linear:** [GT-725](https://linear.app/gekkotech/issue/GT-725/kruispad-decide-filepdf-storage-supabase-vs-cloudflare-r2-vs-google)  
**Related:** [ADR-0001](0001-stack-and-host.md), [ADR-0003](0003-email-action-links-and-shared-schema.md), GekkoStack ADR-0006 (secret names) and ADR-0017 (Bitwarden Secrets Manager at runtime).

> Research and recommendation only. Nothing in this ADR has been built, migrated or provisioned. No emails, names or export data are recorded here.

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
| (c) Drive | [Nonprofit editions](https://www.google.com/nonprofits/offerings/workspace/): Workspace for Nonprofits $0, 100 TB pooled, shared drives included. Business Standard $3.50/user/month. Shared drive limit 500,000 items ([Drive docs](https://developers.google.com/workspace/drive/api/guides/about-shareddrives)) | Negligible against pooled storage | **$0** if Kruispad's Workspace already includes shared drives. Otherwise about $3.50 per user per month for the few users who need it. **Open fact:** Kruispad's current edition. Google's pages disagree on whether Business Starter includes shared drives, so check the Admin console |
| (d) Hybrid | Supabase plus Drive | As (a) plus (c) | Same as (c) |

## Comparison

| Angle | (a) Supabase | (b) R2 | (c) Shared Drive only | (d) Hybrid |
|-------|--------------|--------|-----------------------|------------|
| Per-user access and RLS fit | Best. Storage policies read the same `kruispad` role and status tables, enforced in Postgres | Weak. No RLS. Every read and write needs a server endpoint that checks role and status, then hands out a presigned URL. The browser can no longer upload directly | Weak for workflow rules. Drive permissions are per member or per file, not per workflow state. Approvers would need to be Drive members or get per-file shares that change as status changes. Service account sees everything | Workflow-time access stays in Supabase RLS. Drive holds only closed records, so Drive membership is simple: a few named staff, read-only except one organizer |
| Segregation of duties | Enforced by RPCs and RLS | Re-implemented in app code | Weakest. Anyone with Editor can add or replace files outside the workflow | Preserved during the workflow. After close-off Drive is a copy, so Elsje should be Content manager or Contributor, not Manager, and cannot rewrite history |
| Fit with GekkoFlow and Bitwarden | Nothing new. Reuses `SUPABASE_*__SHARED` | New R2 bucket and API token in the existing Cloudflare account, for example `R2_*__PROJ_KRUISPAD`. Allowed, no new Vercel, Supabase or Bitwarden project | New Google Cloud service account in an existing GekkoTech GCP project, key stored as `GOOGLE_DRIVE_SA_KEY__PROJ_KRUISPAD` in GekkoStack. No such secret exists in Bitwarden today | As (c), for the copy step only. A Drive failure never blocks submitting or approving |
| How staff find records | In the app only. Elsje and Frikkie download one file at a time. No folder view | In the app only, same as (a) | Best. Folders, search, preview and the same place they used for the paper and Drive filing before | Same as (c) for finished records. Suggested layout: `Year / Month / <request ref> - <payee>` |
| Audit and retention | Audit trail in Postgres. Files can be deleted by admin or uploader under current policy. No backup of the objects | R2 supports bucket locks for retention. More work to wire up. Own backup story needed | Drive logs file activity. Retention locks and Vault need Business Plus or higher. Organizer can delete | Best in practice. A second, org-owned copy outside GekkoFlow's infrastructure. Database remains the audit source |
| Vendor lock-in and exit | Medium. S3-compatible API and standard Postgres. Objects can be exported with the S3 protocol | Low. S3 API, free egress | Lowest for the owner. Kruispad owns the files in its own Workspace. API is Google-specific | Low. Kruispad holds a plain folder of PDFs |
| Build effort | None | Medium. Upload and download endpoints, presign, migrate paths, rewrite policies and tests | Medium to high. Rewrite upload, download, per-request permissions and notification links | Small to medium. One server job at close-off, one credential, one retry queue |
| Main failure modes | Single vendor. Files not in DB backups. Long signed URLs in email | Auth bug leaks files. No SQL-level safety net | Drive API quota or auth errors block the workflow. Service account key leak exposes all files. Domain sharing can expose records (see below) | Copy fails or drifts. Two places to look. Needs retry and a visible "filed" flag |

### Google Drive and domain sharing

The existing Rethink archive folder in the GekkoTech Workspace inherits view access for anyone at that domain. A Shared Drive avoids My Drive inheritance, but its access still depends on the Workspace's sharing settings. For Kruispad this means: use a Shared Drive in Kruispad's own Workspace, restrict membership to named staff, turn off "anyone in the organisation can view" for it, and never put records in someone's My Drive. Service accounts have no storage quota and cannot own files ([Drive docs](https://developers.google.com/workspace/drive/api/guides/about-shareddrives)), so they must write into a Shared Drive. Because the service account lives in a GekkoTech GCP project, Kruispad's Admin console must allow adding that external account as a member of the Shared Drive. This must be checked before building.

## Decision (proposed)

Adopt **(d) hybrid**.

1. Keep uploads, workflow reads and RLS in Supabase Storage, as today. No migration.
2. At close-off, the server generates one record PDF per request (details, approvers with timestamps from `audit_events`, payment, attachments) and copies it with the attachments into a Kruispad Shared Drive, then stores the Drive file id and a "filed at" time on the request.
3. The Drive write uses a service account that is a Content manager of that one Shared Drive only. Humans get Viewer or Contributor. Exactly one human organizer, chosen by Kruispad, not the person who submits requests.
4. Credentials: key in Bitwarden GekkoStack as `GOOGLE_DRIVE_SA_KEY__PROJ_KRUISPAD`, plus `GOOGLE_DRIVE_SHARED_DRIVE_ID__PROJ_KRUISPAD`, synced to the GekkoFlow Vercel project. Never GitHub secrets. If the GCP org blocks service account keys, use workload identity federation from Vercel instead of a key.
5. The database stays the source of truth for the audit trail. Drive is the readable, Kruispad-owned archive and the off-platform copy.
6. Failure handling: a failed copy leaves the request closed and marks it "filing pending". It is retried and shown to Admin. It never blocks approval or payment.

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
- Retention period is not decided here. South African rules for a nonprofit's financial records are typically 5 to 7 years. Confirm with Kruispad's accountant before setting any deletion rule. Nothing should be auto-deleted until then.

## Open questions

1. Which Google Workspace edition does Kruispad have, and does it include shared drives?
2. Who at Kruispad is the single Shared Drive organizer?
3. Do Kruispad's Admin settings allow a service account from another organisation as a Shared Drive member?
4. Is the 7-day signed URL in notification emails still wanted once records are also in Drive? (Separate from this decision. GT-723 does not change it.)
5. Should the Rethink archive (basic export, and the full export if it ever arrives) move into the same Shared Drive?

## Not decided here

No build, migration, new Google Cloud resource, new Cloudflare resource or new secret is authorized by this document. Moving to Accepted needs Eswan's own approval on GT-725.
