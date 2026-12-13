# UAT checklist — Kruispad CT-6 Wave 2

**Linear:** [CT-14](https://linear.app/gekkotech/issue/CT-14/kruispad-end-to-end-test-and-uat-with-sample-data-before-dropping-old) · [CT-6](https://linear.app/gekkotech/issue/CT-6/kruispad-align-to-agreed-domain-model-roles-states-pop)  
**Sample data only.** Do not seed real production users or PII into git or fixtures.

## Guard — do not drop old schema yet

**Do NOT drop the old `kruispad` schema on GekkoFlow-DB until this UAT checklist passes and the operator signs off on CT-14.**

Automated coverage lives in `tests/e2e-workflow.test.ts`, `tests/upload-limits.test.ts`, `tests/reminders.test.ts`, and the Wave 1 workflow/viewer suites. Browser UAT below is the human gate.

## Sample roles (synthetic)

| Role | Purpose |
|------|---------|
| Requestor | Create / submit / cancel drafts |
| Approver 1 / Approver 2 | Action Link approve & decline |
| Finance | Pay page + POP upload |
| Admin | File paid requests; stuck list; cancel pre-Paid |
| Viewer | Amounts & status only |
| Pending registration | Zero access until approved |

## Happy path — Requestor → Filed

1. Sign in as Requestor. Create draft with beneficiary, description, amount.
2. Upload request attachments: PDF/JPG/PNG only; reject a 10+ MB file; stop at 5 files.
3. Submit → status `submitted`. Approver 1 and 2 receive Action Link emails.
4. Approver 1 Action Link → Approve (no login). Approver 2 → Approve → `fully_approved`.
5. Finance Action Link opens Pay page with request details + attachments.
6. Confirm Mark Paid is blocked without POP. Upload 1–3 POP files (10 MB / type limits). Mark Paid → `paid` (one-way).
7. Admin Action Link or app → Mark Filed → `filed`.
8. Dashboard Paid total shows label **recorded, not reconciled**.

## Decline + resubmit

1. On a submitted request, Approver 2 declines with reason → back to `drafted`; both lanes `pending`.
2. Resubmit. Confirm earlier Approver 1 approval remains visible in Audit Trail.
3. Both Approvers must approve again.

## Cancel

1. Requestor cancels while `drafted` or `submitted` (including after one approval).
2. Admin cancels a `fully_approved` request.
3. Confirm neither can cancel after `paid`.

## Viewer + registration

1. Viewer: list/detail show amounts and status only — no description, attachments, POP, or audit.
2. Unapproved self-registration: no app data access until Admin approves.

## Reminders + stuck list (CT-12)

1. With a request waiting ≥3 days in `submitted` / `fully_approved` / `paid`, run cron (`Authorization: Bearer <CRON_SECRET>` against `/api/cron/reminders`) or wait for daily schedule (`0 6 * * *` UTC).
2. Confirm 3-day reminder email with a **fresh** Action Link; second cron run does not resend the same threshold.
3. After ≥7 days: 7-day reminder once per stage; Admin Dashboard **Stuck list** shows the request.
4. Owner step: set `CRON_SECRET` (and optional `CRON_SECRET__KRUISPAD`) in Vercel / Bitwarden — never GitHub secrets.

## Sign-off

| Check | Pass? | Notes |
|-------|-------|-------|
| Happy path to Filed with POP | | |
| Decline + resubmit + audit | | |
| Cancel pre-Paid only | | |
| Viewer / pending registration | | |
| Upload limits (10 MB / 5 / 3) | | |
| Reminders idempotent + stuck list | | |
| Operator approves schema-drop gate | | **Required before dropping GekkoFlow-DB `kruispad`** |
