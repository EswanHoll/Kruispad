import type { VercelRequest, VercelResponse } from "@vercel/node";
import sgMail from "@sendgrid/mail";
import {
  actionButtonLabel,
  buildActionUrl,
  type EmailAction,
} from "../src/lib/emailActions.js";
import { pickLatestAuditEvent } from "../src/lib/auditOrder.js";
import {
  buildDeclineByHtml,
  buildDeclineReasonHtml,
  buildHtmlEmail,
  buildHtmlSummary,
  buildPlainSummary,
  type EmailAttachment,
} from "../src/lib/emailTemplates.js";
import { filterActiveProfiles, profilesByActiveRole } from "../src/lib/notifyRecipients.js";
import { sendgridApiKeyEnv, sendgridFromEnv } from "./_env.js";
import {
  assertJwtNotifyActor,
  buildDeclinedByLine,
  claimSucceeded,
  declineReasonFallbackFromRequest,
  declinerDisplayName,
  deriveNotifyDispatch,
  resolveDeclineRoleLabel,
  trimDeclineReason,
  validateNotifyDeliveryConfig,
  type AuditEventForNotify,
  type NotifyAuth,
} from "./notifyLogic.js";
import {
  appBaseUrl,
  assertNotifyAuthorized,
  createAdminClient,
  type AdminClient,
} from "./_supabaseAdmin.js";

type NotifyBody = {
  requestId?: string;
  /** Ignored — server derives dispatch from latest audit event (CT-19). */
  action?: string;
};

type ProfileRow = {
  id: string;
  email: string;
  full_name: string;
  role: string;
  is_active?: boolean | null;
};

type AttachmentRow = {
  storage_path: string;
  file_name: string;
};

type OutMail = {
  to: string[];
  subject: string;
  text: string;
  html: string;
};

type NotifyFail = { ok: false; status: number; error: string; detail?: string };
type NotifyOk = { ok: true; emailed: number; skipped?: string };

async function mint(supabase: AdminClient, recipientId: string, requestId: string, action: EmailAction) {
  const { data, error } = await supabase.rpc("mint_action_token", {
    p_recipient_id: recipientId,
    p_request_id: requestId,
    p_action: action,
    p_ttl_hours: 168,
  });
  if (error) throw error;
  return data as string;
}

async function resolveAttachments(
  supabase: AdminClient,
  attachments: AttachmentRow[],
): Promise<EmailAttachment[]> {
  const out: EmailAttachment[] = [];
  for (const att of attachments) {
    const { data, error } = await supabase.storage
      .from("kruispad-attachments")
      .createSignedUrl(att.storage_path, 60 * 60 * 24 * 7);
    out.push({
      fileName: att.file_name,
      signedUrl: error || !data?.signedUrl ? null : data.signedUrl,
    });
  }
  return out;
}

/** Clear a notify claim so a transient failure can retry cleanly. */
export async function releaseNotifyClaim(
  supabase: AdminClient,
  eventId: string,
  claimedAt: string,
): Promise<void> {
  await supabase
    .from("audit_events")
    .update({ notified_at: null })
    .eq("id", eventId)
    .eq("notified_at", claimedAt);
}

/**
 * Core notify orchestration — callable from the HTTP handler or in-process (api/action).
 */
