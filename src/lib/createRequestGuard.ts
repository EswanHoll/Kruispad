/**
 * Maps create_payment_request failures for callers without an active profile
 * into a clean forbidden error (MED-2).
 */

export function mapCreatePaymentRequestError(message: string): Error {
  const lower = message.toLowerCase();
  if (
    lower.includes("forbidden") ||
    /foreign key|violates foreign key|profiles/i.test(message) ||
    /null value in column ["']?role/i.test(message) ||
    /not authenticated/i.test(message)
  ) {
    return new Error("forbidden");
  }
  return new Error(message);
}

export function assertActiveCreatorProfile(profile: {
  role?: string | null;
  is_active?: boolean | null;
} | null): void {
  if (!profile || profile.is_active === false || !profile.role) {
    throw new Error("forbidden");
  }
  if (profile.role !== "requestor" && profile.role !== "admin") {
    throw new Error("forbidden");
  }
}
