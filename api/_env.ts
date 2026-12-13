/**
 * Env lookup with ordered aliases (first non-empty wins).
 * ADR-0006 dual-read: canonical v2 scope first, then grandfathered, then unscoped.
 */
export function env(name: string, ...aliases: string[]): string | undefined {
  for (const key of [name, ...aliases]) {
    const value = process.env[key];
    if (value) return value;
  }
  return undefined;
}

/** Notify shared secret — `__KRUISPAD` → `__PROJ_KRUISPAD` → unsuffixed. */
export function kruispadNotifySecret(): string | undefined {
  return env(
    "KRUISPAD_NOTIFY_SECRET__KRUISPAD",
    "KRUISPAD_NOTIFY_SECRET__PROJ_KRUISPAD",
    "KRUISPAD_NOTIFY_SECRET",
  );
}

/** App / magic-link base URL (standalone root, e.g. https://app.kruispadhazeldean.co.za). */
export function appBaseUrlEnv(): string | undefined {
  return env(
    "APP_BASE_URL__KRUISPAD",
    "APP_BASE_URL__PROJ_KRUISPAD",
    "APP_BASE_URL",
    "VITE_APP_BASE_URL",
  );
}

/**
 * SendGrid From address.
 * Prefer ADR-0006 v2 noreply name first so Shield Bot can rename/sync without downtime;
 * then `SENDGRID_FROM__KRUISPAD`, legacy `__PROJ_KRUISPAD`, then host unsuffixed.
 */
export function sendgridFromEnv(): string | undefined {
  return env(
    "SENDGRID_FROM__KRUISPAD_NOREPLY",
    "SENDGRID_FROM__KRUISPAD",
    "SENDGRID_FROM__PROJ_KRUISPAD",
    "SENDGRID_FROM_EMAIL",
    "SENDGRID_FROM",
  );
}

/**
 * SendGrid API key.
 * Org-scoped ADR-0006 names first; keep host unsuffixed `SENDGRID_API_KEY`.
 */
export function sendgridApiKeyEnv(): string | undefined {
  return env(
    "SENDGRID_API_KEY__GEKKOTECH",
    "SENDGRID_API_KEY__ORG_GEKKOTECH",
    "SENDGRID_API_KEY__ORG",
    "SENDGRID_API_KEY",
  );
}

/**
 * Vercel Cron shared secret.
 * Prefer project-scoped name; unsuffixed `CRON_SECRET` is what Vercel injects on cron calls.
 */
export function cronSecretEnv(): string | undefined {
  return env("CRON_SECRET__KRUISPAD", "CRON_SECRET");
}
