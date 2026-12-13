import type { VercelRequest, VercelResponse } from "@vercel/node";
import {
  actionLinkStatusCopy,
  resolveActionLinkStatus,
  type ActionLinkStatus,
} from "../src/lib/actionLinkStatus.js";
import { actionRequiresReason, isEmailAction } from "../src/lib/emailActions.js";
import { safeAwaitNotify } from "../src/lib/notifyClient.js";
import {
  countByKind,
  MAX_POP_ATTACHMENTS,
  validateUploadFile,
} from "../src/lib/uploadLimits.js";
import { createAdminClient } from "./_supabaseAdmin.js";
import { runNotify } from "./notify.js";

/**
 * GET  ?token=… → peek token + request summary + attachments (no login)
 * POST { token, reason? } → execute_email_action
 * POST { token, step: "prepare_pop", fileName, contentType, byteSize }
 *      → signed upload URL for Proof of Payment (finance_pay only)
 * POST { token, step: "confirm_pop", storagePath, fileName, contentType, byteSize }
 *      → register POP via service-role RPC (finance_pay only)
 */

type ActionBody = {
  token?: string;
  reason?: string;
  step?: "prepare_pop" | "confirm_pop" | "execute";
  fileName?: string;
  contentType?: string;
  byteSize?: number;
  storagePath?: string;
};

const TERMINAL_LINK_STATUSES: ReadonlySet<ActionLinkStatus> = new Set([
  "used",
  "expired",
  "revoked",
  "cancelled",
]);

