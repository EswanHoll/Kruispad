import type { AdminClient } from "../_supabaseAdmin.js";
import { APP_ROLES, type InviteRole } from "./inviteLogic.js";
import { countActiveAdmins } from "./removeUserLogic.js";

export type UpdateUserInput = {
  userId: string;
  fullName: string;
  email: string;
  role: InviteRole;
  isActive: boolean;
};

export type UpdateUserDeps = {
  admin: AdminClient;
  actorId: string;
};

export type UpdatedProfile = {
  id: string;
  email: string;
  full_name: string;
  role: InviteRole;
  is_active: boolean;
  created_at: string;
  updated_at: string;
};

export type UpdateUserResult = {
  ok: true;
  profile: UpdatedProfile;
};

type ProfileRow = {
  id: string;
  email: string;
  full_name: string;
  role: InviteRole;
  is_active: boolean;
  created_at: string;
  updated_at: string;
};

type ExclusiveHolder = {
  id: string;
  email: string;
  role: InviteRole;
};

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const EXCLUSIVE_ROLES = new Set<InviteRole>(["approver_1", "approver_2", "finance"]);

export function normalizeUserEmail(email: string): string {
  return email.trim().toLowerCase();
}

export function parseUpdateUserBody(body: unknown): UpdateUserInput {
  const raw = (typeof body === "string" ? JSON.parse(body) : body) as Record<
    string,
    unknown
  > | null;

  const userId = String(raw?.userId ?? "").trim();
  if (!userId) throw new Error("invalid_user_id");

  const fullName = String(raw?.fullName ?? "").trim();
  if (!fullName) throw new Error("full_name_required");

  const email = normalizeUserEmail(String(raw?.email ?? ""));
  if (!email || !EMAIL_RE.test(email)) throw new Error("invalid_email");

  const roleRaw = String(raw?.role ?? "").trim();
  if (!APP_ROLES.includes(roleRaw as InviteRole)) throw new Error("invalid_role");
  const role = roleRaw as InviteRole;

  if (typeof raw?.isActive !== "boolean") throw new Error("invalid_status");

  return {
    userId,
    fullName,
    email,
    role,
    isActive: raw.isActive,
  };
}

export function isDuplicateEmailError(message: string): boolean {
  return /already|registered|exists|duplicate|unique/i.test(message);
}

/**
 * Missing-table guard for admin_actions: ONLY Postgres undefined_table (42P01)
 * or an explicit "does not exist" message. Never match bare "relation …admin_actions"
 * — that also appears in CHECK-constraint violations and must not be swallowed.
 */
export function isMissingAdminActionsTable(error: {
  code?: string | null;
  message?: string | null;
}): boolean {
  if (error.code === "42P01") return true;
  const message = error.message ?? "";
  return /does not exist/i.test(message);
}

/** Plain-English errors for the Users page (never raw snake_case codes). */
export function friendlyUpdateUserError(code: string | undefined, status: number): string {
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
      return code?.trim() ? code : `Update failed (${status})`;
  }
}

