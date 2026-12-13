# Plan — Align Kruispad to the agreed domain model

**Date:** 2026-12-11 · **Linear:** [CT-6](https://linear.app/gekkotech/issue/CT-6/kruispad-align-to-agreed-domain-model-roles-states-pop) (parent). Children: [CT-7](https://linear.app/gekkotech/issue/CT-7/kruispad-gap-list-of-code-and-docs-vs-agreed-model-incl-prs-13-to-15) gap list, [CT-8](https://linear.app/gekkotech/issue/CT-8/kruispad-decide-viewer-role-and-self-registration-needs-eswan) viewer and self-registration decision, [CT-9](https://linear.app/gekkotech/issue/CT-9/kruispad-rename-roles-and-enforce-role-rules) roles, [CT-10](https://linear.app/gekkotech/issue/CT-10/kruispad-filed-and-cancelled-states) states, [CT-11](https://linear.app/gekkotech/issue/CT-11/kruispad-pay-page-with-required-pop-upload-and-upload-limits) Pay page, [CT-12](https://linear.app/gekkotech/issue/CT-12/kruispad-reminders-after-3-and-7-days-and-stuck-list) reminders, [CT-13](https://linear.app/gekkotech/issue/CT-13/kruispad-rethink-gap-save-filed-documents-since-27-oct) Rethink gap, [CT-14](https://linear.app/gekkotech/issue/CT-14/kruispad-end-to-end-test-and-uat-with-sample-data-before-dropping-old) E2E and UAT. GST-459 is now [GT-279](https://linear.app/gekkotech/issue/GT-279/kruispad-payment-request-workflow-app-v1) (Done).
**Source:** grill session with Eswan Holl. Glossary: [`CONTEXT.md`](../../CONTEXT.md). ADRs: [0007](../architecture/adr/0007-action-link-identity.md), [0008](../architecture/adr/0008-paid-records-the-step.md).

## Decisions

1. Roles, not names: `requestor`, `approver_1`, `approver_2`, `finance`, `admin`. Replace `initiator`, `approver_fred`, `approver_anton` in enum, RPCs, UI and docs.
2. Admin has no approve, decline or pay powers (remove the admin branch in `src/lib/workflow.ts` and the matching SQL). Admin may act as Requestor: create, amend, submit and resubmit.
3. One holder per role except Requestor and Admin. Admin reassigns a role; the change is audited.
4. A person holding Approver 1, Approver 2 or Finance cannot be Requestor on any request. Only Admin may combine Requestor and filing.
5. Both approvals always required. Any decline, and any resubmit, resets both lanes. Earlier approvals stay in the Audit Trail.
6. Action Link alone is identity ([ADR-0007](../architecture/adr/0007-action-link-identity.md)). Finance's Pay page needs a file upload. POP is required before Paid. Paid is one-way ([ADR-0008](../architecture/adr/0008-paid-records-the-step.md)).
7. Final state is Filed (was Document Printed). New final state Cancelled (Requestor while Drafted or Submitted, Admin before Paid).
8. Reminders to the waiting role holder after 3 and 7 days. After 7 days Admin sees the request in a stuck list.
9. Uploads: PDF, JPG, PNG. Max 10 MB per file, 5 files per request, 3 POP files. Validate in the API.
10. No bank details stored. Dashboard Paid total is labelled "recorded, not reconciled".
11. Rethink: archive is a backup and reference up to 27 Oct 2026. About 30 requests processed in Rethink after that have no export (the Rethink Gap). Admin saves their Filed documents to the shared drive. Import is decided later. VISION "Done means" item 3 is met as "archived and reported".
12. Do not drop the old `kruispad` schema on GekkoFlow-DB until end-to-end testing and UAT with sample data and sample requests pass.

## Recent auth changes to review

PRs [#13](https://github.com/EswanHoll/Kruispad/pull/13), [#14](https://github.com/EswanHoll/Kruispad/pull/14) and [#15](https://github.com/EswanHoll/Kruispad/pull/15) added on-the-fly onboarding, registration and authentication: an invite table, email and password, magic link, Google OAuth, `/set-password`, `/auth/callback`, and `POST /api/admin/invite`. They must be reviewed against the decisions above. PR 15 also added self-registration with admin approval and a `viewer` role that can read every request, attachment and audit event. Decided 11 Dec 2026 ([CT-8](https://linear.app/gekkotech/issue/CT-8/kruispad-decide-viewer-role-and-self-registration-needs-eswan)): self-registration stays with admin approval; Viewer sees amounts and status only, with no invoices, POP or audit until a Role is assigned. Implemented in [PR 18](https://github.com/EswanHoll/Kruispad/pull/18). Known drift: `AGENTS.md` and ADR-0005 still describe magic link for initiators only; `APP_ROLES` in `api/admin/inviteLogic.ts` and the `app_role` enum still use the old role names.

## Prompt for the Grokbot dev bot

```text
To: Kruispad Bot Grokbot (ac6c698e-08f0-48b5-8d7b-8552545ee897)
From: Claude (project thread, grill session) Claude Code
Linear: CT-6 https://linear.app/gekkotech/issue/CT-6/kruispad-align-to-agreed-domain-model-roles-states-pop (gap list is CT-7: https://linear.app/gekkotech/issue/CT-7/kruispad-gap-list-of-code-and-docs-vs-agreed-model-incl-prs-13-to-15)
Job: Align EswanHoll/Kruispad to the agreed domain model in docs/plans/2026-12-11-alignment.md, CONTEXT.md and ADR-0007/0008, then audit PRs #13, #14 and #15 against it.
Done when: (1) a gap list of code, SQL, tests, UI and docs against the 12 decisions is posted on CT-7; (2) after Eswan approves the list, one PR per concern is open on Kruispad with lint, typecheck and tests passing; (3) the old kruispad schema is NOT dropped.
Read first: https://github.com/EswanHoll/GekkoStack/blob/main/AGENTS.md then https://github.com/EswanHoll/Kruispad/blob/main/AGENTS.md, CONTEXT.md and docs/plans/2026-12-11-alignment.md.
Scope: start with the gap list only. Do not change code before Eswan approves it. Use the CONTEXT.md terms exactly. Challenge any decision you think is wrong, in the list.
Include in the gap list: role renames (enum, RPCs, UI, invite logic, docs); admin override removal; self-approval and role exclusivity rules; Cancelled and Filed states; POP-required Pay page with upload; reminders; upload limits; audit of the auth changes in #13, #14 and #15 (including viewer read access to attachments and audit events, and self-registration; decision CT-8 is Eswan's, recommend a position; also invite flow, OAuth domains, whether uninvited Google sign-ins can reach data, whether GekkoTech staff should remain an allowed domain); AGENTS.md and ADR-0005 auth text; migration plan for existing rows.
Close the loop (both required):
1. Report back starting with the three-line header from docs/agents/REPORTING_HEADER.md + LINEAR: <url>.
2. Update the Linear ticket: status + comment with findings, evidence links, SAST time.
```
