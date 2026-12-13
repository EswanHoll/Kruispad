import type { VercelRequest } from "@vercel/node";
import { createClient } from "@supabase/supabase-js";
import { appBaseUrlEnv, env, kruispadNotifySecret } from "./_env.js";

export { env } from "./_env.js";

export type AdminClient = ReturnType<typeof createAdminClient>;

export function createAdminClient() {
  const supabaseUrl = env(
    "SUPABASE_URL__KRUISPAD",
    "SUPABASE_URL__SHARED",
    "SUPABASE_URL",
    "VITE_SUPABASE_URL",
  );
  const serviceKey = env(
    "SUPABASE_SERVICE_ROLE_KEY__KRUISPAD",
    "SUPABASE_SERVICE_ROLE_KEY__SHARED",
    "SUPABASE_SERVICE_ROLE_KEY",
  );
  if (!supabaseUrl || !serviceKey) {
    throw new Error("supabase_not_configured");
  }
  return createClient(supabaseUrl, serviceKey, {
    db: { schema: "kruispad" },
    auth: { persistSession: false, autoRefreshToken: false },
  });
}

export function appBaseUrl(): string {
  return appBaseUrlEnv() ?? "http://localhost:5173";
}

/** Host origin for /api/* . */
export function apiOrigin(): string {
  try {
    return new URL(appBaseUrl()).origin;
  } catch {
    return "http://localhost:5173";
  }
}

function headerValue(req: VercelRequest, name: string): string | undefined {
  const raw = req.headers[name] ?? req.headers[name.toLowerCase()];
  if (Array.isArray(raw)) return raw[0];
  return typeof raw === "string" ? raw : undefined;
}

export type NotifyAuthResult =
  | { mode: "secret" }
  | { mode: "jwt"; userId: string };

/**
 * Authorize POST /api/notify:
 * 1) shared secret `KRUISPAD_NOTIFY_SECRET__KRUISPAD` (legacy `__PROJ_KRUISPAD`) via header, or
 * 2) valid Supabase user JWT (Bearer) — actor window checked against latest audit in notifyLogic.
 */
export async function assertNotifyAuthorized(req: VercelRequest): Promise<NotifyAuthResult> {
  const expected = kruispadNotifySecret();
  const provided =
    headerValue(req, "x-kruispad-notify-secret") ??
    headerValue(req, "x-kruispad-notify-key");
  if (expected && provided && provided === expected) {
    return { mode: "secret" };
  }

  const auth = headerValue(req, "authorization");
  if (auth?.toLowerCase().startsWith("bearer ")) {
    const token = auth.slice(7).trim();
    if (token) {
      const supabase = createAdminClient();
      const { data, error } = await supabase.auth.getUser(token);
      if (!error && data.user?.id) {
        return { mode: "jwt", userId: data.user.id };
      }
    }
  }

  throw new Error("unauthorized");
}
