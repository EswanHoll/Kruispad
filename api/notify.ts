import type { VercelRequest, VercelResponse } from "@vercel/node";
import sgMail from "@sendgrid/mail";
import {
  actionButtonLabel,
  buildActionUrl,
  type EmailAction,
} from "../src/lib/emailActions.js";
import {
  buildHtmlEmail,
  buildHtmlSummary,
  buildPlainSummary,
  type EmailAttachment,
} from "../src/lib/emailTemplates.js";
import { filterActiveProfiles, profilesByActiveRole } from "../src/lib/notifyRecipients.js";
import { sendgridApiKeyEnv, sendgridFromEnv } from "./_env.js";
import {
  appBaseUrl,
  assertNotifyAuthorized,
  createAdminClient,
  type AdminClient,
} from "./_supabaseAdmin.js";

type NotifyBody = {
  requestId?: string;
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

/** Sign attachment URLs (7-day expiry unchanged). File names come from DB. */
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

export default async function handler(req: VercelRequest, res: VercelResponse) {
  if (req.method !== "POST") {
    res.status(405).json({ error: "method_not_allowed" });
    return;
  }

  try {
    await assertNotifyAuthorized(req);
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
  if (!body.requestId || !body.action) {
    res.status(400).json({ error: "invalid_body" });
    return;
  }

  const { data: request, error: reqError } = await supabase
    .from("payment_requests")
    .select("*")
    .eq("id", body.requestId)
    .maybeSingle();
  if (reqError || !request) {
    res.status(404).json({ error: "request_not_found" });
    return;
  }

  // MED-1: never email inactive profiles (match cron/reminders.ts).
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
  const action = body.action;

  type OutMail = {
    to: string[];
    subject: string;
    text: string;
    html: string;
  };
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

  if (action === "submit") {
    await actionMail(
      byRole("approver_1"),
      ["approver_1_approve", "approver_1_decline"],
      `${subjectBase} — awaiting your approval`,
      "A payment request was submitted. Use the buttons below (no login).",
    );
    await actionMail(
      byRole("approver_2"),
      ["approver_2_approve", "approver_2_decline"],
      `${subjectBase} — awaiting your approval`,
      "A payment request was submitted. Use the buttons below (no login).",
    );
  } else if (
    (action === "approver_1_approve" || action === "approver_2_approve") &&
    request.status === "fully_approved"
  ) {
    await actionMail(
      byRole("finance"),
      ["finance_pay", "finance_decline"],
      `${subjectBase} — fully approved, ready to pay`,
      "Both approvers approved. Open the Pay page, upload Proof of Payment, then mark paid — or decline with a reason (no login).",
    );
  } else if (action === "approver_1_approve" || action === "approver_2_approve") {
    if (requestor?.email) {
      messages.push({
        to: [requestor.email],
        subject: `${subjectBase} — partial approval`,
        text: `One approver has approved. Awaiting the second approval.\n\n${plainSummary}`,
        html: buildHtmlEmail({
          title: `${subjectBase} — partial approval`,
          intro: "One approver has approved. Awaiting the second approval.",
          summaryHtml: htmlSummary,
          buttons: [{ label: "Open request", url: appLink }],
        }),
      });
    }
  } else if (
    action === "approver_1_decline" ||
    action === "approver_2_decline" ||
    action === "finance_decline"
  ) {
    if (requestor?.email) {
      messages.push({
        to: [requestor.email],
        subject: `${subjectBase} — declined (returned to Drafted)`,
        text: `Your request was declined and returned to Drafted. Sign in with a magic link to revise.\n\n${plainSummary}\n\nMagic link sign-in: ${base}/login`,
        html: buildHtmlEmail({
          title: `${subjectBase} — declined`,
          intro: "Your request was declined and returned to Drafted. Use a magic link to sign in and revise.",
          summaryHtml: htmlSummary,
          buttons: [{ label: "Magic link sign-in", url: `${base}/login` }],
        }),
      });
    }
  } else if (action === "finance_pay") {
    const admins = byRole("admin");
    await actionMail(
      admins,
      ["file_document"],
      `${subjectBase} — paid, ready to file`,
      "Payment executed. Mark the document filed (no login).",
    );
    if (requestor?.email) {
      messages.push({
        to: [requestor.email],
        subject: `${subjectBase} — paid`,
        text: `Payment was executed. Pending filing.\n\n${plainSummary}`,
        html: buildHtmlEmail({
          title: `${subjectBase} — paid`,
          intro: "Payment was executed. Pending filing.",
          summaryHtml: htmlSummary,
          buttons: [{ label: "Open request", url: appLink }],
        }),
      });
    }
  } else if (action === "file_document") {
    if (requestor?.email) {
      messages.push({
        to: [requestor.email],
        subject: `${subjectBase} — filed`,
        text: `Document filed. Workflow complete.\n\n${plainSummary}`,
        html: buildHtmlEmail({
          title: `${subjectBase} — filed`,
          intro: "Document filed. Workflow complete.",
          summaryHtml: htmlSummary,
          buttons: [{ label: "Open request", url: appLink }],
        }),
      });
    }
  } else if (action === "cancel_request") {
    if (requestor?.email) {
      messages.push({
        to: [requestor.email],
        subject: `${subjectBase} — cancelled`,
        text: `This payment request was cancelled.\n\n${plainSummary}`,
        html: buildHtmlEmail({
          title: `${subjectBase} — cancelled`,
          intro: "This payment request was cancelled.",
          summaryHtml: htmlSummary,
          buttons: [{ label: "Open request", url: appLink }],
        }),
      });
    }
  }

  // ADR-0006 dual-read: scoped BWS names first, then host unsuffixed names.
  const sendgridKey = sendgridApiKeyEnv();
  const from = sendgridFromEnv() ?? "noreply@gekkoflow.com";

  if (!sendgridKey) {
    res.status(202).json({
      ok: true,
      emailed: 0,
      prepared: messages.length,
      skipped: "sendgrid_not_configured",
    });
    return;
  }

  sgMail.setApiKey(sendgridKey);
  let emailed = 0;
  for (const msg of messages) {
    const recipients = [...new Set(msg.to.filter(Boolean))];
    if (recipients.length === 0) continue;
    try {
      await sgMail.send({
        to: recipients,
        from,
        subject: msg.subject,
        text: msg.text,
        html: msg.html,
        // Action links are single-use tokens: never route them through click tracking.
        trackingSettings: { clickTracking: { enable: false, enableText: false } },
      });
    } catch (err: unknown) {
      const detail = err instanceof Error ? err.message : "send_failed";
      res.status(502).json({ error: "sendgrid_send_failed", detail });
      return;
    }
    emailed += recipients.length;
  }

  res.status(200).json({ ok: true, emailed });
}
