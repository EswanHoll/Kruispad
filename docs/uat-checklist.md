# UAT checklist — Kruispad CT-6 Wave 2 / CT-8 update

**Linear:** [CT-14](https://linear.app/gekkotech/issue/CT-14/kruispad-end-to-end-test-and-uat-with-sample-data-before-dropping-old) · [CT-8](https://linear.app/gekkotech/issue/CT-8/kruispad-decide-viewer-role-and-self-registration-needs-eswan) · [CT-6](https://linear.app/gekkotech/issue/CT-6/kruispad-align-to-agreed-domain-model-roles-states-pop)  
**Sample data only.** Do not seed real production users or PII into git or fixtures.

## Guard — do not drop old schema yet

**Do NOT drop the old `kruispad` schema on GekkoFlow-DB until this UAT checklist passes and the operator signs off on CT-14.**

Automated coverage lives in `tests/e2e-workflow.test.ts`, `tests/upload-limits.test.ts`, `tests/reminders.test.ts`, `tests/pending-onboarding.test.ts`, and the Wave 1 workflow suites. Browser UAT below is the human gate.

## Sample roles (synthetic)

| Role | Purpose |
|------|---------|
| Requestor | Create / submit / cancel drafts |
| Approver 1 / Approver 2 | Action Link approve & decline |
| Finance | Pay page + POP upload |
| Admin | File paid requests; stuck list; cancel pre-Paid; approve registrations |
| Pending registration | Sign-in shows pending-onboarding landing only; zero payment data |

Do **not** use a Viewer test account — that role is retired.

## Happy path — Requestor → Filed

1. Sign in as Requestor. Create draft with beneficiary, description, amount.
2. Upload request attachments: PDF/JPG/PNG only; reject a 10+ MB file; stop at 5 files.
3. Submit → status `submitted`. Approver 1 and 2 receive Action Link emails.
4. Approver 1 Action Link → Approve (no login). Approver 2 → Approve → `fully_approved`.
5. Finance Action Link opens Pay page with request details + attachments.
6. Confirm Mark Paid is blocked without POP. Upload 1–3 POP files (10 MB / type limits). Mark Paid → status ends `filed` (Paid is transient; audit shows `finance_pay` then `file_document` channel `auto`).
7. Confirm there is no Admin filing queue / Mark filed button; Admin still manages users and can cancel pre-Paid.
8. Dashboard Paid/Filed total shows label **recorded, not reconciled**.

## Decline + resubmit

1. On a submitted request, Approver 2 declines with reason → back to `drafted`; both lanes `pending`.
2. Resubmit. Confirm earlier Approver 1 approval remains visible in Audit Trail.
3. Both Approvers must approve again.

## Cancel

1. Requestor cancels while `drafted` or `submitted` (including after one approval).
2. Admin cancels a `fully_approved` request.
3. Confirm neither can cancel after `paid`.

## Pending self-registration (CT-8 updated)

1. Submit `/register` with a synthetic email. Confirm confirmation copy (no payment data).
2. Sign in as that user (e.g. Google on an allowed domain) **before** Admin approval → pending-onboarding landing only: app purpose, approval pending, check in with Elsje via clickable `mailto:admin@kruispadhazeldean.co.za`.
3. Confirm zero access: no dashboard stats, queues, request amounts, attachments, POP, or audit.
4. Admin approves with an active role (default Requestor) → set-password / invite email; after profile exists, normal role access works.
5. Invite / approve role dropdowns list Requestor, Approver 1, Approver 2, Finance, Admin only — no Viewer.

## Reminders + stuck list (CT-12)

1. With a request waiting ≥3 days in `submitted` / `fully_approved` (not `paid` — auto-filed), run cron (`Authorization: Bearer <CRON_SECRET>` against `/api/cron/reminders`) or wait for daily schedule (`0 6 * * *` UTC).
2. Confirm 3-day reminder email with a **fresh** Action Link (older unused tokens for that recipient/action voided); second cron run does not resend the same threshold.
3. After ≥7 days: 7-day reminder once per stage; Admin Dashboard **Stuck list** shows the request.
4. Owner step: set `CRON_SECRET` (and optional `CRON_SECRET__KRUISPAD`) in Vercel / Bitwarden — never GitHub secrets.

## Sign-off

| Check | Pass? | Notes |
|-------|-------|-------|
| Happy path to Filed with POP | | |
| Decline + resubmit + audit | | |
| Cancel pre-Paid only | | |
| Pending self-registration landing + zero access | | |
| No Viewer role in invite/approve UI | | |
| Upload limits (10 MB / 5 / 3) | | |
| Reminders idempotent + stuck list | | |
| Operator approves schema-drop gate | | **Required before dropping GekkoFlow-DB `kruispad`** |
