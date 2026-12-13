import {
  canActAsRequestor,
  type AppRole,
  type LaneStatus,
  type PaymentRequest,
  type RequestStatus,
  type WorkflowAction,
} from "./types";

export class WorkflowError extends Error {
  code: "forbidden" | "invalid_state" | "validation" | "conflict" | "not_found";

  constructor(
    message: string,
    code: "forbidden" | "invalid_state" | "validation" | "conflict" | "not_found",
  ) {
    super(message);
    this.name = "WorkflowError";
    this.code = code;
  }
}

export interface TransitionInput {
  request: PaymentRequest;
  action: WorkflowAction;
  actorRole: AppRole;
  actorId: string;
  reason?: string;
  /** Request (invoice) attachments — required ≥1 to submit. */
  attachmentCount?: number;
  /** Proof of Payment attachments — required ≥1 to mark paid (CT-11 / ADR-0008). */
  popCount?: number;
  now?: string;
}

export interface TransitionResult {
  request: PaymentRequest;
  fromStatus: RequestStatus;
  toStatus: RequestStatus;
  auditAction: string;
  reason: string | null;
  notify:
    | "submitted"
    | "partial_approve"
    | "fully_approved"
    | "declined"
    | "paid"
    | "filed"
    | "cancelled"
    | null;
}

/** Paid is one-way: only filed (or admin_note) may follow. */
const POST_PAID_ACTIONS: ReadonlySet<WorkflowAction> = new Set(["file_document", "admin_note"]);

function assertNotLeavingPaid(request: PaymentRequest, action: WorkflowAction) {
  if (request.status === "paid" && !POST_PAID_ACTIONS.has(action)) {
    throw new WorkflowError(
      "Paid is one-way; only filing or an admin note is allowed",
      "invalid_state",
    );
  }
  if (request.status === "filed" || request.status === "cancelled") {
    if (action !== "admin_note") {
      throw new WorkflowError(`Request is final (${request.status})`, "invalid_state");
    }
  }
}

function resetLanes(
  _request: PaymentRequest,
  now: string,
): Pick<
  PaymentRequest,
  | "approver_1_status"
  | "approver_1_action_at"
  | "approver_1_decline_reason"
  | "approver_2_status"
  | "approver_2_action_at"
  | "approver_2_decline_reason"
  | "finance_action_at"
  | "finance_decline_reason"
  | "updated_at"
> {
  return {
    approver_1_status: "pending",
    approver_1_action_at: null,
    approver_1_decline_reason: null,
    approver_2_status: "pending",
    approver_2_action_at: null,
    approver_2_decline_reason: null,
    finance_action_at: null,
    finance_decline_reason: null,
    updated_at: now,
  };
}

function requireOwner(request: PaymentRequest, actorId: string) {
  if (request.requestor_id !== actorId) {
    throw new WorkflowError("Only the document owner may edit this request", "forbidden");
  }
}

function requireReason(reason: string | undefined, label = "Decline reason"): string {
  const trimmed = reason?.trim() ?? "";
  if (!trimmed) {
    throw new WorkflowError(`${label} is required`, "validation");
  }
  return trimmed;
}

function assertStatus(request: PaymentRequest, expected: RequestStatus) {
  if (request.status !== expected) {
    throw new WorkflowError(
      `Request must be ${expected} (currently ${request.status})`,
      "invalid_state",
    );
  }
}

/**
 * Pure transition engine mirroring Postgres RPCs (ADR-0002 + CT-9/CT-10).
 * Used by unit tests and client-side validation before RPC calls.
 */
