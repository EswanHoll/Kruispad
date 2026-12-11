import type { VercelRequest, VercelResponse } from "@vercel/node";
import { appBaseUrl, createAdminClient } from "./_supabaseAdmin.js";
import { parseRegisterBody, submitRegistrationRequest } from "./registerLogic.js";

/**
 * POST /api/register
 * Body: { email, fullName, note? }
 * Public. Creates a pending registration_requests row via service role.
 */
export default async function handler(req: VercelRequest, res: VercelResponse) {
  if (req.method !== "POST") {
    res.status(405).json({ error: "method_not_allowed" });
    return;
  }

  let parsed;
  try {
    parsed = parseRegisterBody(req.body);
  } catch (err) {
    const message = err instanceof Error ? err.message : "invalid_body";
    res.status(400).json({ error: message });
    return;
  }

  let admin;
  try {
    admin = createAdminClient();
  } catch {
    res.status(503).json({ error: "supabase_not_configured" });
    return;
  }

  const forwarded = req.headers["x-forwarded-for"];
  const ip =
    (Array.isArray(forwarded) ? forwarded[0] : forwarded)?.split(",")[0]?.trim() ||
    req.socket?.remoteAddress ||
    "unknown";

  try {
    const result = await submitRegistrationRequest(
      {
        admin,
        appBaseUrl: appBaseUrl(),
        clientKey: `${ip}:${parsed.email}`,
      },
      parsed,
    );
    res.status(200).json(result);
  } catch (err) {
    const message = err instanceof Error ? err.message : "register_failed";
    if (message === "rate_limited") {
      res.status(429).json({ error: message });
      return;
    }
    res.status(400).json({ error: message });
  }
}
