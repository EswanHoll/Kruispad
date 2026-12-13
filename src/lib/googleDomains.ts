/** Allowed Google OAuth email domains (CT-19 / ADR-0005). */
export const GOOGLE_OAUTH_ALLOWED_DOMAINS = [
  "kruispadhazeldean.co.za",
  "gekkotech.co.za",
] as const;

export type GoogleOAuthAllowedDomain = (typeof GOOGLE_OAUTH_ALLOWED_DOMAINS)[number];

/** Return the email domain (lowercased) or null if missing/malformed. */
export function emailDomain(email: string | null | undefined): string | null {
  if (!email) return null;
  const at = email.lastIndexOf("@");
  if (at < 0 || at === email.length - 1) return null;
  return email.slice(at + 1).trim().toLowerCase() || null;
}

export function isGoogleOAuthDomainAllowed(email: string | null | undefined): boolean {
  const domain = emailDomain(email);
  if (!domain) return false;
  return (GOOGLE_OAUTH_ALLOWED_DOMAINS as readonly string[]).includes(domain);
}
