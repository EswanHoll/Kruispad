# ADR-0002 — Parallel approval state machine

**Status:** Accepted · **Date:** 2026-10-27 · **Updated:** 2026-12-13 (CT-6 Wave 1 / CT-9, CT-10) · **Deciders:** Eswan Holl (owner)  
**Implements:** Spec v1.3 §2.3 (roles/lanes/status renamed per CT-9/CT-10)

## Context

Legacy sequential approval is replaced by **parallel** approval: Approver 1 and Approver 2 both act on `submitted` requests. Either decline resets the request; both approvals auto-advance to `fully_approved`. Concurrent clicks must not corrupt state. CT-6 Wave 1 renames person-named roles/lanes to neutral names and adds Filed / Cancelled.

## Decision

### Macro statuses

| Code | Status |
|------|--------|
| 01 | `drafted` |
| 02 | `submitted` |
| 03 | `fully_approved` |
| 04 | `paid` |
| 05 | `filed` |
| — | `cancelled` (final; pre-Paid only) |

### Approver lanes

Independent columns: `approver_1_status`, `approver_2_status` ∈ `pending` | `approved` | `declined`, plus action timestamps and decline reasons. Finance decline uses `finance_decline_reason` / `finance_action_at`.

### Transitions (server-only RPCs)

| Action | From | To / effect | Actor role |
|--------|------|-------------|------------|
| `save_draft` | new / `drafted` | `drafted` | `requestor` or `admin` (owner) |
| `submit` | `drafted` | `submitted`; lanes → `pending` | `requestor` or `admin` (owner); required fields + ≥1 attachment |
| `approver_1_approve` | `submitted` | set Approver 1 approved; if both approved → `fully_approved` | `approver_1` only |
| `approver_1_decline` | `submitted` | `drafted`; reset both lanes | `approver_1` + reason |
| `approver_2_approve` | `submitted` | set Approver 2 approved; if both approved → `fully_approved` | `approver_2` only |
| `approver_2_decline` | `submitted` | `drafted`; reset both lanes | `approver_2` + reason |
| `finance_pay` | `fully_approved` | `paid` | `finance` only |
| `finance_decline` | `fully_approved` | `drafted`; reset lanes | `finance` + reason |
| `file_document` | `paid` | `filed` | `admin` |
| `cancel_request` | `drafted`/`submitted` (requestor) or any pre-Paid (admin) | `cancelled` | `requestor` (owner) or `admin` |
| `admin_note` | any (incl. `paid`) | no status change | `admin` + note |

**Admin cannot approve, decline as an approver, or mark paid.** Paid is one-way: only `file_document` or `admin_note` may follow.

### Concurrency

Each transition RPC:

1. `SELECT … FOR UPDATE` on the payment request row.
2. Re-check preconditions (status, role, lane already decided).
3. Apply update + insert `audit_events` in the same transaction.
4. On dual approve, auto-advance is atomic with the second approve.

Client UI may optimistically disable buttons; **Postgres is the authority**.

## Consequences

- Unit tests in `tests/workflow.test.ts` and `tests/concurrent-approval.test.ts` mirror the RPC rules.
- Email action tokens mint the same verbs (`approver_*`, `finance_*`, `file_document`) for deep links (ADR-0003).
