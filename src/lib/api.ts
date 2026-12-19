import { sortAuditEventsAsc } from "./auditOrder";
import { mapCreatePaymentRequestError } from "./createRequestGuard";
import { buildNotifyInit, safeAwaitNotify } from "./notifyClient";
import { API } from "./paths";
import { supabase } from "./supabase";
import type {
  AppRole,
  AuditEvent,
  PaymentRequest,
  PaymentRequestInput,
  PaymentType,
  Profile,
  RegistrationRequest,
  RequestAttachment,
  WorkflowAction,
} from "./types";
import {
  countByKind,
  type AttachmentKind,
  validateUploadFile,
} from "./uploadLimits";

export async function fetchProfile(userId: string): Promise<Profile | null> {
  const { data, error } = await supabase
    .from("profiles")
    .select("*")
    .eq("id", userId)
    .maybeSingle();
  if (error) throw error;
  return data as Profile | null;
}

/** Own pending self-registration row (RLS: email match + status pending). */
export async function fetchPendingRegistration(
  email: string,
): Promise<Pick<RegistrationRequest, "id" | "email" | "status" | "created_at"> | null> {
  const normalized = email.trim().toLowerCase();
  if (!normalized) return null;
  const { data, error } = await supabase
    .from("registration_requests")
    .select("id,email,status,created_at")
    .eq("status", "pending")
    .ilike("email", normalized)
    .maybeSingle();
  if (error) throw error;
  return data as Pick<RegistrationRequest, "id" | "email" | "status" | "created_at"> | null;
}

export async function listProfiles(): Promise<Profile[]> {
  const { data, error } = await supabase.from("profiles").select("*").order("full_name");
  if (error) throw error;
  return (data ?? []) as Profile[];
}

export async function setUserRole(userId: string, role: Profile["role"]): Promise<Profile> {
  const { data, error } = await supabase.rpc("admin_set_role", {
    p_user_id: userId,
    p_role: role,
  });
  if (error) throw error;
  return data as Profile;
}

export type InviteUserResult = {
  ok: true;
  email: string;
  role: Profile["role"];
  mode: "invite" | "recovery";
  emailSent: boolean;
};

async function adminBearerToken(): Promise<string> {
  const { data: sessionData, error: sessionError } = await supabase.auth.getSession();
  if (sessionError) throw sessionError;
  const token = sessionData.session?.access_token;
  if (!token) throw new Error("Not signed in");
  return token;
}

/** Admin invite: records `kruispad.invites` and provisions Auth user (email to set password). */
export async function inviteUser(
  email: string,
  fullName: string,
  role: Profile["role"],
): Promise<InviteUserResult> {
  const token = await adminBearerToken();

  const res = await fetch(API.invite, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Authorization: `Bearer ${token}`,
    },
    body: JSON.stringify({ email, fullName, role }),
  });

  const body = (await res.json().catch(() => ({}))) as {
    error?: string;
    ok?: boolean;
    email?: string;
    role?: Profile["role"];
    mode?: "invite" | "recovery";
    emailSent?: boolean;
  };

  if (!res.ok) {
    throw new Error(body.error ?? `Invite failed (${res.status})`);
  }

  return {
    ok: true,
    email: body.email ?? email,
    role: body.role ?? role,
    mode: body.mode ?? "invite",
    emailSent: body.emailSent ?? true,
  };
}

export type RegisterSubmitResult = {
  ok: true;
  status: "pending" | "already_pending" | "already_active";
};

/** Public self-registration request (pending until admin approves). */
export async function submitRegistration(
  email: string,
  fullName: string,
  note: string,
): Promise<RegisterSubmitResult> {
  const res = await fetch(API.register, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ email, fullName, note }),
  });
  const body = (await res.json().catch(() => ({}))) as {
    error?: string;
    ok?: boolean;
    status?: RegisterSubmitResult["status"];
  };
  if (!res.ok) {
    if (body.error === "rate_limited") {
      throw new Error("Too many requests. Wait a minute and try again.");
    }
    throw new Error(body.error ?? `Registration failed (${res.status})`);
  }
  return { ok: true, status: body.status ?? "pending" };
}

export async function listPendingRegistrations(): Promise<RegistrationRequest[]> {
  const { data, error } = await supabase
    .from("registration_requests")
    .select("*")
    .eq("status", "pending")
    .order("created_at", { ascending: true });
  if (error) throw error;
  return (data ?? []) as RegistrationRequest[];
}