export function applyTransition(input: TransitionInput): TransitionResult {
  const now = input.now ?? new Date().toISOString();
  const { request, action, actorRole, actorId } = input;
  const fromStatus = request.status;

  assertNotLeavingPaid(request, action);

  switch (action) {
    case "save_draft": {
      if (!canActAsRequestor(actorRole)) {
        throw new WorkflowError("Only requestors may save drafts", "forbidden");
      }
      requireOwner(request, actorId);
      if (request.status !== "drafted") {
        throw new WorkflowError("Only drafted requests are editable", "invalid_state");
      }
      return {
        request: { ...request, updated_at: now },
        fromStatus,
        toStatus: "drafted",
        auditAction: "save_draft",
        reason: null,
        notify: null,
      };
    }

    case "submit": {
      if (!canActAsRequestor(actorRole)) {
        throw new WorkflowError("Only requestors may submit", "forbidden");
      }
      requireOwner(request, actorId);
      assertStatus(request, "drafted");
      if (!request.beneficiary_name.trim()) {
        throw new WorkflowError("Beneficiary name is required", "validation");
      }
      if (!request.description.trim()) {
        throw new WorkflowError("Description is required", "validation");
      }
      if (!(request.amount > 0)) {
        throw new WorkflowError("Amount must be a positive ZAR value", "validation");
      }
      if ((input.attachmentCount ?? 0) < 1) {
        throw new WorkflowError("At least one attachment is required to submit", "validation");
      }
      // Resubmit after decline resets both approval lanes (audit retains earlier approvals).
      const next: PaymentRequest = {
        ...request,
        status: "submitted",
        status_entered_at: now,
        ...resetLanes(request, now),
      };
      return {
        request: next,
        fromStatus,
        toStatus: "submitted",
        auditAction: "submit",
        reason: null,
        notify: "submitted",
      };
    }

    case "approver_1_approve": {
      // CT-9: Admin has no approve power.
      if (actorRole !== "approver_1") {
        throw new WorkflowError("Only Approver 1 may perform this approval", "forbidden");
      }
      assertStatus(request, "submitted");
      if (request.approver_1_status !== "pending") {
        throw new WorkflowError("Approver 1 has already acted on this request", "conflict");
      }
      const both = request.approver_2_status === "approved";
      const nextStatus: RequestStatus = both ? "fully_approved" : "submitted";
      const next: PaymentRequest = {
        ...request,
        approver_1_status: "approved" satisfies LaneStatus,
        approver_1_action_at: now,
        approver_1_decline_reason: null,
        status: nextStatus,
        status_entered_at: both ? now : request.status_entered_at,
        updated_at: now,
      };
      return {
        request: next,
        fromStatus,
        toStatus: next.status,
        auditAction: both ? "approver_1_approve_fully" : "approver_1_approve",
        reason: null,
        notify: both ? "fully_approved" : "partial_approve",
      };
    }

    case "approver_1_decline": {
      if (actorRole !== "approver_1") {
        throw new WorkflowError("Only Approver 1 may decline as Approver 1", "forbidden");
      }
      assertStatus(request, "submitted");
      const reason = requireReason(input.reason);
      const next: PaymentRequest = {
        ...request,
        status: "drafted",
        status_entered_at: now,
        ...resetLanes(request, now),
      };
      return {
        request: next,
        fromStatus,
        toStatus: "drafted",
        auditAction: "approver_1_decline",
        reason,
        notify: "declined",
      };
    }

    case "approver_2_approve": {
      if (actorRole !== "approver_2") {
        throw new WorkflowError("Only Approver 2 may perform this approval", "forbidden");
      }
      assertStatus(request, "submitted");
      if (request.approver_2_status !== "pending") {
        throw new WorkflowError("Approver 2 has already acted on this request", "conflict");
      }
      const both = request.approver_1_status === "approved";
      const nextStatus: RequestStatus = both ? "fully_approved" : "submitted";
      const next: PaymentRequest = {
        ...request,
        approver_2_status: "approved",
        approver_2_action_at: now,
        approver_2_decline_reason: null,
        status: nextStatus,
        status_entered_at: both ? now : request.status_entered_at,
        updated_at: now,
      };
      return {
        request: next,
        fromStatus,
        toStatus: next.status,
        auditAction: both ? "approver_2_approve_fully" : "approver_2_approve",
        reason: null,
        notify: both ? "fully_approved" : "partial_approve",
      };
    }

    case "approver_2_decline": {
      if (actorRole !== "approver_2") {
        throw new WorkflowError("Only Approver 2 may decline as Approver 2", "forbidden");
      }
      assertStatus(request, "submitted");
      const reason = requireReason(input.reason);
      const next: PaymentRequest = {
        ...request,
        status: "drafted",
        status_entered_at: now,
        ...resetLanes(request, now),
      };
      return {
        request: next,
        fromStatus,
        toStatus: "drafted",
        auditAction: "approver_2_decline",
        reason,
        notify: "declined",
      };
    }

    case "finance_pay": {
      // CT-9: Admin has no pay power.
      if (actorRole !== "finance") {
        throw new WorkflowError("Only Finance may mark paid", "forbidden");
      }
      assertStatus(request, "fully_approved");
      // CT-11 / ADR-0008: ≥1 Proof of Payment required before Paid.
      if ((input.popCount ?? 0) < 1) {
        throw new WorkflowError(
          "At least one Proof of Payment is required before Paid",
          "validation",
        );
      }
      const next: PaymentRequest = {
        ...request,
        status: "paid",
        status_entered_at: now,
        finance_action_at: now,
        finance_decline_reason: null,
        updated_at: now,
      };
      return {
        request: next,
        fromStatus,
        toStatus: "paid",
        auditAction: "finance_pay",
        reason: null,
        notify: "paid",
      };
    }

    case "finance_decline": {
      if (actorRole !== "finance") {
        throw new WorkflowError("Only Finance may decline payment", "forbidden");
      }
      assertStatus(request, "fully_approved");
      const reason = requireReason(input.reason);
      const next: PaymentRequest = {
        ...request,
        status: "drafted",
        status_entered_at: now,
        ...resetLanes(request, now),
      };
      return {
        request: next,
        fromStatus,
        toStatus: "drafted",
        auditAction: "finance_decline",
        reason,
        notify: "declined",
      };
    }

    case "file_document": {
      if (actorRole !== "admin") {
        throw new WorkflowError("Only Admin may file documents", "forbidden");
      }
      assertStatus(request, "paid");
      const next: PaymentRequest = {
        ...request,
        status: "filed",
        status_entered_at: now,
        updated_at: now,
      };
      return {
        request: next,
        fromStatus,
        toStatus: "filed",
        auditAction: "file_document",
        reason: null,
        notify: "filed",
      };
    }

    case "cancel_request": {
      const reason = input.reason?.trim() ? input.reason.trim() : null;
      if (actorRole === "requestor") {
        requireOwner(request, actorId);
        if (request.status !== "drafted" && request.status !== "submitted") {
          throw new WorkflowError(
            "Requestor may cancel only while drafted or submitted",
            "invalid_state",
          );
        }
      } else if (actorRole === "admin") {
        if (
          request.status !== "drafted" &&
          request.status !== "submitted" &&
          request.status !== "fully_approved"
        ) {
          throw new WorkflowError("Admin may cancel only pre-Paid requests", "invalid_state");
        }
      } else {
        throw new WorkflowError("Only Requestor or Admin may cancel", "forbidden");
      }
      const next: PaymentRequest = {
        ...request,
        status: "cancelled",
        status_entered_at: now,
        updated_at: now,
      };
      return {
        request: next,
        fromStatus,
        toStatus: "cancelled",
        auditAction: "cancel_request",
        reason,
        notify: "cancelled",
      };
    }

    case "admin_note": {
      if (actorRole !== "admin") {
        throw new WorkflowError("Only Admin may add audit notes", "forbidden");
      }
      const reason = requireReason(input.reason, "Note");
      return {
        request: { ...request, updated_at: now },
        fromStatus,
        toStatus: fromStatus,
        auditAction: "admin_note",
        reason,
        notify: null,
      };
    }

    default: {
      const _exhaustive: never = action;
      throw new WorkflowError(`Unknown action ${_exhaustive}`, "validation");
    }
  }
}

