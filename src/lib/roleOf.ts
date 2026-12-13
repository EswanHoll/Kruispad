/**
 * Semantic mirror of `kruispad._role_of` after CT-14 MUST-FIX:
 * missing profile or `is_active = false` → raise `forbidden` (fail-closed).
 * No RPC caller may rely on a NULL role.
 */

export type RoleOfProfile = {
  role: string;
  is_active: boolean;
};

export function resolveActiveRole(profile: RoleOfProfile | null | undefined): string {
  if (!profile || profile.is_active !== true || !profile.role) {
    throw new Error("forbidden");
  }
  return profile.role;
}

/** True when a PL/pgSQL guard of the form `if v_role <> 'x'` would fail-open on NULL. */
export function nullRoleSkipsInequalityGuard(vRole: string | null, expected: string): boolean {
  // In SQL: NULL <> 'admin' → NULL → IF body skipped.
  return vRole === null && expected.length > 0;
}

/** True when `if v_role not in (...)` would fail-open on NULL. */
export function nullRoleSkipsNotInGuard(vRole: string | null): boolean {
  return vRole === null;
}
