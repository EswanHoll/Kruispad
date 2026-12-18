import {
  PAYMENT_TYPE_LABELS,
  ROLE_LABELS,
  STATUS_LABELS,
  type AppRole,
  type LaneStatus,
  type PaymentType,
  type RequestStatus,
} from "./types";

/**
 * Friendly UI labels for statuses, audit actions, lanes, and empty fields (CT-29).
 * Never surface raw snake_case / enum codes or math/arrow symbols to users.
 */

const AUDIT_ACTION_LABELS: Record<string, string> = {
  create_draft: "Draft created",
  save_draft: "Draft saved",
  submit: "Submitted",
  // Canonical workflow / audit action codes
  approver_1_approve: "Approved (Stage 1)",
  approver_1_approve_fully: "Approved (Stage 1, complete)",
  approver_2_approve: "Approved (Stage 2)",
  approver_2_approve_fully: "Approved (Stage 2, final)",
  approver_1_decline: "Declined (Stage 1)",
  approver_2_decline: "Declined (Stage 2)",
  finance_pay: "Paid",
  finance_decline: "Declined by Finance",
  file_document: "Document filed",
  cancel_request: "Cancelled",
  admin_note: "Admin note",
  // Attachments (CT-11 / wave2)
  attach_pop: "Proof of payment attached",
  attach_file: "Attachment added",
  // Reminders (CT-12)
  reminder_3d: "Reminder sent (3 days)",
  reminder_7d: "Reminder sent (7 days)",
  // Admin / invite audit
  role_change: "Role changed",
  role_invite: "Invite recorded",
  // Legacy pre-alignment actions (may still appear on imported history)
  print_document: "Document printed",
  fred_approve: "Approved (Stage 1)",
  fred_approve_fully: "Approved (Stage 1, complete)",
  fred_decline: "Declined (Stage 1)",
  anton_approve: "Approved (Stage 2)",
  anton_approve_fully: "Approved (Stage 2, final)",
  anton_decline: "Declined (Stage 2)",
  // Ticket / informal aliases (never leak if they appear in data)
  approve_1: "Approved (Stage 1)",
  approve_2: "Approved (Stage 2)",
  decline: "Declined",
};

/** Extra status strings that may appear in audit history but are not live RequestStatus. */
const EXTRA_STATUS_LABELS: Record<string, string> = {
  document_printed: "Document printed",
};

const LANE_STATUS_LABELS: Record<LaneStatus, string> = {
  pending: "Pending",
  approved: "Approved",
  declined: "Declined",
};

const ATTACHMENT_KIND_LABELS: Record<string, string> = {
  request: "Request attachment",
  pop: "Proof of Payment",
};

/** Turn `snake_case` / `kebab-case` into Title Case words (safe UI fallback). */
export function humanizeSnakeCase(raw: string): string {
  const cleaned = raw.trim().replace(/[_-]+/g, " ").replace(/\s+/g, " ");
  if (!cleaned) return "Unknown";
  return cleaned
    .split(" ")
    .map((word) => word.charAt(0).toUpperCase() + word.slice(1).toLowerCase())
    .join(" ");
}

export function formatStatusLabel(status: string | null | undefined): string {
  if (status == null || String(status).trim() === "") return "Unknown";
  const key = String(status).trim();
  if (key in STATUS_LABELS) return STATUS_LABELS[key as RequestStatus];
  if (key in EXTRA_STATUS_LABELS) return EXTRA_STATUS_LABELS[key];
  return humanizeSnakeCase(key);
}

export function formatLaneStatusLabel(status: string | null | undefined): string {
  if (status == null || String(status).trim() === "") return "Unknown";
  const key = String(status).trim() as LaneStatus;
  if (key in LANE_STATUS_LABELS) return LANE_STATUS_LABELS[key];
  return humanizeSnakeCase(String(status));
}

export function formatRoleLabel(role: string | null | undefined): string {
  if (role == null || String(role).trim() === "") return "Unknown";
  const key = String(role).trim() as AppRole;
  if (key in ROLE_LABELS) return ROLE_LABELS[key];
  return humanizeSnakeCase(String(role));
}