export type RegistrationDecisionResult =
  | {
      ok: true;
      action: "approve";
      email: string;
      role: AppRole;
      mode: "invite" | "recovery";
      emailSent: boolean;
    }
  | { ok: true; action: "decline"; email: string };

export async function decideRegistration(
  id: string,
  action: "approve" | "decline",
  role: AppRole = "requestor",
): Promise<RegistrationDecisionResult> {
  const token = await adminBearerToken();
  const res = await fetch(API.registrations, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Authorization: `Bearer ${token}`,
    },
    body: JSON.stringify({ id, action, role }),
  });
  const body = (await res.json().catch(() => ({}))) as RegistrationDecisionResult & {
    error?: string;
  };
  if (!res.ok) {
    throw new Error(body.error ?? `Decision failed (${res.status})`);
  }
  return body;
}

export type RemoveUserResult =
  | {
      ok: true;
      outcome: "deleted";
      userId: string;
      email: string;
      fullName: string;
    }
  | {
      ok: true;
      outcome: "deactivated";
      userId: string;
      email: string;
      fullName: string;
      reason: string;
    };

function mapRemoveUserError(code: string | undefined, status: number): string {
  switch (code) {
    case "cannot_remove_self":
      return "You cannot remove your own account.";
    case "cannot_remove_last_admin":
      return "Cannot remove the last active admin.";
    case "not_found":
      return "User not found.";
    case "forbidden":
      return "Admin access required.";
    default:
      return code ?? `Remove failed (${status})`;
  }
}

/** Admin remove: hard-delete unused accounts, or deactivate when history exists. */
export async function removeUser(userId: string): Promise<RemoveUserResult> {
  const token = await adminBearerToken();
  const res = await fetch(API.removeUser, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Authorization: `Bearer ${token}`,
    },
    body: JSON.stringify({ userId }),
  });
  const body = (await res.json().catch(() => ({}))) as RemoveUserResult & {
    error?: string;
  };
  if (!res.ok) {
    throw new Error(mapRemoveUserError(body.error, res.status));
  }
  return body;
}

export type UpdateUserResult = {
  ok: true;
  profile: Profile;
};

function mapUpdateUserError(code: string | undefined, status: number): string {
  switch (code) {
    case "full_name_required":
      return "Full name is required.";
    case "invalid_email":
      return "Enter a valid email address.";
    case "invalid_role":
      return "Choose a valid role.";
    case "invalid_status":
      return "Choose Active or Inactive.";
    case "invalid_user_id":
      return "User is required.";
    case "not_found":
      return "User not found.";
    case "cannot_lock_out_self":
      return "You cannot deactivate yourself or remove your own Admin role.";
    case "cannot_demote_last_admin":
      return "Cannot deactivate or demote the last active admin.";
    case "email_already_in_use":
      return "That email is already in use by another account.";
    case "forbidden":
      return "Admin access required.";
    case "unauthorized":
      return "Sign in again to continue.";
    default:
      return code ?? `Update failed (${status})`;
  }
}

/** Admin edit: sync auth.users + kruispad.profiles (name, email, role, active). */
export async function updateUser(input: {
  userId: string;
  fullName: string;
  email: string;
  role: Profile["role"];
  isActive: boolean;
}): Promise<UpdateUserResult> {
  const token = await adminBearerToken();
  const res = await fetch(API.updateUser, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Authorization: `Bearer ${token}`,
    },
    body: JSON.stringify(input),
  });
  const body = (await res.json().catch(() => ({}))) as UpdateUserResult & {
    error?: string;
  };
  if (!res.ok) {
    throw new Error(mapUpdateUserError(body.error, res.status));
  }
  return body;
}

export async function createRequest(input: PaymentRequestInput): Promise<PaymentRequest> {
  const { data, error } = await supabase.rpc("create_payment_request", {
    p_date_requested: input.date_requested,
    p_beneficiary_name: input.beneficiary_name,
    p_payment_type: input.payment_type,
    p_description: input.description,
    p_amount: input.amount,
  });
  if (error) throw mapCreatePaymentRequestError(error.message);
  return data as PaymentRequest;
}

export async function saveRequest(
  id: string,
  input: PaymentRequestInput,
): Promise<PaymentRequest> {
  const { data, error } = await supabase.rpc("save_payment_request", {
    p_id: id,
    p_date_requested: input.date_requested,
    p_beneficiary_name: input.beneficiary_name,
    p_payment_type: input.payment_type,
    p_description: input.description,
    p_amount: input.amount,
  });
  if (error) throw error;
  return data as PaymentRequest;
}

