import type { VercelRequest, VercelResponse } from "@vercel/node";
import { assertAdminCaller, createUserScopedClient } from "../_adminAuth.js";
import { createAdminClient } from "../_supabaseAdmin.js";
import {
  assertOnboardingMailReady,
  friendlyProvisionError,
  parseInviteBody,
  provisionInvitedAccount,
  requireAppBaseUrl,
} from "./inviteLogic.js";

/**
 * POST /api/admin/invite
 * Body: { email, fullName?, role? }
 * Auth: Bearer JWT of an active admin profile.
 * Upserts kruispad.invites, then provisions Auth + SendGrid set-password email.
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
    parsed = parseInviteBody(req.body);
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

  let base: string;
  try {
    base = requireAppBaseUrl();
    assertOnboardingMailReady(base);
  } catch (err) {
    const message = err instanceof Error ? err.message : "mail_not_configured";
    res.status(503).json({ error: message });
    return;
  }

  const userClient = createUserScopedClient(caller.token);
  const redirectTo = `${base}/set-password`;

  try {
    const result = await provisionInvitedAccount(
      {
        admin,
        redirectTo,
        skipMailReadyAssert: true,
        recordInvite: async (email, fullName, role) => {
          const { error } = await userClient.rpc("admin_invite_user", {
            p_email: email,
            p_full_name: fullName,
            p_role: role,
          });
          if (error) throw new Error(error.message);
        },
      },
      parsed,
    );
    res.status(200).json(result);
  } catch (err) {
    const raw = err instanceof Error ? err.message : "invite_failed";
    const message = friendlyProvisionError(raw);
    if (
      raw === "supabase_not_configured" ||
      raw === "mail_not_configured" ||
      raw === "app_base_url_missing"
    ) {
      res.status(503).json({ error: raw });
      return;
    }
    res.status(400).json({ error: message });
  }
}
