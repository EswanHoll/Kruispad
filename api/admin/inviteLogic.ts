import type { AdminClient } from "../_supabaseAdmin.js";
import { appBaseUrlEnv, sendgridApiKeyEnv, sendgridFromEnv } from "../_env.js";
import { brandedHtml, sendSimpleMail } from "../_sendgrid.js";

export const APP_ROLES = [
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
  userId: string;
  /** True when Auth user was created in this call (safe to deleteUser on rollback). */
  createdAuthUser: boolean;
  /** True when a profiles row already existed before this call. */
  profileExisted: boolean;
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

/** Supabase Auth built-in SMTP cooldown (and similar). */
export function isAuthEmailRateLimitError(message: string): boolean {
  return (
    /security purposes|only request this after|after \d+ seconds|rate.?limit|too many requests/i.test(
      message,
    )
  );
}

export const AUTH_EMAIL_RATE_LIMIT_MESSAGE =
  "This email was contacted too recently. Wait about a minute, then try again.";

/** Map raw Auth/provision errors to safe, admin-facing copy. */
export function friendlyProvisionError(message: string): string {
  if (isAuthEmailRateLimitError(message)) return AUTH_EMAIL_RATE_LIMIT_MESSAGE;
  if (message === "mail_not_configured") {
    return "Email is not configured (SendGrid API key / from address).";
  }
  if (message === "app_base_url_missing") {
    return "App base URL is not configured.";
  }
  if (message === "mail_send_failed") {
    return "Failed to send the set-password email.";
  }
  return message;
}

/**
 * Fail closed before any Auth/DB mutation for invite / approve onboarding mail.
 * Requires SendGrid key + from, and an explicit app base URL (no localhost fallback).
 */
export function assertOnboardingMailReady(appBaseUrl?: string): void {
  if (!sendgridApiKeyEnv() || !sendgridFromEnv()) {
    throw new Error("mail_not_configured");
  }
  const base = (appBaseUrl ?? appBaseUrlEnv() ?? "").trim();
  if (!base) {
    throw new Error("app_base_url_missing");
  }
}

/** Resolve app base URL for invite/approve — never invent localhost. */
export function requireAppBaseUrl(): string {
  const base = (appBaseUrlEnv() ?? "").trim().replace(/\/$/, "");
  if (!base) throw new Error("app_base_url_missing");
  return base;
}

/** Mutable progress for post-failure rollback (registration approve). */
export type ProvisionProgress = {
  userId: string | null;
  createdAuthUser: boolean;
  profileExisted: boolean;
};

export type InviteDeps = {
  /** Record/upsert pending invite via admin_invite_user (caller JWT). */
  recordInvite: (email: string, fullName: string, role: InviteRole) => Promise<void>;
  /** Service-role Auth admin. */
  admin: AdminClient;
  redirectTo: string;
  /** Optional override for tests. */
  sendMail?: typeof sendSimpleMail;
  /** Skip env assert when caller already validated (tests / registration claim). */
  skipMailReadyAssert?: boolean;
  /** Filled as provision progresses so callers can roll back mid-flight failures. */
  progress?: ProvisionProgress;
};

/**
 * Provision without Supabase built-in SMTP:
 * 1) Upsert `kruispad.invites`
 * 2) createUser (no email) or reuse existing Auth user
 * 3) ensure/activate `kruispad.profiles` (+ lift Auth ban if any)
 * 4) generateLink (no SMTP) + branded SendGrid onboarding email (required)
 */
export async function provisionInvitedAccount(
  deps: InviteDeps,
  input: { email: string; fullName: string; role: InviteRole },
): Promise<InviteResult> {
  if (!deps.skipMailReadyAssert) {
    assertOnboardingMailReady();
  }

  const progress = deps.progress ?? {
    userId: null,
    createdAuthUser: false,
    profileExisted: false,
  };

  const { email, fullName, role } = input;
  await deps.recordInvite(email, fullName, role);

  let mode: "invite" | "recovery" = "invite";

  const { data: created, error: createError } = await deps.admin.auth.admin.createUser({
    email,
    email_confirm: true,
    user_metadata: { full_name: fullName },
  });

  if (!createError && created.user?.id) {
    progress.userId = created.user.id;
    progress.createdAuthUser = true;
    mode = "invite";
  } else {
    const createMessage = createError?.message ?? "auth_create_failed";
    if (isAuthEmailRateLimitError(createMessage)) {
      throw new Error(AUTH_EMAIL_RATE_LIMIT_MESSAGE);
    }
    if (!isAlreadyRegisteredError(createMessage)) {
      throw new Error(friendlyProvisionError(createMessage));
    }
    mode = "recovery";
  }

  const actionLink = await generateSetPasswordLink(deps.admin, email, deps.redirectTo);
  if (!progress.userId) {
    progress.userId = actionLink.userId;
  }

  const { profileExisted } = await ensureActiveProfile(deps.admin, {
    userId: progress.userId,
    email,
    fullName,
    role,
  });
  progress.profileExisted = profileExisted;

  const emailSent = await sendOnboardingEmail(
    {
      email,
      fullName,
      actionLink: actionLink.actionLink,
      mode,
    },
    deps.sendMail ?? sendSimpleMail,
  );
  if (!emailSent) {
    throw new Error("mail_send_failed");
  }

  return {
    ok: true,
    email,
    role,
    mode,
    emailSent: true,
    userId: progress.userId,
    createdAuthUser: progress.createdAuthUser,
    profileExisted: progress.profileExisted,
  };
}

/**
 * Undo provision side-effects after a failed Approve/invite.
 * - Auth user created here → delete profile + Auth user
 * - Existing Auth, new profile → delete profile
 * - Existing Auth + existing profile we activated → deactivate again
 * - Always clear the invite row for this email
 */
export async function rollbackProvisionedAccount(
  admin: AdminClient,
  opts: {
    email: string;
    userId: string | null;
    createdAuthUser: boolean;
    profileExisted: boolean;
  },
): Promise<void> {
  const { email, userId, createdAuthUser, profileExisted } = opts;

  if (userId) {
    if (createdAuthUser || !profileExisted) {
      await admin.from("profiles").delete().eq("id", userId);
    } else {
      await admin
        .from("profiles")
        .update({
          is_active: false,
          updated_at: new Date().toISOString(),
        })
        .eq("id", userId);
    }

    if (createdAuthUser) {
      await admin.auth.admin.deleteUser(userId);
    }
  }

  await admin.from("invites").delete().eq("email", email);
}

type GeneratedLink = {
  userId: string;
  actionLink: string;
};

async function generateSetPasswordLink(
  admin: AdminClient,
  email: string,
  redirectTo: string,
): Promise<GeneratedLink> {
  const { data: linkData, error: linkError } = await admin.auth.admin.generateLink({
    type: "recovery",
    email,
    options: { redirectTo },
  });

  if (linkError) {
    throw new Error(friendlyProvisionError(linkError.message));
  }

  const userId = linkData.user?.id;
  const actionLink =
    linkData.properties?.action_link ??
    (linkData as { action_link?: string }).action_link;

  if (!userId || !actionLink) {
    throw new Error("auth_user_lookup_failed");
  }

  return { userId, actionLink };
}

export async function ensureActiveProfile(
  admin: AdminClient,
  opts: { userId: string; email: string; fullName: string; role: InviteRole },
): Promise<{ profileExisted: boolean }> {
  const { data: existing, error: selectError } = await admin
    .from("profiles")
    .select("id")
    .eq("id", opts.userId)
    .maybeSingle();
  if (selectError) throw new Error(selectError.message);

  const profileExisted = Boolean(existing);

  if (existing) {
    const { error: updateError } = await admin
      .from("profiles")
      .update({
        email: opts.email,
        full_name: opts.fullName,
        role: opts.role,
        is_active: true,
        updated_at: new Date().toISOString(),
      })
      .eq("id", opts.userId);
    if (updateError) throw new Error(updateError.message);
  } else {
    const { error: insertError } = await admin.from("profiles").insert({
      id: opts.userId,
      email: opts.email,
      full_name: opts.fullName,
      role: opts.role,
      is_active: true,
    });
    if (insertError) throw new Error(insertError.message);
  }

  // Lift any prior Auth ban (e.g. previous admin deactivation).
  const { error: unbanError } = await admin.auth.admin.updateUserById(opts.userId, {
    ban_duration: "none",
  });
  if (unbanError && !/not\s*found|user not found/i.test(unbanError.message)) {
    throw new Error(unbanError.message);
  }

  await admin
    .from("invites")
    .update({ consumed_at: new Date().toISOString() })
    .eq("email", opts.email)
    .is("consumed_at", null);

  return { profileExisted };
}

async function sendOnboardingEmail(
  opts: {
    email: string;
    fullName: string;
    actionLink: string;
    mode: "invite" | "recovery";
  },
  sendMail: typeof sendSimpleMail,
): Promise<boolean> {
  const greeting = opts.fullName ? `Hi ${opts.fullName},` : "Hi,";
  const isRecovery = opts.mode === "recovery";
  const subject = isRecovery
    ? "Kruispad — set or reset your password"
    : "Kruispad — you are invited";
  const intro = isRecovery
    ? `${escapeHtml(greeting)} Your Kruispad access is ready. Use the button below to set your password.`
    : `${escapeHtml(greeting)} You have been invited to Kruispad Payment Requests. Set your password to get started.`;
  const text = [
    greeting,
    "",
    isRecovery
      ? "Your Kruispad access is ready. Open this link to set your password:"
      : "You have been invited to Kruispad Payment Requests. Open this link to set your password:",
    opts.actionLink,
    "",
    "If you did not expect this email, you can ignore it.",
  ].join("\n");

  return sendMail({
    to: opts.email,
    subject,
    text,
    html: brandedHtml({
      title: isRecovery ? "Set your password" : "You are invited",
      intro,
      button: { label: "Set password", url: opts.actionLink },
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
