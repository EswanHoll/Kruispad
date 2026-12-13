export type AppRole =
  | "viewer"
  | "requestor"
  | "approver_1"
  | "approver_2"
  | "finance"
  | "admin";

/** Roles that may hold at most one active profile. */
export const EXCLUSIVE_ROLES = ["approver_1", "approver_2", "finance"] as const;
export type ExclusiveRole = (typeof EXCLUSIVE_ROLES)[number];

export function isExclusiveRole(role: AppRole): role is ExclusiveRole {
  return (EXCLUSIVE_ROLES as readonly string[]).includes(role);
}

/** Roles that cannot create/submit/amend requests (role exclusivity). */
export function canActAsRequestor(role: AppRole): boolean {
  return role === "requestor" || role === "admin";
}

export type RegistrationStatus = "pending" | "approved" | "declined";

export interface RegistrationRequest {
  id: string;
  email: string;
  full_name: string;
  note: string;
  status: RegistrationStatus;
  requested_role: AppRole;
  assigned_role: AppRole | null;
  reviewed_by: string | null;
  reviewed_at: string | null;
  created_at: string;
}

export type RequestStatus =
  | "drafted"
  | "submitted"
  | "fully_approved"
  | "paid"
  | "filed"
  | "cancelled";

export type LaneStatus = "pending" | "approved" | "declined";

export type PaymentType = "expense" | "maintenance" | "donation";

export type WorkflowAction =
  | "save_draft"
  | "submit"
  | "approver_1_approve"
  | "approver_1_decline"
  | "approver_2_approve"
  | "approver_2_decline"
  | "finance_pay"
  | "finance_decline"
  | "file_document"
  | "cancel_request"
  | "admin_note";

export interface Profile {
  id: string;
  email: string;
  full_name: string;
  role: AppRole;
  is_active: boolean;
  created_at: string;
  updated_at: string;
}

export interface PaymentRequest {
  id: string;
  requestor_id: string;
  date_requested: string;
  beneficiary_name: string;
  payment_type: PaymentType;
  description: string;
  amount: number;
  status: RequestStatus;
  /** When the request entered the current status (reminder / stuck clock). */
  status_entered_at: string;
  approver_1_status: LaneStatus;
  approver_1_action_at: string | null;
  approver_1_decline_reason: string | null;
  approver_2_status: LaneStatus;
  approver_2_action_at: string | null;
  approver_2_decline_reason: string | null;
  finance_action_at: string | null;
  finance_decline_reason: string | null;
  created_at: string;
  updated_at: string;
}

/** Viewer-safe summary — amounts & status only (CT-8). */
export type PaymentRequestSummary = Pick<
  PaymentRequest,
  | "id"
  | "beneficiary_name"
  | "payment_type"
  | "amount"
  | "status"
  | "date_requested"
  | "created_at"
  | "updated_at"
>;

export type AttachmentKind = "request" | "pop";

export interface RequestAttachment {
  id: string;
  request_id: string;
  storage_path: string;
  file_name: string;
  content_type: string;
  byte_size: number;
  uploaded_by: string;
  attachment_kind: AttachmentKind;
  created_at: string;
}

export interface AuditEvent {
  id: string;
  request_id: string | null;
  actor_id: string | null;
  action: string;
  from_status: RequestStatus | null;
  to_status: RequestStatus | null;
  reason: string | null;
  payload: Record<string, unknown>;
  created_at: string;
}

export interface PaymentRequestInput {
  date_requested: string;
  beneficiary_name: string;
  payment_type: PaymentType;
  description: string;
  amount: number;
}

export const STATUS_LABELS: Record<RequestStatus, string> = {
  drafted: "01 Drafted",
  submitted: "02 Submitted",
  fully_approved: "03 Fully Approved",
  paid: "04 Paid",
  filed: "05 Filed",
  cancelled: "Cancelled",
};

export const ROLE_LABELS: Record<AppRole, string> = {
  viewer: "View-only",
  requestor: "Requestor",
  approver_1: "Approver 1",
  approver_2: "Approver 2",
  finance: "Finance",
  admin: "Admin",
};

export const PAYMENT_TYPE_LABELS: Record<PaymentType, string> = {
  expense: "Expense",
  maintenance: "Maintenance",
  donation: "Donation",
};
