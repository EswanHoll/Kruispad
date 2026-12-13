import type { AdminClient } from "./_supabaseAdmin.js";
import { brandedHtml, sendSimpleMail } from "./_sendgrid.js";

export type RegisterInput = {
  email: string;
  fullName: string;
  note?: string;
};

export type RegisterResult =
  | { ok: true; status: "pending" }
  | { ok: true; status: "already_pending" | "already_active" };

const RATE_WINDOW_MS = 60_000;
const RATE_MAX_PER_KEY = 5;
const rateBuckets = new Map<string, { count: number; resetAt: number }>();

export function normalizeRegisterEmail(email: string): string {
  return email.trim().toLowerCase();
}

export function parseRegisterBody(body: unknown): {
  email: string;
  fullName: string;
  note: string;
} {
  const raw = (typeof body === "string" ? JSON.parse(body) : body) as RegisterInput | null;
  const email = normalizeRegisterEmail(raw?.email ?? "");
  if (!email || !email.includes("@")) {
    throw new Error("invalid_email");
  }
  const fullName = (raw?.fullName ?? "").trim();
  if (!fullName || fullName.length < 2) {
    throw new Error("invalid_full_name");
  }
  const note = (raw?.note ?? "").trim().slice(0, 1000);
  return { email, fullName, note };
}

/** Best-effort per-process rate limit (serverless instances are independent). */
export function assertRegisterRateLimit(key: string): void {
  const now = Date.now();
  const bucket = rateBuckets.get(key);
  if (!bucket || bucket.resetAt <= now) {
    rateBuckets.set(key, { count: 1, resetAt: now + RATE_WINDOW_MS });
    return;
  }
  if (bucket.count >= RATE_MAX_PER_KEY) {
    throw new Error("rate_limited");
  }
  bucket.count += 1;
}

/** CT-8: throttle by IP and by email independently. */
export function assertRegisterThrottles(opts: { ip: string; email: string }): void {
  assertRegisterRateLimit(`ip:${opts.ip || "unknown"}`);
  assertRegisterRateLimit(`email:${normalizeRegisterEmail(opts.email)}`);
}

/** Test helper — clear in-memory buckets. */
export function resetRegisterRateLimits(): void {
  rateBuckets.clear();
}

export type RegisterDeps = {
  admin: AdminClient;
  appBaseUrl: string;
  /** Client IP for per-IP throttle. */
  clientIp: string;
};

/**
 * Insert pending registration. Friendly outcomes for duplicates / already-active
 * without leaking whether an email is registered.
 * Unapproved registrations get zero app access (no profile until admin approves).
 */
export async function submitRegistrationRequest(
  deps: RegisterDeps,
  input: { email: string; fullName: string; note: string },
): Promise<RegisterResult> {
  assertRegisterThrottles({ ip: deps.clientIp, email: input.email });

  const { data: existingProfile } = await deps.admin
    .from("profiles")
    .select("id")
    .eq("email", input.email)
    .maybeSingle();
  if (existingProfile) {
    return { ok: true, status: "already_active" };
  }

  const { data: pendingInvite } = await deps.admin
    .from("invites")
    .select("email")
    .eq("email", input.email)
    .is("consumed_at", null)
    .maybeSingle();
  if (pendingInvite) {
    return { ok: true, status: "already_active" };
  }

  const { data: pendingRequest } = await deps.admin
    .from("registration_requests")
    .select("id")
    .eq("email", input.email)
    .eq("status", "pending")
    .maybeSingle();
  if (pendingRequest) {
    return { ok: true, status: "already_pending" };
  }

  const { error: insertError } = await deps.admin.from("registration_requests").insert({
    email: input.email,
    full_name: input.fullName,
    note: input.note,
    status: "pending",
    requested_role: "requestor",
  });

  if (insertError) {
    // Unique pending index race → treat as already pending.
    if (/duplicate|unique/i.test(insertError.message)) {
      return { ok: true, status: "already_pending" };
    }
    throw new Error(insertError.message);
  }

  await notifyAdminsOfRegistration(deps, input).catch(() => undefined);

  return { ok: true, status: "pending" };
}

async function notifyAdminsOfRegistration(
  deps: RegisterDeps,
  input: { email: string; fullName: string; note: string },
): Promise<void> {
  const { data: admins } = await deps.admin
    .from("profiles")
    .select("email,full_name")
    .eq("role", "admin")
    .eq("is_active", true);

  const recipients = ((admins ?? []) as { email: string; full_name: string }[])
    .map((a) => a.email)
    .filter(Boolean);
  if (recipients.length === 0) return;

  const usersUrl = `${deps.appBaseUrl.replace(/\/$/, "")}/admin/users`;
  const noteLine = input.note ? `\nNote / ministry: ${input.note}` : "";
  const text = [
    "A new Kruispad access request is waiting for approval.",
    "",
    `Name: ${input.fullName}`,
    `Email: ${input.email}`,
    noteLine.trim(),
    "",
    `Review on the Users page: ${usersUrl}`,
  ]
    .filter((line) => line !== undefined)
    .join("\n")
    .replace(/\n{3,}/g, "\n\n");

  await sendSimpleMail({
    to: recipients,
    subject: "Kruispad — new access request",
    text,
    html: brandedHtml({
      title: "New access request",
      intro: `<strong>${escapeHtml(input.fullName)}</strong> (${escapeHtml(input.email)}) requested access.`,
      bodyHtml: input.note
        ? `<p style="white-space:pre-wrap;background:#fafaf7;padding:12px;border-radius:8px;border:1px solid #e5d3b3;">${escapeHtml(input.note)}</p>`
        : undefined,
      button: { label: "Open Users page", url: usersUrl },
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