export async function updateUserDetails(
  deps: UpdateUserDeps,
  input: UpdateUserInput,
): Promise<UpdateUserResult> {
  // Re-normalize so direct callers (and tests) match the HTTP parse path.
  const userId = input.userId.trim();
  const fullName = input.fullName.trim();
  const email = normalizeUserEmail(input.email);
  const { role, isActive } = input;
  if (!fullName) throw new Error("full_name_required");
  if (!email || !EMAIL_RE.test(email)) throw new Error("invalid_email");

  const { data: profileRaw, error: profileError } = await deps.admin
    .from("profiles")
    .select("id,email,full_name,role,is_active,created_at,updated_at")
    .eq("id", userId)
    .maybeSingle();
  if (profileError) throw new Error(profileError.message);
  if (!profileRaw) throw new Error("not_found");

  const existing = profileRaw as ProfileRow;

  // Self-lockout: caller must keep themselves as an active admin.
  if (userId === deps.actorId) {
    if (!isActive || role !== "admin") {
      throw new Error("cannot_lock_out_self");
    }
  }

  const wasActiveAdmin = existing.role === "admin" && existing.is_active;
  const willBeActiveAdmin = role === "admin" && isActive;
  if (wasActiveAdmin && !willBeActiveAdmin) {
    const otherAdmins = await countActiveAdmins(deps.admin, userId);
    if (otherAdmins < 1) {
      throw new Error("cannot_demote_last_admin");
    }
  }

  const emailChanged = normalizeUserEmail(existing.email) !== email;
  const nameChanged = existing.full_name !== fullName;
  const statusChanged = existing.is_active !== isActive;
  const roleChanged = existing.role !== role;

  // Case-insensitive profiles collision before Auth / profile writes.
  if (emailChanged) {
    const { data: collision, error: collisionError } = await deps.admin
      .from("profiles")
      .select("id")
      .ilike("email", email)
      .neq("id", userId)
      .maybeSingle();
    if (collisionError) throw new Error(collisionError.message);
    if (collision) throw new Error("email_already_in_use");
  }

  // Auth first so a duplicate-email failure never leaves profiles out of sync.
  if (emailChanged || nameChanged || statusChanged) {
    const authPatch: {
      email?: string;
      email_confirm?: boolean;
      user_metadata?: { full_name: string };
      ban_duration?: string;
    } = {};

    if (emailChanged) {
      authPatch.email = email;
      authPatch.email_confirm = true;
    }
    if (nameChanged || emailChanged) {
      authPatch.user_metadata = { full_name: fullName };
    }
    if (statusChanged) {
      // Match remove-user: ban inactive accounts so they cannot obtain a session.
      authPatch.ban_duration = isActive ? "none" : "876600h";
    }

    const { error: authError } = await deps.admin.auth.admin.updateUserById(userId, authPatch);
    if (authError) {
      if (emailChanged && isDuplicateEmailError(authError.message)) {
        throw new Error("email_already_in_use");
      }
      throw new Error(authError.message);
    }
  }

  const demotedHolders: ExclusiveHolder[] = [];

  // Exclusive roles: demote any other active holder before assigning.
  if (isActive && EXCLUSIVE_ROLES.has(role)) {
    const { data: priorHolders, error: priorError } = await deps.admin
      .from("profiles")
      .select("id,email,role")
      .eq("role", role)
      .eq("is_active", true)
      .neq("id", userId);
    if (priorError) {
      await rollbackAuth(deps, existing, emailChanged, nameChanged, statusChanged);
      throw new Error(priorError.message);
    }
    for (const prior of (priorHolders ?? []) as ExclusiveHolder[]) {
      const { error: demoteError } = await deps.admin
        .from("profiles")
        .update({ role: "requestor", updated_at: new Date().toISOString() })
        .eq("id", prior.id);
      if (demoteError) {
        await rollbackExclusiveHolders(deps, demotedHolders);
        await rollbackAuth(deps, existing, emailChanged, nameChanged, statusChanged);
        throw new Error(demoteError.message);
      }
      demotedHolders.push(prior);
      await recordAdminAction(deps.admin, {
        actorId: deps.actorId,
        action: "user_role_demoted",
        targetUserId: prior.id,
        targetEmail: prior.email,
        detail: {
          from_role: role,
          to_role: "requestor",
          reason: "exclusive_role_reassignment",
          reassigned_to: userId,
        },
      });
    }
  }

  const { data: updatedRaw, error: updateError } = await deps.admin
    .from("profiles")
    .update({
      email,
      full_name: fullName,
      role,
      is_active: isActive,
      updated_at: new Date().toISOString(),
    })
    .eq("id", userId)
    .select("id,email,full_name,role,is_active,created_at,updated_at")
    .maybeSingle();

  if (updateError || !updatedRaw) {
    await rollbackExclusiveHolders(deps, demotedHolders);
    await rollbackAuth(deps, existing, emailChanged, nameChanged, statusChanged);
    throw new Error(updateError?.message ?? "update_failed");
  }

  const profile = updatedRaw as UpdatedProfile;

  // Profile save already committed — audit failures must not flip the HTTP result.
  if (emailChanged || nameChanged || roleChanged || statusChanged) {
    await recordAdminAction(deps.admin, {
      actorId: deps.actorId,
      action: "user_updated",
      targetUserId: profile.id,
      targetEmail: profile.email,
      detail: {
        from: {
          email: existing.email,
          full_name: existing.full_name,
          role: existing.role,
          is_active: existing.is_active,
        },
        to: {
          email: profile.email,
          full_name: profile.full_name,
          role: profile.role,
          is_active: profile.is_active,
        },
      },
    });
  }

  return { ok: true, profile };
}

async function rollbackAuth(
  deps: UpdateUserDeps,
  existing: ProfileRow,
  emailChanged: boolean,
  nameChanged: boolean,
  statusChanged: boolean,
): Promise<void> {
  if (!emailChanged && !nameChanged && !statusChanged) return;
  const patch: {
    email?: string;
    email_confirm?: boolean;
    user_metadata?: { full_name: string };
    ban_duration?: string;
  } = {};
  if (emailChanged) {
    patch.email = existing.email;
    patch.email_confirm = true;
  }
  if (nameChanged || emailChanged) {
    patch.user_metadata = { full_name: existing.full_name };
  }
  if (statusChanged) {
    patch.ban_duration = existing.is_active ? "none" : "876600h";
  }
  await deps.admin.auth.admin.updateUserById(existing.id, patch);
}

async function rollbackExclusiveHolders(
  deps: UpdateUserDeps,
  holders: ExclusiveHolder[],
): Promise<void> {
  for (const holder of holders) {
    await deps.admin
      .from("profiles")
      .update({ role: holder.role, updated_at: new Date().toISOString() })
      .eq("id", holder.id);
  }
}

async function recordAdminAction(
  admin: AdminClient,
  opts: {
    actorId: string;
    action: "user_updated" | "user_role_demoted";
    targetUserId: string;
    targetEmail: string;
    detail: Record<string, unknown>;
  },
): Promise<void> {
  const { error } = await admin.from("admin_actions").insert({
    actor_id: opts.actorId,
    action: opts.action,
    target_user_id: opts.targetUserId,
    target_email: opts.targetEmail,
    detail: opts.detail,
  });
  if (!error) return;
  if (isMissingAdminActionsTable(error)) return;
  // Never fail the user mutation after (or during) a successful write path —
  // audit is best-effort. CHECK-constraint and other insert errors must surface
  // in logs, not as a false client-facing save failure.
  console.error("admin_actions insert failed", {
    action: opts.action,
    targetUserId: opts.targetUserId,
    code: (error as { code?: string }).code ?? null,
    message: error.message,
  });
}
