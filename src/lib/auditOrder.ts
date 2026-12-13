/**
 * Deterministic audit timeline ordering (CT-25).
 *
 * `apply_finance_pay()` inserts `finance_pay` then `file_document` in one
 * transaction with the same `now()` timestamp and random UUID ids, so sorting
 * by `created_at` (or `created_at, id`) alone is non-deterministic. Lifecycle
 * rank breaks equal-timestamp ties: `finance_pay` always before `file_document`.
 */

export type AuditEventOrderKey = {
  id: string;
  action: string;
  created_at: string;
};

/** Ascending lifecycle rank — lower appears earlier in the timeline. */
export function auditEventLifecycleRank(action: string): number {
  switch (action) {
    case "create_draft":
      return 10;
    case "save_draft":
      return 20;
    case "submit":
      return 30;
    case "approver_1_approve":
    case "approver_2_approve":
      return 40;
    case "approver_1_approve_fully":
    case "approver_2_approve_fully":
      return 50;
    case "approver_1_decline":
    case "approver_2_decline":
      return 60;
    case "finance_decline":
      return 70;
    case "finance_pay":
      return 80;
    case "file_document":
      return 90;
    case "cancel_request":
      return 100;
    case "admin_note":
      return 110;
    default:
      return 500;
  }
}

/** Ascending: created_at → lifecycle rank → id. */
export function compareAuditEventsAsc(
  a: AuditEventOrderKey,
  b: AuditEventOrderKey,
): number {
  const byTime = a.created_at.localeCompare(b.created_at);
  if (byTime !== 0) return byTime;
  const byRank = auditEventLifecycleRank(a.action) - auditEventLifecycleRank(b.action);
  if (byRank !== 0) return byRank;
  return a.id.localeCompare(b.id);
}

export function sortAuditEventsAsc<T extends AuditEventOrderKey>(events: T[]): T[] {
  return [...events].sort(compareAuditEventsAsc);
}

/**
 * Pick the chronologically latest event. On equal `created_at`, higher lifecycle
 * rank wins (`file_document` over `finance_pay`). Final tie-break: larger `id`.
 */
export function pickLatestAuditEvent<T extends AuditEventOrderKey>(
  events: T[],
): T | undefined {
  if (events.length === 0) return undefined;
  return sortAuditEventsAsc(events).at(-1);
}