export function formatPaymentTypeLabel(type: string | null | undefined): string {
  if (type == null || String(type).trim() === "") return "Unknown";
  const key = String(type).trim() as PaymentType;
  if (key in PAYMENT_TYPE_LABELS) return PAYMENT_TYPE_LABELS[key];
  return humanizeSnakeCase(String(type));
}

export function formatAttachmentKindLabel(kind: string | null | undefined): string {
  if (kind == null || String(kind).trim() === "") return "Attachment";
  const key = String(kind).trim();
  if (key in ATTACHMENT_KIND_LABELS) return ATTACHMENT_KIND_LABELS[key];
  return humanizeSnakeCase(key);
}

export function formatAuditActionLabel(action: string | null | undefined): string {
  if (action == null || String(action).trim() === "") return "Unknown action";
  const key = String(action).trim();
  if (key in AUDIT_ACTION_LABELS) return AUDIT_ACTION_LABELS[key];
  return humanizeSnakeCase(key);
}

/**
 * Status transition copy for the audit timeline.
 * Null/empty from → `Status: Draft`; otherwise `Draft to Submitted`.
 * Never uses arrows or raw enum values.
 */
export function formatStatusTransition(
  fromStatus: string | null | undefined,
  toStatus: string | null | undefined,
): string {
  const fromEmpty = fromStatus == null || String(fromStatus).trim() === "";
  const toEmpty = toStatus == null || String(toStatus).trim() === "";

  if (fromEmpty && toEmpty) return "Status unchanged";
  if (fromEmpty) return `Status: ${formatStatusLabel(toStatus)}`;
  if (toEmpty) return `Status: ${formatStatusLabel(fromStatus)}`;

  const fromLabel = formatStatusLabel(fromStatus);
  const toLabel = formatStatusLabel(toStatus);
  if (fromLabel === toLabel) return `Status: ${fromLabel}`;
  return `${fromLabel} to ${toLabel}`;
}

/** Empty / unset beneficiary in tables and cards. */
export const EMPTY_BENEFICIARY_LABEL = "No beneficiary yet";

export function formatBeneficiaryLabel(name: string | null | undefined): string {
  const trimmed = typeof name === "string" ? name.trim() : "";
  return trimmed.length > 0 ? trimmed : EMPTY_BENEFICIARY_LABEL;
}

export function isBeneficiaryEmpty(name: string | null | undefined): boolean {
  return formatBeneficiaryLabel(name) === EMPTY_BENEFICIARY_LABEL;
}

/** Missing timestamp / metric placeholder (plain English, no em dash). */
export const EMPTY_VALUE_LABEL = "Not available";

export function formatOptionalText(
  value: string | null | undefined,
  emptyLabel = EMPTY_VALUE_LABEL,
): string {
  const trimmed = typeof value === "string" ? value.trim() : "";
  return trimmed.length > 0 ? trimmed : emptyLabel;
}

/**
 * True when a row/card click should be ignored because the user hit a nested
 * control (e.g. the Open link) or selected text.
 */
export function shouldIgnoreRowNavigateClick(opts: {
  target: EventTarget | null;
  selectionCollapsed?: boolean;
}): boolean {
  if (opts.selectionCollapsed === false) return true;
  const target = opts.target;
  if (
    !target ||
    typeof (target as Element).closest !== "function"
  ) {
    return false;
  }
  return Boolean(
    (target as Element).closest(
      "a, button, input, select, textarea, label, [role='button']",
    ),
  );
}

/** Admin stuck-list heading (CT-29 / CT-12). Threshold logic stays ≥7 days. */
export const STUCK_LIST_HEADING = "Stuck list (waiting 7 days or more)";

/** Symbols that must never appear in friendly status/action/transition labels. */
export const FORBIDDEN_UI_SYMBOLS = ["≥", "≤", "→", "←"] as const;

export function assertNoForbiddenUiSymbols(text: string): boolean {
  return !FORBIDDEN_UI_SYMBOLS.some((symbol) => text.includes(symbol));
}