export default async function handler(req: VercelRequest, res: VercelResponse) {
  let supabase;
  try {
    supabase = createAdminClient();
  } catch {
    res.status(503).json({ error: "supabase_not_configured" });
    return;
  }

  if (req.method === "GET") {
    const token = typeof req.query.token === "string" ? req.query.token : "";
    if (!token) {
      res.status(400).json({ error: "missing_token" });
      return;
    }
    const { data, error } = await supabase.rpc("peek_action_token", { p_token: token });
    if (error) {
      res.status(404).json({ error: error.message });
      return;
    }
    const row = Array.isArray(data) ? data[0] : data;
    if (!row) {
      res.status(404).json({ error: "not_found" });
      return;
    }

    const linkStatus = resolveActionLinkStatus({
      usedAt: row.used_at,
      expiresAt: row.expires_at,
      action: row.action,
      requestStatus: row.status,
    });
    const statusCopy = actionLinkStatusCopy(linkStatus);

    // M1: terminal links get summary-free status only — never signed attachment URLs.
    if (TERMINAL_LINK_STATUSES.has(linkStatus)) {
      res.status(200).json({
        action: row.action,
        requiresReason: false,
        requiresPop: false,
        popCount: 0,
        maxPopAttachments: MAX_POP_ATTACHMENTS,
        expiresAt: row.expires_at,
        usedAt: row.used_at,
        linkStatus,
        linkStatusTitle: statusCopy.title,
        linkStatusBody: statusCopy.body,
        recipientName: row.recipient_name,
        request: {
          id: row.request_id,
          status: row.status,
        },
        attachments: [],
      });
      return;
    }

    const { data: attachments } = await supabase
      .from("request_attachments")
      .select("id,file_name,storage_path,content_type,byte_size,attachment_kind")
      .eq("request_id", row.request_id);

    const files = [];
    for (const att of attachments ?? []) {
      const signed = await supabase.storage
        .from("kruispad-attachments")
        .createSignedUrl(att.storage_path, 60 * 30);
      files.push({
        file_name: att.file_name,
        content_type: att.content_type,
        byte_size: att.byte_size,
        attachment_kind: att.attachment_kind ?? "request",
        url: signed.data?.signedUrl ?? null,
      });
    }

    const counts = countByKind(
      (attachments ?? []).map((a) => ({
        kind: (a.attachment_kind as "request" | "pop" | null) ?? "request",
      })),
    );

    res.status(200).json({
      action: row.action,
      requiresReason: isEmailAction(row.action) ? actionRequiresReason(row.action) : false,
      requiresPop: row.action === "finance_pay",
      popCount: counts.pop,
      maxPopAttachments: MAX_POP_ATTACHMENTS,
      expiresAt: row.expires_at,
      usedAt: row.used_at,
      linkStatus,
      linkStatusTitle: statusCopy.title,
      linkStatusBody: statusCopy.body,
      recipientName: row.recipient_name,
      request: {
        id: row.request_id,
        beneficiary_name: row.beneficiary_name,
        amount: row.amount,
        payment_type: row.payment_type,
        description: row.description,
        status: row.status,
        date_requested: row.date_requested,
      },
      attachments: files,
    });
    return;
  }

  if (req.method === "POST") {
    const body = (typeof req.body === "string" ? JSON.parse(req.body) : req.body) as ActionBody;
    if (!body.token) {
      res.status(400).json({ error: "missing_token" });
      return;
    }

    const { data: peeked, error: peekError } = await supabase.rpc("peek_action_token", {
      p_token: body.token,
    });
    if (peekError) {
      res.status(404).json({ error: peekError.message });
      return;
    }
    const peekRow = Array.isArray(peeked) ? peeked[0] : peeked;
    if (!peekRow || !isEmailAction(peekRow.action)) {
      res.status(404).json({ error: "not_found" });
      return;
    }
    if (peekRow.used_at) {
      res.status(409).json({ error: "token_already_used" });
      return;
    }
    if (new Date(peekRow.expires_at).getTime() <= Date.now()) {
      res.status(409).json({ error: "token_expired" });
      return;
    }

    // --- POP upload steps (CT-11 / ADR-0007 Finance Pay page) ---
    if (body.step === "prepare_pop" || body.step === "confirm_pop") {
      if (peekRow.action !== "finance_pay") {
        res.status(400).json({ error: "pop_only_for_finance_pay" });
        return;
      }

      const { data: existing } = await supabase
        .from("request_attachments")
        .select("attachment_kind")
        .eq("request_id", peekRow.request_id);
      const counts = countByKind(
        (existing ?? []).map((a) => ({
          kind: (a.attachment_kind as "request" | "pop" | null) ?? "request",
        })),
      );

      const contentType = body.contentType ?? "";
      const byteSize = Number(body.byteSize ?? 0);
      const fileName = (body.fileName ?? "").trim();
      if (!fileName) {
        res.status(400).json({ error: "file_name_required" });
        return;
      }

      const check = validateUploadFile({
        contentType,
        byteSize,
        kind: "pop",
        existingRequestCount: counts.request,
        existingPopCount: counts.pop,
      });
      if (!check.ok) {
        res.status(400).json({ error: check.error });
        return;
      }

      if (body.step === "prepare_pop") {
        const safeName = fileName.replace(/[^\w.-]+/g, "_");
        const storagePath = `${peekRow.recipient_id}/${peekRow.request_id}/pop-${crypto.randomUUID()}-${safeName}`;
        const { data: signed, error: signError } = await supabase.storage
          .from("kruispad-attachments")
          .createSignedUploadUrl(storagePath);
        if (signError || !signed) {
          res.status(500).json({ error: signError?.message ?? "signed_upload_failed" });
          return;
        }
        res.status(200).json({
          ok: true,
          storagePath,
          token: signed.token,
          path: signed.path,
          signedUrl: signed.signedUrl,
        });
        return;
      }

      // confirm_pop
      const storagePath = (body.storagePath ?? "").trim();
      if (!storagePath.startsWith(`${peekRow.recipient_id}/${peekRow.request_id}/`)) {
        res.status(400).json({ error: "invalid_storage_path" });
        return;
      }

      const { data: registered, error: regError } = await supabase.rpc(
        "register_attachment_for_actor",
        {
          p_actor: peekRow.recipient_id,
          p_request_id: peekRow.request_id,
          p_storage_path: storagePath,
          p_file_name: fileName,
          p_content_type: contentType,
          p_byte_size: byteSize,
          p_kind: "pop",
          p_channel: "email_link",
        },
      );
      if (regError) {
        res.status(400).json({ error: regError.message });
        return;
      }
      res.status(200).json({ ok: true, attachment: registered });
      return;
    }

    // --- Execute action (default) ---
    if (actionRequiresReason(peekRow.action) && !body.reason?.trim()) {
      res.status(400).json({ error: "decline_reason_required" });
      return;
    }

    if (peekRow.action === "finance_pay") {
      const { data: existing } = await supabase
        .from("request_attachments")
        .select("attachment_kind")
        .eq("request_id", peekRow.request_id);
      const counts = countByKind(
        (existing ?? []).map((a) => ({
          kind: (a.attachment_kind as "request" | "pop" | null) ?? "request",
        })),
      );
      if (counts.pop < 1) {
        res.status(400).json({ error: "pop_required" });
        return;
      }
    }

    const { data, error } = await supabase.rpc("execute_email_action", {
      p_token: body.token,
      p_reason: body.reason?.trim() || null,
    });
    if (error) {
      res.status(400).json({ error: error.message });
      return;
    }

    const result = data as { id: string; status: string };

    // In-process notify (no HTTP hop). Trusted server path — skip JWT actor window.
    const notifyResult = await safeAwaitNotify(async () => {
      const outcome = await runNotify({
        supabase,
        requestId: result.id,
        auth: { mode: "secret" },
      });
      // Synthesize a Response so safeAwaitNotify can treat success/failure uniformly.
      if (!outcome.ok) {
        return new Response(JSON.stringify({ error: outcome.error }), {
          status: outcome.status,
          headers: { "Content-Type": "application/json" },
        });
      }
      return new Response(JSON.stringify(outcome), {
        status: 200,
        headers: { "Content-Type": "application/json" },
      });
    });

    res.status(200).json({
      ok: true,
      request: data,
      notified: notifyResult.ok,
      ...(notifyResult.ok ? {} : { notifyError: notifyResult.error }),
    });
    return;
  }

  res.status(405).json({ error: "method_not_allowed" });
}