/** Simulate concurrent dual approval: both start from same snapshot; second must see first's lane. */
export function applyConcurrentApprovals(
  base: PaymentRequest,
  order: ("approver_1" | "approver_2")[],
): PaymentRequest {
  let current = structuredClone(base);
  for (const who of order) {
    if (who === "approver_1") {
      current = applyTransition({
        request: current,
        action: "approver_1_approve",
        actorRole: "approver_1",
        actorId: "approver_1",
      }).request;
    } else {
      current = applyTransition({
        request: current,
        action: "approver_2_approve",
        actorRole: "approver_2",
        actorId: "approver_2",
      }).request;
    }
  }
  return current;
}

export function canEditRequest(request: PaymentRequest, role: AppRole, userId: string): boolean {
  return (
    request.status === "drafted" &&
    request.requestor_id === userId &&
    canActAsRequestor(role)
  );
}

export function canCancelRequest(
  request: PaymentRequest,
  role: AppRole,
  userId: string,
): boolean {
  if (request.status === "paid" || request.status === "filed" || request.status === "cancelled") {
    return false;
  }
  if (role === "admin") {
    return (
      request.status === "drafted" ||
      request.status === "submitted" ||
      request.status === "fully_approved"
    );
  }
  if (role === "requestor" && request.requestor_id === userId) {
    return request.status === "drafted" || request.status === "submitted";
  }
  return false;
}

export function queueFilter(
  status: RequestStatus,
  role: AppRole,
  approver1Status?: LaneStatus,
  approver2Status?: LaneStatus,
): boolean {
  if (role === "approver_1") {
    return status === "submitted" && (approver1Status ?? "pending") === "pending";
  }
  if (role === "approver_2") {
    return status === "submitted" && (approver2Status ?? "pending") === "pending";
  }
  if (role === "finance") return status === "fully_approved";
  if (role === "admin") return status === "paid";
  return false;
}
