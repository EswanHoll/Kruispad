import type { AdminClient } from "../_supabaseAdmin.js";

export const APP_ROLES = [
  "viewer",
  "requestor",
  "approver_1",
  "approver_2",
  "finance",
  "admin",
] as const;

export type InviteRole = (typeof APP_ROLES)[number];

export type InviteInput = {
  email: string;
  fullName?: string;
  role?: string;
};

export type InviteResult = {
  ok: true;
  email: string;
  role: InviteRole;
  mode: "invite" | "recovery";
  emailSent: boolean;
};

export function normalizeInviteEmail(email: string): string {
  return email.trim().toLowerCase();
}

export function parseInviteBody(body: unknown): {
  email: string;
  fullName: string;
  role: InviteRole;
} {
  const raw = (typeof body === "string" ? JSON.parse(body) : body) as InviteInput | null;
  const email = normalizeInviteEmail(raw?.email ?? "");
  if (!email || !email.includes("@")) {
    throw new Error("invalid_email");
  }
  const roleRaw = (raw?.role ?? "requestor").trim();
  if (!APP_ROLES.includes(roleRaw as InviteRole)) {
    throw new Error("invalid_role");
  }
  const role = roleRaw as InviteRole;
  const fullName = (raw?.fullName ?? "").trim() || email.split("@")[0] || email;
  return { email, fullName, role };
}

export function isAlreadyRegisteredError(message: string): boolean {
  return /already|registered|exists|duplicate/i.test(message);
}

export type InviteDeps = {
  /** Record/upsert pending invite via admin_invite_user (caller JWT). */
  recordInvite: (email: string, fullName: string, role: InviteRole) => Promise<void>;
  /** Service-role Auth admin. */
  admin: AdminClient;
  redirectTo: string;
};

/**
 * 1) Upsert `kruispad.invites`
 * 2) inviteUserByEmail (creates Auth user → trigger creates profile)
 * 3) If Auth user already exists: ensure profile from invite, send recovery email
 */
export async function provisionInvitedAccount(
  deps: InviteDeps,
  input: { email: string; fullName: string; role: InviteRole },
): Promise<InviteResult> {
  const { email, fullName, role } = input;
  await deps.recordInvite(email, fullName, role);

  const { error: inviteError } = await deps.admin.auth.admin.inviteUserByEmail(email, {
    redirectTo: deps.redirectTo,
    data: { full_name: fullName },
  });

  if (!inviteError) {
    return { ok: true, email, role, mode: "invite", emailSent: true };
  }

  if (!isAlreadyRegisteredError(inviteError.message)) {
    throw new Error(inviteError.message);
  }

  await ensureProfileForExistingAuthUser(deps.admin, { email, fullName, role });

  const { error: resetError } = await deps.admin.auth.resetPasswordForEmail(email, {
    redirectTo: deps.redirectTo,
  });
  if (resetError) {
    throw new Error(resetError.message);
  }

  return { ok: true, email, role, mode: "recovery", emailSent: true };
}

async function ensureProfileForExistingAuthUser(
  admin: AdminClient,
  opts: { email: string; fullName: string; role: InviteRole },
): Promise<void> {
  const { data: linkData, error: linkError } = await admin.auth.admin.generateLink({
    type: "recovery",
    email: opts.email,
  });
  if (linkError || !linkData.user) {
    // Invite row is recorded; Auth lookup failed — surface clearly.
    throw new Error(linkError?.message ?? "auth_user_lookup_failed");
  }

  const userId = linkData.user.id;
  const { data: existing } = await admin
    .from("profiles")
    .select("id")
    .eq("id", userId)
    .maybeSingle();
  if (existing) return;

  const { error: insertError } = await admin.from("profiles").insert({
    id: userId,
    email: opts.email,
    full_name: opts.fullName,
    role: opts.role,
    is_active: true,
  });
  if (insertError) throw new Error(insertError.message);

  await admin
    .from("invites")
    .update({ consumed_at: new Date().toISOString() })
    .eq("email", opts.email)
    .is("consumed_at", null);
}
