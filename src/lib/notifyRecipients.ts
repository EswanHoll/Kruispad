/** Active-only profile filtering for notification recipients (MED-1). */

export type NotifiableProfile = {
  id: string;
  email: string;
  full_name: string;
  role: string;
  is_active?: boolean | null;
};

export function filterActiveProfiles<T extends { is_active?: boolean | null }>(
  rows: T[] | null | undefined,
): T[] {
  return (rows ?? []).filter((row) => row.is_active !== false);
}

export function profilesByActiveRole(
  rows: NotifiableProfile[] | null | undefined,
  role: string,
): NotifiableProfile[] {
  return filterActiveProfiles(rows).filter((p) => p.role === role && Boolean(p.email));
}
