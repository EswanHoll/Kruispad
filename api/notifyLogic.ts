/**
 * Notify dispatch helpers (CT-19).
 * Server derives emails from the latest audit_events row — never from caller-supplied action.
 */

import type { EmailAction } from "../src/lib/emailActions.js";

export const NOTIFY_ACTOR_WINDOW_MS = 10 * 60 * 1000;

export type AuditEventForNotify = {
  id: string;
  request_id: string | null;
  actor_id: string | null;
  action: string;
  from_status: string | null;
  to_status: string | null;
  reason?: string | null;
  created_at: string;
  notified_at: string | null;
};

export type NotifyAuth =
  | { mode: "secret" }
  | { mode: "jwt"; userId: string };

export type NotifyDispatchKind =
  | "submit"
  | "partial_approve"
  | "fully_approved"
  | "declined"
  | "paid_and_filed"
  | "cancelled"
  | "noop";

export type OutboundMailPlan = {
  kind: NotifyDispatchKind;
  /** Action-link recipients by role (empty for plain notifications). */
  actionRecipients: {
    role: "approver_1" | "approver_2" | "finance";
    actions: EmailAction[];
    subjectSuffix: string;
    intro: string;
  }[];
  /** Plain notification to the requestor (no action buttons unless loginUrl set). */
  requestor?: {
    subjectSuffix: string;
    intro: string;
    loginCta?: boolean;
    /** Trimmed non-empty decline reason for declined emails. */
    reason?: string;
  };
  /** Plain notification to all admins (no Action Links). */
  admins?: {
    subjectSuffix: string;
    intro: string;
  };
};

/** Trim to a usable decline reason, or null when blank / missing. */
export function trimDeclineReason(reason: string | null | undefined): string | null {
  if (typeof reason !== "string") return null;
  const trimmed = reason.trim();
  return trimmed.length > 0 ? trimmed : null;
}

/** Fallback when `audit_events.reason` is empty but the request row still holds it. */
export function declineReasonFallbackFromRequest(
  action: string,
  request: {
    approver_1_decline_reason?: string | null;
    approver_2_decline_reason?: string | null;
    finance_decline_reason?: string | null;
  },
): string | null {
  if (action === "approver_1_decline") {
    return trimDeclineReason(request.approver_1_decline_reason);
  }
  if (action === "approver_2_decline") {
    return trimDeclineReason(request.approver_2_decline_reason);
  }
  if (action === "finance_decline") {
    return trimDeclineReason(request.finance_decline_reason);
  }
  return null;
}

/** Map latest audit event → which emails to send. */
export function deriveNotifyDispatch(event: AuditEventForNotify): OutboundMailPlan {
  const action = event.action;
  const to = event.to_status;

  if (action === "submit" && to === "submitted") {
    return {
      kind: "submit",
      actionRecipients: [
        {
          role: "approver_1",
          actions: ["approver_1_approve", "approver_1_decline"],
          subjectSuffix: "— awaiting your approval",
          intro: "A payment request was submitted. Use the buttons below (no login).",
        },
        {
          role: "approver_2",
          actions: ["approver_2_approve", "approver_2_decline"],
          subjectSuffix: "— awaiting your approval",
          intro: "A payment request was submitted. Use the buttons below (no login).",
        },
      ],
    };
  }

  if (
    (action === "approver_1_approve_fully" ||
      action === "approver_2_approve_fully" ||
      ((action === "approver_1_approve" || action === "approver_2_approve") &&
        to === "fully_approved")) &&
    to === "fully_approved"
  ) {
    return {
      kind: "fully_approved",
      actionRecipients: [
        {
          role: "finance",
          actions: ["finance_pay", "finance_decline"],
          subjectSuffix: "— fully approved, ready to pay",
          intro:
            "Both approvers approved. Open the Pay page, upload Proof of Payment, then mark paid — or decline with a reason (no login).",
        },
      ],
    };
  }

  if (
    (action === "approver_1_approve" || action === "approver_2_approve") &&
    to === "submitted"
  ) {
    return {
      kind: "partial_approve",
      actionRecipients: [],
      requestor: {
        subjectSuffix: "— partial approval",
        intro: "One approver has approved. Awaiting the second approval.",
      },
    };
  }

  if (
    action === "approver_1_decline" ||
    action === "approver_2_decline" ||
    action === "finance_decline"
  ) {
    const reason = trimDeclineReason(event.reason);
    return {
      kind: "declined",
      actionRecipients: [],
      requestor: {
        subjectSuffix: "— declined (returned to Drafted)",
        intro:
          "Your request was declined and returned to Drafted. Sign in with your password or Google to revise.",
        loginCta: true,
        ...(reason ? { reason } : {}),
      },
    };
  }

  // Auto-file on Paid: latest audit is file_document → filed.
  if (action === "file_document" && to === "filed") {
    return {
      kind: "paid_and_filed",
      actionRecipients: [],
      admins: {
        subjectSuffix: "— filed",
        intro: "Payment was recorded and the document was filed automatically. Workflow complete.",
      },
      requestor: {
        subjectSuffix: "— paid and filed",
        intro: "Payment was recorded and the document was filed. Workflow complete.",
      },
    };
  }

  // Legacy / race: finance_pay without file yet.
  if (action === "finance_pay" && (to === "paid" || to === "filed")) {
    return {
      kind: "paid_and_filed",
      actionRecipients: [],
      admins: {
        subjectSuffix: "— filed",
        intro: "Payment was recorded and the document was filed automatically. Workflow complete.",
      },
      requestor: {
        subjectSuffix: "— paid and filed",
        intro: "Payment was recorded and the document was filed. Workflow complete.",
      },
    };
  }

  if (action === "cancel_request" && to === "cancelled") {
    return {
      kind: "cancelled",
      actionRecipients: [],
      requestor: {
        subjectSuffix: "— cancelled",
        intro: "This payment request was cancelled.",
      },
    };
  }

  return { kind: "noop", actionRecipients: [] };
}

export function assertJwtNotifyActor(
  event: AuditEventForNotify,
  userId: string,
  now: Date = new Date(),
): void {
  if (!event.actor_id || event.actor_id !== userId) {
    throw new Error("forbidden_actor");
  }
  const created = new Date(event.created_at).getTime();
  if (Number.isNaN(created) || now.getTime() - created > NOTIFY_ACTOR_WINDOW_MS) {
    throw new Error("notify_window_expired");
  }
}

/** True when a claim update returned a row (first notifier wins). */
export function claimSucceeded(updated: { id: string } | null | undefined): boolean {
  return Boolean(updated?.id);
}

/**
 * Delivery env must be validated *before* claiming notified_at (CT-19 MUST-FIX).
 * Missing sender or SendGrid key → 503 without stamping the event.
 */
export function validateNotifyDeliveryConfig(opts: {
  from: string | undefined;
  sendgridKey: string | undefined;
}): { ok: true; from: string; sendgridKey: string } | { ok: false; error: "sender_not_configured" | "sendgrid_not_configured" } {
  if (!opts.from) return { ok: false, error: "sender_not_configured" };
  if (!opts.sendgridKey) return { ok: false, error: "sendgrid_not_configured" };
  return { ok: true, from: opts.from, sendgridKey: opts.sendgridKey };
}
