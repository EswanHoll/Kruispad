import type { VercelRequest, VercelResponse } from "@vercel/node";
import { assertAdminCaller } from "../_adminAuth.js";
import { createAdminClient } from "../_supabaseAdmin.js";
import { parseUpdateUserBody, updateUserDetails } from "./updateUserLogic.js";

/**
 * POST /api/admin/update-user
 * Body: { userId, fullName, email, role, isActive }
 * Auth: Bearer JWT of an *active* admin profile.
 *
 * Syncs auth.users (email + metadata, email_confirm: true — no confirmation mail)
 * then kruispad.profiles. Auth runs first so a duplicate email never desyncs profiles.
 */
export default async function handler(req: VercelRequest, res: VercelResponse) {
  if (req.method !== "POST") {
    res.status(405).json({ error: "method_not_allowed" });
    return;
  }

  let caller;
  try {
    caller = await assertAdminCaller(req);
  } catch (err) {
    const message = err instanceof Error ? err.message : "unauthorized";
    const status = message === "forbidden" ? 403 : 401;
    res.status(status).json({ error: message });
    return;
  }

  let parsed;
  try {
    parsed = parseUpdateUserBody(req.body);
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

  try {
    const result = await updateUserDetails(
      { admin, actorId: caller.userId },
      parsed,
    );
    res.status(200).json(result);
  } catch (err) {
    const message = err instanceof Error ? err.message : "update_failed";
    if (message === "not_found") {
      res.status(404).json({ error: message });
      return;
    }
    if (message === "email_already_in_use") {
      res.status(409).json({ error: message });
      return;
    }
    if (
      message === "cannot_lock_out_self" ||
      message === "cannot_demote_last_admin" ||
      message === "full_name_required" ||
      message === "invalid_email" ||
      message === "invalid_role" ||
      message === "invalid_status" ||
      message === "invalid_user_id"
    ) {
      res.status(400).json({ error: message });
      return;
    }
    if (message === "forbidden") {
      res.status(403).json({ error: message });
      return;
    }
    res.status(400).json({ error: message });
  }
}