export async function runNotify(opts: {
  supabase: AdminClient;
  requestId: string;
  auth: NotifyAuth;
  now?: Date;
  /** Test overrides — production reads process.env via helpers. */
  delivery?: { from?: string; sendgridKey?: string };
  /** Test override for SendGrid send. */
  sendMail?: (msg: {
    to: string[];
    from: string;
    subject: string;
    text: string;
    html: string;
  }) => Promise<void>;
}): Promise<NotifyOk | NotifyFail> {
  const now = opts.now ?? new Date();
  const { supabase, requestId, auth } = opts;
  const claimedAt = now.toISOString();
  let claimedEventId: string | null = null;

  const releaseIfClaimed = async () => {
    if (!claimedEventId) return;
    try {
      await releaseNotifyClaim(supabase, claimedEventId, claimedAt);
    } catch {
      // Best-effort rollback; surface the original failure to the caller.
    }
    claimedEventId = null;
  };

  const { data: request, error: reqError } = await supabase
    .from("payment_requests")
    .select("*")
    .eq("id", requestId)
    .maybeSingle();
  if (reqError || !request) {
    return { ok: false, status: 404, error: "request_not_found" };
  }

  // Fetch a small recent window so equal-timestamp ties (finance_pay + file_document)
  // can be broken by lifecycle rank instead of random UUID order (CT-25).
  const { data: latestRows, error: auditError } = await supabase
    .from("audit_events")
    .select("id,request_id,actor_id,action,from_status,to_status,reason,created_at,notified_at")
    .eq("request_id", requestId)
    .order("created_at", { ascending: false })
    .limit(10);
  if (auditError) {
    return { ok: false, status: 500, error: auditError.message };
  }
  const recent = (
    Array.isArray(latestRows) ? latestRows : latestRows ? [latestRows] : []
  ) as AuditEventForNotify[];
  const latest = pickLatestAuditEvent(recent);
  if (!latest) {
    return { ok: false, status: 404, error: "audit_event_not_found" };
  }

  if (auth.mode === "jwt") {
    try {
      assertJwtNotifyActor(latest, auth.userId, now);
    } catch (err) {
      const message = err instanceof Error ? err.message : "forbidden_actor";
      return {
        ok: false,
        status: 403,
        error: message,
      };
    }
  }

  // MUST-FIX: validate delivery config before claiming notified_at.
  // When `delivery` is passed (tests), do not fall back to process.env for omitted keys.
  const delivery = validateNotifyDeliveryConfig(
    opts.delivery
      ? { from: opts.delivery.from, sendgridKey: opts.delivery.sendgridKey }
      : { from: sendgridFromEnv(), sendgridKey: sendgridApiKeyEnv() },
  );
  if (!delivery.ok) {
    return { ok: false, status: 503, error: delivery.error };
  }

  // Atomic claim — replays return emailed: 0.
  const { data: claimedRows, error: claimError } = await supabase
    .from("audit_events")
    .update({ notified_at: claimedAt })
    .eq("id", latest.id)
    .is("notified_at", null)
    .select("id");
  if (claimError) {
    return { ok: false, status: 500, error: claimError.message };
  }
  const claimed = Array.isArray(claimedRows) ? claimedRows[0] : claimedRows;
  if (!claimSucceeded(claimed as { id: string } | null)) {
    return { ok: true, emailed: 0, skipped: "already_notified" };
  }
  claimedEventId = latest.id;

  try {
    const auditReason = trimDeclineReason(latest.reason);
    const fallbackReason = declineReasonFallbackFromRequest(latest.action, request);
    const eventForDispatch: AuditEventForNotify = {
      ...latest,
      reason: auditReason ?? fallbackReason,
    };
    const plan = deriveNotifyDispatch(eventForDispatch);
    if (plan.kind === "noop") {
      // No emails to send — keep claim so we do not re-process noop forever.
      return { ok: true, emailed: 0, skipped: "noop_event" };
    }

    const [{ data: requestor }, { data: roleProfiles }, { data: attachments }] = await Promise.all([
      supabase
        .from("profiles")
        .select("*")
        .eq("id", request.requestor_id)
        .eq("is_active", true)
        .maybeSingle(),
      supabase
        .from("profiles")
        .select("*")
        .eq("is_active", true)
        .in("role", ["approver_1", "approver_2", "finance", "admin"]),
      supabase.from("request_attachments").select("storage_path,file_name").eq("request_id", request.id),
    ]);

    const activeRoleProfiles = filterActiveProfiles((roleProfiles ?? []) as ProfileRow[]);
    const byRole = (role: string) => profilesByActiveRole(activeRoleProfiles, role);

    const base = appBaseUrl();
    const appLink = `${base}/requests/${request.id}`;
    const resolvedAttachments = await resolveAttachments(
      supabase,
      (attachments ?? []) as AttachmentRow[],
    );
    const summaryInput = {
      beneficiary: request.beneficiary_name as string,
      amount: Number(request.amount),
      paymentType: request.payment_type as string,
      dateRequested: request.date_requested as string,
      description: request.description as string,
      attachments: resolvedAttachments,
      link: appLink,
    };
    const plainSummary = buildPlainSummary(summaryInput);
    const htmlSummary = buildHtmlSummary(summaryInput);
    const subjectBase = `Kruispad — ${request.beneficiary_name}`;

    const messages: OutMail[] = [];

    async function actionMail(
      recipients: ProfileRow[],
      actions: EmailAction[],
      subject: string,
      intro: string,
    ) {
      for (const person of recipients) {
        if (!person.email) continue;
        const buttons: { label: string; url: string; primary?: boolean }[] = [];
        const textButtons: string[] = [];
        for (const act of actions) {
          const raw = await mint(supabase, person.id, request.id, act);
          const url = buildActionUrl(base, raw);
          const label = actionButtonLabel(act);
          buttons.push({
            label,
            url,
            primary: !act.includes("decline"),
          });
          textButtons.push(`${label}: ${url}`);
        }
        messages.push({
          to: [person.email],
          subject,
          text: `${intro}\n\n${plainSummary}\n\nActions (open in browser — do not reply):\n${textButtons.join("\n")}`,
          html: buildHtmlEmail({
            title: subject,
            intro,
            summaryHtml: htmlSummary,
            buttons,
          }),
        });
      }
    }

    for (const block of plan.actionRecipients) {
      await actionMail(
        byRole(block.role),
        block.actions,
        `${subjectBase} ${block.subjectSuffix}`,
        block.intro,
      );
    }

    if (plan.requestor && requestor?.email) {
      const loginUrl = `${base}/login`;
      const buttons = plan.requestor.loginCta
        ? [{ label: "Sign in", url: loginUrl }]
        : [{ label: "Open request", url: appLink }];
      const declineReason = plan.requestor.reason;

      // CT-26: Declined by from audit actor → profiles (name, else email).
      // In-app RPCs stamp auth.uid(); action links stamp token recipient_id —
      // both write a real human actor_id (verified; no service-role fallback needed).
      let declinedByPlain = "";
      let declinedByHtml = "";
      if (plan.kind === "declined" && latest.actor_id) {
        const { data: actorProfile } = await supabase
          .from("profiles")
          .select("id,email,full_name,role")
          .eq("id", latest.actor_id)
          .maybeSingle();
        const actor = actorProfile as ProfileRow | null;
        const line = buildDeclinedByLine(latest.action, latest.actor_id, actor);
        const roleLabel = resolveDeclineRoleLabel(latest.action, actor?.role);
        const displayName = declinerDisplayName(actor);
        if (line && roleLabel && displayName) {
          declinedByPlain = `\n\n${line}`;
          declinedByHtml = buildDeclineByHtml(roleLabel, displayName);
        }
      }

      const reasonPlain = declineReason ? `\n\nReason: ${declineReason}` : "";
      const reasonHtml = declineReason ? buildDeclineReasonHtml(declineReason) : "";
      // Order: Declined by, then Reason.
      const afterIntroParts = [declinedByHtml, reasonHtml].filter((p) => p.length > 0);
      messages.push({
        to: [requestor.email],
        subject: `${subjectBase} ${plan.requestor.subjectSuffix}`,
        text: `${plan.requestor.intro}${declinedByPlain}${reasonPlain}\n\n${plainSummary}${
          plan.requestor.loginCta ? `\n\nSign in: ${loginUrl}` : ""
        }`,
        html: buildHtmlEmail({
          title: `${subjectBase} ${plan.requestor.subjectSuffix}`,
          intro: plan.requestor.intro,
          afterIntroHtml: afterIntroParts.length > 0 ? afterIntroParts.join("\n  ") : undefined,
          summaryHtml: htmlSummary,
          buttons,
        }),
      });
    }

    if (plan.admins) {
      for (const admin of byRole("admin")) {
        if (!admin.email) continue;
        messages.push({
          to: [admin.email],
          subject: `${subjectBase} ${plan.admins.subjectSuffix}`,
          text: `${plan.admins.intro}\n\n${plainSummary}`,
          html: buildHtmlEmail({
            title: `${subjectBase} ${plan.admins.subjectSuffix}`,
            intro: plan.admins.intro,
            summaryHtml: htmlSummary,
            buttons: [{ label: "Open request", url: appLink }],
          }),
        });
      }
    }

    const send =
      opts.sendMail ??
      (async (msg) => {
        sgMail.setApiKey(delivery.sendgridKey);
        await sgMail.send({
          to: msg.to,
          from: msg.from,
          subject: msg.subject,
          text: msg.text,
          html: msg.html,
          trackingSettings: { clickTracking: { enable: false, enableText: false } },
        });
      });

    let emailed = 0;
    for (const msg of messages) {
      const recipients = [...new Set(msg.to.filter(Boolean))];
      if (recipients.length === 0) continue;
      try {
        await send({
          to: recipients,
          from: delivery.from,
          subject: msg.subject,
          text: msg.text,
          html: msg.html,
        });
      } catch (err: unknown) {
        const detail = err instanceof Error ? err.message : "send_failed";
        await releaseIfClaimed();
        return { ok: false, status: 502, error: "sendgrid_send_failed", detail };
      }
      emailed += recipients.length;
    }

    return { ok: true, emailed };
  } catch (err: unknown) {
    // Token mint / query failures after claim — release so retry can send Action Links.
    await releaseIfClaimed();
    const detail = err instanceof Error ? err.message : "notify_failed";
    return { ok: false, status: 502, error: "notify_prepare_failed", detail };
  }
}

export default async function handler(req: VercelRequest, res: VercelResponse) {
  if (req.method !== "POST") {
    res.status(405).json({ error: "method_not_allowed" });
    return;
  }

  let auth: NotifyAuth;
  try {
    auth = await assertNotifyAuthorized(req);
  } catch {
    res.status(401).json({ error: "unauthorized" });
    return;
  }

  let supabase: AdminClient;
  try {
    supabase = createAdminClient();
  } catch {
    res.status(503).json({ error: "supabase_not_configured" });
    return;
  }

  const body = (typeof req.body === "string" ? JSON.parse(req.body) : req.body) as NotifyBody;
  if (!body.requestId) {
    res.status(400).json({ error: "invalid_body" });
    return;
  }

  const result = await runNotify({
    supabase,
    requestId: body.requestId,
    auth,
  });

  if (!result.ok) {
    res.status(result.status).json({
      error: result.error,
      ...(result.detail ? { detail: result.detail } : {}),
    });
    return;
  }

  res.status(200).json({
    ok: true,
    emailed: result.emailed,
    ...(result.skipped ? { skipped: result.skipped } : {}),
  });
}
