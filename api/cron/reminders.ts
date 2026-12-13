import type { VercelRequest, VercelResponse } from "@vercel/node";
import sgMail from "@sendgrid/mail";
import { actionButtonLabel, type EmailAction } from "../../src/lib/emailActions.js";
import { buildHtmlEmail } from "../../src/lib/emailTemplates.js";
import { cronSecretEnv, sendgridApiKeyEnv, sendgridFromEnv } from "../_env.js";
import { appBaseUrl, createAdminClient, type AdminClient } from "../_supabaseAdmin.js";
import {
  actionsForRole,
  assertCronAuthorized,
  buildActionUrl,
  buildSentSet,
  mapRequestRow,
  reminderIntro,
  reminderSubject,
  selectReminderPlans,
  type ReminderProfile,
} from "./remindersLogic.js";

/**
 * GET/POST /api/cron/reminders
 * Auth: Authorization: Bearer <CRON_SECRET>
 * Vercel Hobby: once daily (see vercel.json). Owner step: set CRON_SECRET in Vercel.
 */

async function voidOlderUnusedTokens(
  supabase: AdminClient,
  requestId: string,
  recipientId: string,
  action: EmailAction,
): Promise<void> {
  const { error } = await supabase
    .from("action_tokens")
    .update({ used_at: new Date().toISOString() })
    .eq("request_id", requestId)
    .eq("recipient_id", recipientId)
    .eq("action", action)
    .is("used_at", null);
  if (error) throw error;
}

async function mint(
  supabase: AdminClient,
  recipientId: string,
  requestId: string,
  action: EmailAction,
): Promise<string> {
  // M2: void older unused tokens for this request+recipient+action before minting.
  await voidOlderUnusedTokens(supabase, requestId, recipientId, action);
  const { data, error } = await supabase.rpc("mint_action_token", {
    p_recipient_id: recipientId,
    p_request_id: requestId,
    p_action: action,
    p_ttl_hours: 168,
  });
  if (error) throw error;
  return data as string;
}

export default async function handler(req: VercelRequest, res: VercelResponse) {
  if (req.method !== "GET" && req.method !== "POST") {
    res.status(405).json({ error: "method_not_allowed" });
    return;
  }

  try {
    assertCronAuthorized(
      typeof req.headers.authorization === "string" ? req.headers.authorization : undefined,
      cronSecretEnv(),
    );
  } catch (err) {
    const message = err instanceof Error ? err.message : "unauthorized";
    res.status(message === "cron_secret_not_configured" ? 503 : 401).json({ error: message });
    return;
  }

  let supabase: AdminClient;
  try {
    supabase = createAdminClient();
  } catch {
    res.status(503).json({ error: "supabase_not_configured" });
    return;
  }

  const from = sendgridFromEnv();
  if (!from) {
    res.status(503).json({ error: "sender_not_configured" });
    return;
  }

  const [{ data: requests, error: reqError }, { data: sentRows, error: sentError }, { data: profiles }] =
    await Promise.all([
      supabase
        .from("payment_requests")
        .select(
          "id,status,status_entered_at,beneficiary_name,amount,approver_1_status,approver_2_status",
        )
        .in("status", ["submitted", "fully_approved"]),
      supabase.from("request_reminders").select("request_id,stage,threshold_days"),
      supabase
        .from("profiles")
        .select("id,email,full_name,role")
        .eq("is_active", true)
        .in("role", ["approver_1", "approver_2", "finance"]),
    ]);

  if (reqError || sentError) {
    res.status(500).json({ error: reqError?.message ?? sentError?.message ?? "query_failed" });
    return;
  }

  const candidates = (requests ?? []).map((row) =>
    mapRequestRow(
      row as {
        id: string;
        status: string;
        status_entered_at: string;
        beneficiary_name: string;
        amount: number | string;
        approver_1_status: string;
        approver_2_status: string;
      },
    ),
  );
  const alreadySent = buildSentSet(
    (sentRows ?? []) as { request_id: string; stage: string; threshold_days: number }[],
  );
  const plans = selectReminderPlans(candidates, alreadySent);

  const profilesByRole = new Map<string, ReminderProfile[]>();
  for (const p of (profiles ?? []) as ReminderProfile[]) {
    const list = profilesByRole.get(p.role) ?? [];
    list.push(p);
    profilesByRole.set(p.role, list);
  }

  const base = appBaseUrl();
  const byId = new Map(candidates.map((c) => [c.id, c]));

  const sendgridKey = sendgridApiKeyEnv();
  if (!sendgridKey) {
    res.status(202).json({
      ok: true,
      planned: plans.length,
      emailed: 0,
      skipped: "sendgrid_not_configured",
    });
    return;
  }

  sgMail.setApiKey(sendgridKey);
  let emailed = 0;
  let recorded = 0;

  for (const plan of plans) {
    const candidate = byId.get(plan.requestId);
    if (!candidate) continue;

    const mintCache = new Map<string, string>();
    async function urlFor(recipientId: string, action: EmailAction): Promise<string> {
      const key = `${recipientId}:${action}`;
      const cached = mintCache.get(key);
      if (cached) return cached;
      const raw = await mint(supabase, recipientId, plan.requestId, action);
      const url = buildActionUrl(base, raw);
      mintCache.set(key, url);
      return url;
    }

    const outbound: {
      to: string;
      subject: string;
      text: string;
      html: string;
    }[] = [];

    for (const role of plan.recipientRoles) {
      const people = profilesByRole.get(role) ?? [];
      for (const person of people) {
        if (!person.email) continue;
        const buttons: { label: string; url: string; primary?: boolean }[] = [];
        const textButtons: string[] = [];
        for (const act of actionsForRole(role)) {
          const url = await urlFor(person.id, act);
          const label = actionButtonLabel(act);
          buttons.push({ label, url, primary: !act.includes("decline") });
          textButtons.push(`${label}: ${url}`);
        }
        const subject = reminderSubject(candidate.beneficiaryName, plan.thresholdDays);
        const intro = reminderIntro(plan.thresholdDays, plan.stage);
        outbound.push({
          to: person.email,
          subject,
          text: `${intro}\n\nActions:\n${textButtons.join("\n")}`,
          html: buildHtmlEmail({
            title: subject,
            intro,
            summaryHtml: `<p><strong>${candidate.beneficiaryName}</strong></p>`,
            buttons,
          }),
        });
      }
    }

    // M2: SendGrid first, then record_reminder_sent only after success.
    for (const msg of outbound) {
      try {
        await sgMail.send({
          to: msg.to,
          from,
          subject: msg.subject,
          text: msg.text,
          html: msg.html,
          trackingSettings: { clickTracking: { enable: false, enableText: false } },
        });
        emailed += 1;
      } catch (err: unknown) {
        const detail = err instanceof Error ? err.message : "send_failed";
        res.status(502).json({ error: "sendgrid_send_failed", detail });
        return;
      }
    }

    const { error: recordError } = await supabase.rpc("record_reminder_sent", {
      p_request_id: plan.requestId,
      p_stage: plan.stage,
      p_threshold_days: plan.thresholdDays,
      p_payload: { recipient_roles: plan.recipientRoles },
    });
    if (recordError) {
      res.status(500).json({ error: recordError.message });
      return;
    }
    recorded += 1;
  }

  res.status(200).json({ ok: true, planned: plans.length, emailed, recorded });
}
