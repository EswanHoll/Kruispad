/**
 * CT-8 (updated): self-registered users without an approved profile see only
 * a pending-onboarding landing page — zero payment/attachment/POP/audit access.
 */

export type PendingOnboardingState =
  | { kind: "pending_registration" }
  | { kind: "no_invite" };

export function resolveUnauthedSessionState(opts: {
  hasProfile: boolean;
  hasPendingRegistration: boolean;
}): PendingOnboardingState | null {
  if (opts.hasProfile) return null;
  if (opts.hasPendingRegistration) return { kind: "pending_registration" };
  return { kind: "no_invite" };
}

/** Active product roles after viewer retirement (enum value may still exist in Postgres). */
export const ACTIVE_APP_ROLES = [
  "requestor",
  "approver_1",
  "approver_2",
  "finance",
  "admin",
] as const;

export type ActiveAppRole = (typeof ACTIVE_APP_ROLES)[number];

export function isActiveAppRole(role: string): role is ActiveAppRole {
  return (ACTIVE_APP_ROLES as readonly string[]).includes(role);
}
