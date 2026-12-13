import { useCallback, useEffect, useState } from "react";
import { Link, useParams } from "react-router-dom";
import { toast } from "sonner";
import { useAuth } from "@/auth/useAuth";
import { StatusBadge } from "@/components/StatusBadge";
import { getRequest, listAttachments, listAudit, transition, uploadAttachment } from "@/lib/api";
import { formatSast, formatZar } from "@/lib/format";
import {
  PAYMENT_TYPE_LABELS,
  type AuditEvent,
  type PaymentRequest,
  type PaymentRequestSummary,
  type RequestAttachment,
  type WorkflowAction,
} from "@/lib/types";
import {
  MAX_POP_ATTACHMENTS,
  MAX_UPLOAD_BYTES,
  validatePopSelection,
} from "@/lib/uploadLimits";
import { canCancelRequest, canEditRequest } from "@/lib/workflow";
import { isViewer, viewerMaySeeAttachments, viewerMaySeeAudit } from "@/lib/viewerScope";
import { supabase } from "@/lib/supabase";

function isFullRequest(
  request: PaymentRequest | PaymentRequestSummary,
): request is PaymentRequest {
  return "requestor_id" in request && "description" in request;
}

export function RequestDetailPage() {
  const { id } = useParams();
  const { profile, user } = useAuth();
  const [request, setRequest] = useState<PaymentRequest | PaymentRequestSummary | null>(null);
  const [attachments, setAttachments] = useState<RequestAttachment[]>([]);
  const [audit, setAudit] = useState<AuditEvent[]>([]);
  const [reason, setReason] = useState("");
  const [busy, setBusy] = useState(false);

  const reload = useCallback(async () => {
    if (!id || !profile) return;
    const [req, atts, events] = await Promise.all([
      getRequest(id, profile.role),
      listAttachments(id, profile.role),
      listAudit(id, profile.role),
    ]);
    setRequest(req);
    setAttachments(atts);
    setAudit(events);
  }, [id, profile]);

  useEffect(() => {
    void reload().catch((e: unknown) =>
      toast.error(e instanceof Error ? e.message : "Failed to load"),
    );
  }, [reload]);

  async function run(action: WorkflowAction, needsReason = false) {
    if (!id) return;
    if (needsReason && !reason.trim()) {
      toast.error(action === "admin_note" ? "Note is required" : "Decline reason is required");
      return;
    }
    if (action === "finance_pay") {
      if (
        !window.confirm(
          "Mark this payment as paid? This cannot be undone from the app (Paid is one-way).",
        )
      ) {
        return;
      }
    }
    setBusy(true);
    try {
      await transition(action, id, reason.trim() || undefined);
      setReason("");
      toast.success("Updated");
      await reload();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Action failed");
    } finally {
      setBusy(false);
    }
  }

  async function openFile(path: string) {
    if (!profile || !viewerMaySeeAttachments(profile.role)) {
      toast.error("Attachments are not available for your role");
      return;
    }
    const { data, error } = await supabase.storage.from("kruispad-attachments").createSignedUrl(path, 120);
    if (error) {
      toast.error(error.message);
      return;
    }
    window.open(data.signedUrl, "_blank", "noopener,noreferrer");
  }

  async function onPopUpload(fileList: FileList | null) {
    if (!fileList?.length || !id || !user) return;
    const existingPop = attachments.filter((a) => a.attachment_kind === "pop").length;
    const files = Array.from(fileList);
    const selection = validatePopSelection({
      selectedCount: files.length,
      existingPopCount: existingPop,
    });
    if (!selection.ok) {
      toast.error(selection.error);
      return;
    }
    setBusy(true);
    try {
      for (const file of files) {
        await uploadAttachment(id, user.id, file, "pop");
      }
      toast.success("Proof of Payment uploaded");
      await reload();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Upload failed");
    } finally {
      setBusy(false);
    }
  }

  if (!request || !profile || !user) {
    return <p className="panel">Loading…</p>;
  }

  const full = isFullRequest(request) ? request : null;
  const editable = full ? canEditRequest(full, profile.role, user.id) : false;
  const cancellable = full ? canCancelRequest(full, profile.role, user.id) : false;
  const showAttachments = viewerMaySeeAttachments(profile.role);
  const showAudit = viewerMaySeeAudit(profile.role);
  const viewerMode = isViewer(profile.role);

  return (
    <div className="rise" style={{ display: "grid", gap: "1.25rem", maxWidth: 900 }}>
      <div style={{ display: "flex", justifyContent: "space-between", gap: "1rem", flexWrap: "wrap" }}>
        <div>
          <h1 style={{ margin: 0 }}>{request.beneficiary_name}</h1>
          <p style={{ margin: "0.35rem 0 0" }}>
            <StatusBadge status={request.status} /> · {PAYMENT_TYPE_LABELS[request.payment_type]} ·{" "}
            {formatZar(Number(request.amount))}
          </p>
        </div>
        {editable && full && (
          <Link className="btn btn-secondary" to={`/requests/${full.id}/edit`}>
            Edit draft
          </Link>
        )}
      </div>

      <section className="panel">
        <h2 style={{ marginTop: 0 }}>Details</h2>
        <p>
          <strong>Date requested:</strong> {request.date_requested}
        </p>
        {viewerMode ? (
          <p>View-only access: amounts and status. Description, attachments, and audit are hidden.</p>
        ) : (
          full && (
            <>
              <div dangerouslySetInnerHTML={{ __html: full.description }} />
              <p>
                <strong>Approver 1:</strong> {full.approver_1_status}
                {full.approver_1_action_at ? ` · ${formatSast(full.approver_1_action_at)}` : ""}
              </p>
              <p>
                <strong>Approver 2:</strong> {full.approver_2_status}
                {full.approver_2_action_at ? ` · ${formatSast(full.approver_2_action_at)}` : ""}
              </p>
            </>
          )
        )}
        {showAttachments && (
          <>
            <h3>Request attachments</h3>
            <ul>
              {attachments
                .filter((a) => a.attachment_kind !== "pop")
                .map((a) => (
                  <li key={a.id}>
                    <button
                      type="button"
                      className="btn btn-ghost"
                      onClick={() => void openFile(a.storage_path)}
                    >
                      {a.file_name}
                    </button>
                  </li>
                ))}
              {attachments.filter((a) => a.attachment_kind !== "pop").length === 0 && (
                <li>None</li>
              )}
            </ul>
            <h3>Proof of Payment</h3>
            <ul>
              {attachments
                .filter((a) => a.attachment_kind === "pop")
                .map((a) => (
                  <li key={a.id}>
                    <button
                      type="button"
                      className="btn btn-ghost"
                      onClick={() => void openFile(a.storage_path)}
                    >
                      {a.file_name}
                    </button>
                  </li>
                ))}
              {attachments.filter((a) => a.attachment_kind === "pop").length === 0 && (
                <li>None</li>
              )}
            </ul>
          </>
        )}
      </section>

      {!viewerMode && full && (
        <section className="panel">
          <h2 style={{ marginTop: 0 }}>Actions</h2>
          <div className="field">
            <label htmlFor="reason">Decline / cancel reason or admin note</label>
            <textarea id="reason" value={reason} onChange={(e) => setReason(e.target.value)} />
          </div>
          <div style={{ display: "flex", gap: "0.6rem", flexWrap: "wrap" }}>
            {profile.role === "approver_1" &&
              full.status === "submitted" &&
              full.approver_1_status === "pending" && (
                <>
                  <button
                    className="btn btn-primary"
                    disabled={busy}
                    onClick={() => void run("approver_1_approve")}
                  >
                    Approve
                  </button>
                  <button
                    className="btn btn-danger"
                    disabled={busy}
                    onClick={() => void run("approver_1_decline", true)}
                  >
                    Decline
                  </button>
                </>
              )}
            {profile.role === "approver_2" &&
              full.status === "submitted" &&
              full.approver_2_status === "pending" && (
                <>
                  <button
                    className="btn btn-primary"
                    disabled={busy}
                    onClick={() => void run("approver_2_approve")}
                  >
                    Approve
                  </button>
                  <button
                    className="btn btn-danger"
                    disabled={busy}
                    onClick={() => void run("approver_2_decline", true)}
                  >
                    Decline
                  </button>
                </>
              )}
            {profile.role === "finance" && full.status === "fully_approved" && (
              <>
                <div className="field" style={{ width: "100%" }}>
                  <label htmlFor="pop-upload">
                    Proof of Payment (required before Mark paid) — PDF, JPG, PNG · max{" "}
                    {MAX_UPLOAD_BYTES / (1024 * 1024)} MB · up to {MAX_POP_ATTACHMENTS} files
                  </label>
                  <input
                    id="pop-upload"
                    type="file"
                    accept=".pdf,.jpg,.jpeg,.png,application/pdf,image/jpeg,image/png"
                    multiple
                    disabled={busy}
                    onChange={(e) => {
                      void onPopUpload(e.target.files);
                      e.target.value = "";
                    }}
                  />
                </div>
                <button
                  className="btn btn-primary"
                  disabled={
                    busy || attachments.filter((a) => a.attachment_kind === "pop").length < 1
                  }
                  onClick={() => void run("finance_pay")}
                >
                  Mark paid
                </button>
                <button
                  className="btn btn-danger"
                  disabled={busy}
                  onClick={() => void run("finance_decline", true)}
                >
                  Finance decline
                </button>
              </>
            )}
            {profile.role === "admin" && full.status === "paid" && (
              <button className="btn btn-primary" disabled={busy} onClick={() => void run("file_document")}>
                Mark filed
              </button>
            )}
            {cancellable && (
              <button
                className="btn btn-danger"
                disabled={busy}
                onClick={() => void run("cancel_request")}
              >
                Cancel request
              </button>
            )}
            {profile.role === "admin" && (
              <button
                className="btn btn-secondary"
                disabled={busy}
                onClick={() => void run("admin_note", true)}
              >
                Add admin note
              </button>
            )}
          </div>
        </section>
      )}

      {showAudit && (
        <section className="panel">
          <h2 style={{ marginTop: 0 }}>Audit timeline</h2>
          <ul className="timeline">
            {audit.map((event) => (
              <li key={event.id}>
                <strong>{event.action}</strong>
                <div style={{ fontSize: "0.9rem" }}>
                  {event.from_status ?? "—"} → {event.to_status ?? "—"} · {formatSast(event.created_at)}
                </div>
                {event.reason && <div>Reason: {event.reason}</div>}
              </li>
            ))}
            {audit.length === 0 && <li>No events yet.</li>}
          </ul>
        </section>
      )}
    </div>
  );
}
