import type { AppRole, PaymentRequest, PaymentRequestSummary } from "./types";

/** Fields a viewer may see (CT-8). */
export const VIEWER_SUMMARY_KEYS = [
  "id",
  "beneficiary_name",
  "payment_type",
  "amount",
  "status",
  "date_requested",
  "created_at",
  "updated_at",
] as const satisfies readonly (keyof PaymentRequestSummary)[];

export function isViewer(role: AppRole | null | undefined): boolean {
  return role === "viewer";
}

/** Strip description, lanes, decline reasons, and ownership for viewer responses. */
export function toViewerSummary(request: PaymentRequest): PaymentRequestSummary {
  return {
    id: request.id,
    beneficiary_name: request.beneficiary_name,
    payment_type: request.payment_type,
    amount: request.amount,
    status: request.status,
    date_requested: request.date_requested,
    created_at: request.created_at,
    updated_at: request.updated_at,
  };
}

export function redactRequestForRole(
  request: PaymentRequest,
  role: AppRole,
): PaymentRequest | PaymentRequestSummary {
  if (role === "viewer") return toViewerSummary(request);
  return request;
}

/** Viewers must never receive attachment or audit payloads. */
export function viewerMaySeeAttachments(role: AppRole): boolean {
  return role !== "viewer";
}

export function viewerMaySeeAudit(role: AppRole): boolean {
  return role !== "viewer";
}