export async function listMyRequests(userId: string): Promise<PaymentRequest[]> {
  const { data, error } = await supabase
    .from("payment_requests")
    .select("*")
    .eq("requestor_id", userId)
    .order("updated_at", { ascending: false });
  if (error) throw error;
  return (data ?? []) as PaymentRequest[];
}

export async function listByStatus(status: PaymentRequest["status"]): Promise<PaymentRequest[]> {
  const { data, error } = await supabase
    .from("payment_requests")
    .select("*")
    .eq("status", status)
    .order("updated_at", { ascending: false });
  if (error) throw error;
  return (data ?? []) as PaymentRequest[];
}

export async function listAllRequests(): Promise<PaymentRequest[]> {
  const { data, error } = await supabase
    .from("payment_requests")
    .select("*")
    .order("updated_at", { ascending: false });
  if (error) throw error;
  return (data ?? []) as PaymentRequest[];
}

export async function getRequest(id: string): Promise<PaymentRequest | null> {
  const { data, error } = await supabase
    .from("payment_requests")
    .select("*")
    .eq("id", id)
    .maybeSingle();
  if (error) throw error;
  if (!data) return null;
  return data as PaymentRequest;
}

export async function listAttachments(requestId: string): Promise<RequestAttachment[]> {
  const { data, error } = await supabase
    .from("request_attachments")
    .select("*")
    .eq("request_id", requestId)
    .order("created_at");
  if (error) throw error;
  return (data ?? []) as RequestAttachment[];
}

export async function listAudit(requestId: string): Promise<AuditEvent[]> {
  const { data, error } = await supabase
    .from("audit_events")
    .select("*")
    .eq("request_id", requestId)
    .order("created_at", { ascending: true });
  if (error) throw error;
  // Deterministic equal-timestamp order (finance_pay before file_document).
  return sortAuditEventsAsc((data ?? []) as AuditEvent[]);
}

export async function uploadAttachment(
  requestId: string,
  userId: string,
  file: File,
  kind: AttachmentKind = "request",
): Promise<RequestAttachment> {
  const existing = await listAttachments(requestId);
  const counts = countByKind(existing.map((a) => ({ kind: a.attachment_kind })));
  const check = validateUploadFile({
    contentType: file.type,
    byteSize: file.size,
    kind,
    existingRequestCount: counts.request,
    existingPopCount: counts.pop,
  });
  if (!check.ok) throw new Error(check.error);

  const safeName = file.name.replace(/[^\w.-]+/g, "_");
  const path = `${userId}/${requestId}/${crypto.randomUUID()}-${safeName}`;
  const { error: uploadError } = await supabase.storage
    .from("kruispad-attachments")
    .upload(path, file, { contentType: file.type, upsert: false });
  if (uploadError) throw uploadError;

  const { data, error } = await supabase.rpc("register_attachment", {
    p_request_id: requestId,
    p_storage_path: path,
    p_file_name: file.name,
    p_content_type: file.type,
    p_byte_size: file.size,
    p_kind: kind,
  });
  if (error) throw error;
  return data as RequestAttachment;
}

export async function transition(
  action: WorkflowAction,
  requestId: string,
  reason?: string,
): Promise<PaymentRequest> {
  const map: Partial<Record<WorkflowAction, string>> = {
    submit: "submit_payment_request",
    approver_1_approve: "approver_1_approve",
    approver_1_decline: "approver_1_decline",
    approver_2_approve: "approver_2_approve",
    approver_2_decline: "approver_2_decline",
    finance_pay: "finance_pay",
    finance_decline: "finance_decline",
    cancel_request: "cancel_request",
    admin_note: "admin_add_note",
  };

  if (action === "save_draft") {
    throw new Error("Use saveRequest for draft saves");
  }
  if (action === "file_document") {
    throw new Error("Filing is automatic on Paid");
  }

  const fn = map[action];
  if (!fn) throw new Error(`Unsupported action ${action}`);

  const needsReason =
    action === "approver_1_decline" ||
    action === "approver_2_decline" ||
    action === "finance_decline" ||
    action === "cancel_request" ||
    action === "admin_note";

  const args =
    action === "admin_note"
      ? { p_id: requestId, p_note: reason }
      : needsReason
        ? { p_id: requestId, p_reason: reason }
        : { p_id: requestId };

  const { data, error } = await supabase.rpc(fn, args);
  if (error) throw error;

  // Await notify so the serverless function runs before the tab navigates away.
  // Failures must not roll back the transition.
  const { data: sessionData } = await supabase.auth.getSession();
  const accessToken = sessionData.session?.access_token;
  const notifyHeaders: Record<string, string> = {
    "Content-Type": "application/json",
  };
  if (accessToken) {
    notifyHeaders.Authorization = `Bearer ${accessToken}`;
  }
  await safeAwaitNotify((signal) =>
    fetch(API.notify, buildNotifyInit({ requestId }, notifyHeaders, signal)),
  );

  return data as PaymentRequest;
}

