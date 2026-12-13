import type { VercelRequest, VercelResponse } from "@vercel/node";
import { assertAdminCaller } from "../_adminAuth.js";
import { createAdminClient } from "../_supabaseAdmin.js";
import { parseRemoveUserBody, removeOrDeactivateUser } from "./removeUserLogic.js";

/**
 * POST /api/admin/remove-user
 * Body: { userId }
 * Auth: Bearer JWT of an admin profile.
 *
 * Hard-deletes unused accounts (profile + Auth user). Deactivates accounts
 * with payment/audit history so financial trails stay intact.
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
    parsed = parseRemoveUserBody(req.body);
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
    const result = await removeOrDeactivateUser(
      { admin, actorId: caller.userId },
      parsed,
    );
    res.status(200).json(result);
  } catch (err) {
    const message = err instanceof Error ? err.message : "remove_failed";
    if (message === "not_found") {
      res.status(404).json({ error: message });
      return;
    }
    if (message === "cannot_remove_self" || message === "cannot_remove_last_admin") {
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
