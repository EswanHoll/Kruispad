import {
  APP_ROLES,
  friendlyProvisionError,
  provisionInvitedAccount,
  type InviteRole,
} from "./inviteLogic.js";
import type { AdminClient } from "../_supabaseAdmin.js";
import { brandedHtml, sendSimpleMail } from "../_sendgrid.js";

export type RegistrationAction = "approve" | "decline";

export type RegistrationDecisionInput = {
  id: string;
  action: RegistrationAction;
  role?: string;
};

export function parseRegistrationDecisionBody(body: unknown): {
  id: string;
  action: RegistrationAction;
  role: InviteRole;
} {
  const raw = (
    typeof body === "string" ? JSON.parse(body) : body
  ) as RegistrationDecisionInput | null;
  const id = (raw?.id ?? "").trim();
  if (!id) throw new Error("invalid_id");

  const action = raw?.action;
  if (action !== "approve" && action !== "decline") {
    throw new Error("invalid_action");
  }

  const roleRaw = (raw?.role ?? "requestor").trim();
  if (!APP_ROLES.includes(roleRaw as InviteRole)) {
    throw new Error("invalid_role");
  }

  return { id, action, role: roleRaw as InviteRole };
}

export type RegistrationDecisionDeps = {
  admin: AdminClient;
  reviewerId: string;
  redirectTo: string;
  appBaseUrl: string;
  /** Record invite using caller JWT (admin_invite_user RPC). */
  recordInvite: (email: string, fullName: string, role: InviteRole) => Promise<void>;
};

export type RegistrationDecisionResult =
  | {
      ok: true;
      action: "approve";
      email: string;
      role: InviteRole;
      mode: "invite" | "recovery";
      emailSent: boolean;
      /** True when this call found an already-approved row and skipped re-provision. */
      idempotent?: boolean;
    }
  | { ok: true; action: "decline"; email: string };

type RegistrationRow = {
  id: string;
  email: string;
  full_name: string;
  note: string;
  status: string;
  assigned_role: InviteRole | null;
};

export async function decideRegistrationRequest(
  deps: RegistrationDecisionDeps,
  input: { id: string; action: RegistrationAction; role: InviteRole },
): Promise<RegistrationDecisionResult> {
  const { data: row, error } = await deps.admin
    .from("registration_requests")
    .select("id,email,full_name,note,status,assigned_role")
    .eq("id", input.id)
    .maybeSingle();

  if (error) throw new Error(error.message);
  if (!row) throw new Error("not_found");

  const request = row as RegistrationRow;

  if (input.action === "decline") {
    if (request.status !== "pending") {
      throw new Error("not_pending");
    }
    const { error: updateError } = await deps.admin
      .from("registration_requests")
      .update({
        status: "declined",
        reviewed_by: deps.reviewerId,
        reviewed_at: new Date().toISOString(),
        assigned_role: null,
      })
      .eq("id", request.id)
      .eq("status", "pending");
    if (updateError) throw new Error(updateError.message);

    await sendDeclineEmail(request.email, request.full_name, deps.appBaseUrl).catch(
      () => undefined,
    );

    return { ok: true, action: "decline", email: request.email };
  }

  // Approve — idempotent: already approved → success without re-email.
  if (request.status === "approved") {
    const role = (request.assigned_role ?? input.role) as InviteRole;
    return {
      ok: true,
      action: "approve",
      email: request.email,
      role,
      mode: "invite",
      emailSent: false,
      idempotent: true,
    };
  }

  if (request.status !== "pending") {
    throw new Error("not_pending");
  }

  // Claim pending → approved before provisioning so concurrent Approves
  // cannot double-send. Roll back to pending if provision fails.
  const reviewedAt = new Date().toISOString();
  const { data: claimed, error: claimError } = await deps.admin
    .from("registration_requests")
    .update({
      status: "approved",
      assigned_role: input.role,
      reviewed_by: deps.reviewerId,
      reviewed_at: reviewedAt,
    })
    .eq("id", request.id)
    .eq("status", "pending")
    .select("id,email,full_name,assigned_role")
    .maybeSingle();

  if (claimError) throw new Error(claimError.message);

  if (!claimed) {
    const { data: raced } = await deps.admin
      .from("registration_requests")
      .select("id,email,status,assigned_role")
      .eq("id", request.id)
      .maybeSingle();
    if (raced && (raced as RegistrationRow).status === "approved") {
      const role = ((raced as RegistrationRow).assigned_role ?? input.role) as InviteRole;
      return {
        ok: true,
        action: "approve",
        email: (raced as RegistrationRow).email,
        role,
        mode: "invite",
        emailSent: false,
        idempotent: true,
      };
    }
    throw new Error("not_pending");
  }

  try {
    const provisioned = await provisionInvitedAccount(
      {
        admin: deps.admin,
        redirectTo: deps.redirectTo,
        recordInvite: deps.recordInvite,
      },
      {
        email: request.email,
        fullName: request.full_name,
        role: input.role,
      },
    );

    return {
      ok: true,
      action: "approve",
      email: provisioned.email,
      role: provisioned.role,
      mode: provisioned.mode,
      emailSent: provisioned.emailSent,
    };
  } catch (err) {
    await deps.admin
      .from("registration_requests")
      .update({
        status: "pending",
        assigned_role: null,
        reviewed_by: null,
        reviewed_at: null,
      })
      .eq("id", request.id)
      .eq("status", "approved")
      .eq("reviewed_at", reviewedAt);

    const message = err instanceof Error ? err.message : "decision_failed";
    throw new Error(friendlyProvisionError(message));
  }
}

async function sendDeclineEmail(
  email: string,
  fullName: string,
  baseUrl: string,
): Promise<void> {
  const loginUrl = `${baseUrl.replace(/\/$/, "")}/login`;
  const greeting = fullName ? `Hi ${fullName},` : "Hi,";
  const text = [
    greeting,
    "",
    "Thank you for requesting access to Kruispad Payment Requests.",
    "An admin reviewed your request and it was not approved at this time.",
    "",
    `If you believe this was a mistake, reply to your church contact or try again later: ${loginUrl}`,
  ].join("\n");

  await sendSimpleMail({
    to: email,
    subject: "Kruispad — access request update",
    text,
    html: brandedHtml({
      title: "Access request update",
      intro: `${escapeHtml(greeting)} Your request was not approved at this time.`,
      button: { label: "Back to sign in", url: loginUrl },
    }),
  });
}

function escapeHtml(value: string): string {
  return value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}
