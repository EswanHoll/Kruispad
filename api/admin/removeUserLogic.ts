import type { AdminClient } from "../_supabaseAdmin.js";

export type RemoveUserInput = {
  userId: string;
};

export function parseRemoveUserBody(body: unknown): { userId: string } {
  const raw = (typeof body === "string" ? JSON.parse(body) : body) as RemoveUserInput | null;
  const userId = (raw?.userId ?? "").trim();
  if (!userId) throw new Error("invalid_user_id");
  return { userId };
}

export type RemoveUserDeps = {
  admin: AdminClient;
  actorId: string;
};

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

const DEACTIVATE_REASON =
  "User has historical request/audit records and was deactivated to preserve audit history";

type ProfileRow = {
  id: string;
  email: string;
  full_name: string;
  role: string;
  is_active: boolean;
};

/** Tables / columns that block hard-delete (financial / audit history). */
export const HISTORY_CHECKS: ReadonlyArray<{ table: string; column: string }> = [
  { table: "payment_requests", column: "requestor_id" },
  { table: "request_attachments", column: "uploaded_by" },
  { table: "audit_events", column: "actor_id" },
];

export async function userHasHistoricalRecords(
  admin: AdminClient,
  userId: string,
): Promise<boolean> {
  for (const check of HISTORY_CHECKS) {
    const { count, error } = await admin
      .from(check.table)
      .select("id", { count: "exact", head: true })
      .eq(check.column, userId);
    if (error) throw new Error(error.message);
    if ((count ?? 0) > 0) return true;
  }
  return false;
}

export async function countActiveAdmins(
  admin: AdminClient,
  excludeUserId?: string,
): Promise<number> {
  let query = admin
    .from("profiles")
    .select("id", { count: "exact", head: true })
    .eq("role", "admin")
    .eq("is_active", true);
  if (excludeUserId) {
    query = query.neq("id", excludeUserId);
  }
  const { count, error } = await query;
  if (error) throw new Error(error.message);
  return count ?? 0;
}

export async function removeOrDeactivateUser(
  deps: RemoveUserDeps,
  input: { userId: string },
): Promise<RemoveUserResult> {
  const { userId } = input;

  if (userId === deps.actorId) {
    throw new Error("cannot_remove_self");
  }

  const { data: profileRaw, error: profileError } = await deps.admin
    .from("profiles")
    .select("id,email,full_name,role,is_active")
    .eq("id", userId)
    .maybeSingle();
  if (profileError) throw new Error(profileError.message);
  if (!profileRaw) throw new Error("not_found");

  const profile = profileRaw as ProfileRow;

  if (profile.role === "admin" && profile.is_active) {
    const otherAdmins = await countActiveAdmins(deps.admin, userId);
    if (otherAdmins < 1) {
      throw new Error("cannot_remove_last_admin");
    }
  }

  const hasHistory = await userHasHistoricalRecords(deps.admin, userId);

  if (hasHistory) {
    if (!profile.is_active) {
      return {
        ok: true,
        outcome: "deactivated",
        userId: profile.id,
        email: profile.email,
        fullName: profile.full_name,
        reason: DEACTIVATE_REASON,
      };
    }

    const { error: deactivateError } = await deps.admin
      .from("profiles")
      .update({
        is_active: false,
        updated_at: new Date().toISOString(),
      })
      .eq("id", userId);
    if (deactivateError) throw new Error(deactivateError.message);

    // Ban Auth user so they cannot obtain a new session.
    const { error: banError } = await deps.admin.auth.admin.updateUserById(userId, {
      ban_duration: "876600h",
    });
    if (banError && !/not\s*found|user not found/i.test(banError.message)) {
      throw new Error(banError.message);
    }

    await recordAdminAction(deps.admin, {
      actorId: deps.actorId,
      action: "user_deactivated",
      targetUserId: profile.id,
      targetEmail: profile.email,
      detail: {
        full_name: profile.full_name,
        role: profile.role,
        reason: DEACTIVATE_REASON,
      },
    });

    return {
      ok: true,
      outcome: "deactivated",
      userId: profile.id,
      email: profile.email,
      fullName: profile.full_name,
      reason: DEACTIVATE_REASON,
    };
  }

  // Hard delete — unused account (no business/audit history).
  const email = profile.email;

  await deps.admin.from("action_tokens").delete().eq("recipient_id", userId);
  await deps.admin.from("invites").delete().eq("email", email);
  await deps.admin.from("registration_requests").delete().eq("email", email);

  const { error: profileDeleteError } = await deps.admin
    .from("profiles")
    .delete()
    .eq("id", userId);
  if (profileDeleteError) throw new Error(profileDeleteError.message);

  const { error: authDeleteError } = await deps.admin.auth.admin.deleteUser(userId);
  if (authDeleteError && !/not\s*found|user not found/i.test(authDeleteError.message)) {
    throw new Error(authDeleteError.message);
  }

  await recordAdminAction(deps.admin, {
    actorId: deps.actorId,
    action: "user_deleted",
    targetUserId: profile.id,
    targetEmail: email,
    detail: {
      full_name: profile.full_name,
      role: profile.role,
    },
  });

  return {
    ok: true,
    outcome: "deleted",
    userId: profile.id,
    email,
    fullName: profile.full_name,
  };
}

async function recordAdminAction(
  admin: AdminClient,
  opts: {
    actorId: string;
    action: "user_deleted" | "user_deactivated";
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
  // Table may be missing before migration applies — never block the mutation.
  if (error && !/does not exist|relation .*admin_actions/i.test(error.message)) {
    throw new Error(error.message);
  }
}