export type DashboardStats = {
  pending: number;
  approvedThisMonth: number;
  /** Paid + Filed amounts — recorded, not reconciled (ADR-0008). */
  totalSpendZar: number;
};

export type StuckRequestRow = {
  id: string;
  beneficiary_name: string;
  amount: number;
  status: PaymentRequest["status"];
  status_entered_at: string;
  days_waiting: number;
};

/** Admin stuck list: open requests waiting ≥7 days (CT-12). */
export async function listStuckRequests(): Promise<StuckRequestRow[]> {
  const { data, error } = await supabase
    .from("payment_requests")
    .select("id,beneficiary_name,amount,status,status_entered_at,approver_1_status,approver_2_status")
    .in("status", ["submitted", "fully_approved", "paid"])
    .order("status_entered_at", { ascending: true });
  if (error) throw error;

  const now = Date.now();
  const rows: StuckRequestRow[] = [];
  for (const raw of data ?? []) {
    const row = raw as PaymentRequest & {
      beneficiary_name: string;
      amount: number;
    };
    const entered = new Date(row.status_entered_at).getTime();
    const days = Math.floor((now - entered) / (24 * 60 * 60 * 1000));
    if (days < 7) continue;
    if (row.status === "submitted") {
      if (row.approver_1_status !== "pending" && row.approver_2_status !== "pending") continue;
    }
    rows.push({
      id: row.id,
      beneficiary_name: row.beneficiary_name,
      amount: Number(row.amount),
      status: row.status,
      status_entered_at: row.status_entered_at,
      days_waiting: days,
    });
  }
  return rows;
}

export async function dashboardStats(
  role: Profile["role"],
  userId: string,
): Promise<DashboardStats> {
  let pendingQuery = supabase.from("payment_requests").select("id", { count: "exact", head: true });
  if (role === "requestor") {
    pendingQuery = pendingQuery.eq("requestor_id", userId).in("status", ["drafted", "submitted"]);
  } else if (role === "approver_1") {
    pendingQuery = pendingQuery.eq("status", "submitted").eq("approver_1_status", "pending");
  } else if (role === "approver_2") {
    pendingQuery = pendingQuery.eq("status", "submitted").eq("approver_2_status", "pending");
  } else if (role === "finance") {
    pendingQuery = pendingQuery.eq("status", "fully_approved");
  } else if (role === "admin") {
    pendingQuery = pendingQuery.eq("status", "paid");
  }

  const start = new Date();
  start.setDate(1);
  start.setHours(0, 0, 0, 0);

  const approvedQuery = supabase
    .from("payment_requests")
    .select("id", { count: "exact", head: true })
    .in("status", ["fully_approved", "paid", "filed"])
    .gte("updated_at", start.toISOString());

  const spendQuery = supabase
    .from("payment_requests")
    .select("amount")
    .in("status", ["paid", "filed"]);

  const [pending, approved, spend] = await Promise.all([pendingQuery, approvedQuery, spendQuery]);
  if (pending.error) throw pending.error;
  if (approved.error) throw approved.error;
  if (spend.error) throw spend.error;

  const totalSpendZar = (spend.data ?? []).reduce(
    (sum, row) => sum + Number((row as { amount: number }).amount),
    0,
  );

  return {
    pending: pending.count ?? 0,
    approvedThisMonth: approved.count ?? 0,
    totalSpendZar,
  };
}

export function todayIsoDate(): string {
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone: "Africa/Johannesburg",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).formatToParts(new Date());
  const y = parts.find((p) => p.type === "year")?.value;
  const m = parts.find((p) => p.type === "month")?.value;
  const d = parts.find((p) => p.type === "day")?.value;
  return `${y}-${m}-${d}`;
}

export type { PaymentType };
