import {
  APP_ROLES,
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
    }
  | { ok: true; action: "decline"; email: string };

type RegistrationRow = {
  id: string;
  email: string;
  full_name: string;
  note: string;
  status: string;
};

export async function decideRegistrationRequest(
  deps: RegistrationDecisionDeps,
  input: { id: string; action: RegistrationAction; role: InviteRole },
): Promise<RegistrationDecisionResult> {
  const { data: row, error } = await deps.admin
    .from("registration_requests")
    .select("id,email,full_name,note,status")
    .eq("id", input.id)
    .maybeSingle();

  if (error) throw new Error(error.message);
  if (!row) throw new Error("not_found");

  const request = row as RegistrationRow;
  if (request.status !== "pending") {
    throw new Error("not_pending");
  }

  if (input.action === "decline") {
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

  const { error: approveError } = await deps.admin
    .from("registration_requests")
    .update({
      status: "approved",
      assigned_role: input.role,
      reviewed_by: deps.reviewerId,
      reviewed_at: new Date().toISOString(),
    })
    .eq("id", request.id)
    .eq("status", "pending");
  if (approveError) throw new Error(approveError.message);

  return {
    ok: true,
    action: "approve",
    email: provisioned.email,
    role: provisioned.role,
    mode: provisioned.mode,
    emailSent: provisioned.emailSent,
  };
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
