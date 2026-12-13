import type { VercelRequest } from "@vercel/node";
import { createClient } from "@supabase/supabase-js";
import { env } from "./_env.js";
import { createAdminClient } from "./_supabaseAdmin.js";

function headerValue(req: VercelRequest, name: string): string | undefined {
  const raw = req.headers[name] ?? req.headers[name.toLowerCase()];
  if (Array.isArray(raw)) return raw[0];
  return typeof raw === "string" ? raw : undefined;
}

export type AdminCaller = {
  userId: string;
  token: string;
  email: string | undefined;
};

/**
 * Match live DB `kruispad.is_admin()`: active admin only.
 * Deactivated admins must not use service-role admin APIs.
 */
export function assertActiveAdminProfile(
  profile: { role?: string | null; is_active?: boolean | null } | null | undefined,
): void {
  if (!profile || profile.role !== "admin" || profile.is_active !== true) {
    throw new Error("forbidden");
  }
}

/**
 * Require a Bearer JWT whose `kruispad.profiles` row is an *active* admin.
 */
export async function assertAdminCaller(req: VercelRequest): Promise<AdminCaller> {
  const auth = headerValue(req, "authorization");
  if (!auth?.toLowerCase().startsWith("bearer ")) {
    throw new Error("unauthorized");
  }
  const token = auth.slice(7).trim();
  if (!token) throw new Error("unauthorized");

  const admin = createAdminClient();
  const { data, error } = await admin.auth.getUser(token);
  if (error || !data.user) throw new Error("unauthorized");

  const { data: profile, error: profileError } = await admin
    .from("profiles")
    .select("role,is_active")
    .eq("id", data.user.id)
    .maybeSingle();
  if (profileError) throw new Error("forbidden");
  assertActiveAdminProfile(profile);

  return {
    userId: data.user.id,
    token,
    email: data.user.email,
  };
}

/** User-scoped client (anon key + caller JWT) for SECURITY DEFINER RPCs that use auth.uid(). */
export function createUserScopedClient(token: string) {
  const supabaseUrl = env(
    "SUPABASE_URL__KRUISPAD",
    "SUPABASE_URL__SHARED",
    "SUPABASE_URL",
    "VITE_SUPABASE_URL",
  );
  const anonKey = env(
    "SUPABASE_ANON_KEY__KRUISPAD",
    "SUPABASE_ANON_KEY__SHARED",
    "SUPABASE_ANON_KEY",
    "VITE_SUPABASE_ANON_KEY",
  );
  if (!supabaseUrl || !anonKey) {
    throw new Error("supabase_not_configured");
  }
  return createClient(supabaseUrl, anonKey, {
    db: { schema: "kruispad" },
    global: { headers: { Authorization: `Bearer ${token}` } },
    auth: { persistSession: false, autoRefreshToken: false },
  });
}
