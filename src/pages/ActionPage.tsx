import { useCallback, useEffect, useState, type FormEvent } from "react";
import { Link, useParams } from "react-router-dom";
import { toast } from "sonner";
import {
  actionLinkStatusCopy,
  resolveActionLinkStatus,
  type ActionLinkStatus,
} from "@/lib/actionLinkStatus";
import { actionButtonLabel, actionRequiresReason, isEmailAction } from "@/lib/emailActions";
import {
  terminalRequestSummary,
  usableRequestSummary,
} from "@/lib/actionLinkSummary";
import { formatAuditActionLabel } from "@/lib/labels";
import { API } from "@/lib/paths";
import {
  MAX_POP_ATTACHMENTS,
  MAX_UPLOAD_BYTES,
  validatePopSelection,
  validateUploadFile,
} from "@/lib/uploadLimits";
import type { PaymentType } from "@/lib/types";

type Preview = {
  action: string;
  requiresReason: boolean;
  requiresPop?: boolean;
  popCount?: number;
  maxPopAttachments?: number;
  expiresAt: string;
  usedAt: string | null;
  linkStatus?: ActionLinkStatus;
  linkStatusTitle?: string;
  linkStatusBody?: string;
  recipientName: string;
  /** Terminal GET /api/action responses omit request details (id + status only). */
  request: {
    id: string;
    status: string;
    beneficiary_name?: string | null;
    amount?: number | null;
    payment_type?: PaymentType | null;
    description?: string | null;
    date_requested?: string | null;
  };
  attachments: {
    file_name: string;
    url: string | null;
    byte_size: number;
    attachment_kind?: string;
  }[];
};

function terminalFromPreview(preview: Preview): {
  status: ActionLinkStatus;
  title: string;
  body: string;
} {
  const status =
    preview.linkStatus ??
    resolveActionLinkStatus({
      usedAt: preview.usedAt,
      expiresAt: preview.expiresAt,
      action: preview.action,
      requestStatus: preview.request.status,
    });
  const copy = actionLinkStatusCopy(status);
  return {
    status,
    title: preview.linkStatusTitle ?? copy.title,
    body: preview.linkStatusBody ?? copy.body,
  };
}

export function ActionPage() {
  const { token = "" } = useParams();
  const [preview, setPreview] = useState<Preview | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [reason, setReason] = useState("");
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState(false);
  const [popFiles, setPopFiles] = useState<File[]>([]);
  const [popUploaded, setPopUploaded] = useState(0);

  const loadPreview = useCallback(async () => {
    const res = await fetch(`${API.action}?token=${encodeURIComponent(token)}`);
    const body = await res.json();
    if (!res.ok) throw new Error(body.error ?? "Invalid link");
    setPreview(body as Preview);
    setPopUploaded(Number((body as Preview).popCount ?? 0));
  }, [token]);

  useEffect(() => {
    if (!token) return;
    void loadPreview().catch((e: unknown) =>
      setError(e instanceof Error ? e.message : "Failed to load"),
    );
  }, [token, loadPreview]);

  async function uploadPopFiles(files: File[]): Promise<number> {
    const selection = validatePopSelection({
      selectedCount: files.length,
      existingPopCount: popUploaded,
      maxPop: preview?.maxPopAttachments ?? MAX_POP_ATTACHMENTS,
    });
    if (!selection.ok) throw new Error(selection.error);

    let uploaded = popUploaded;
    for (const file of files) {
      const check = validateUploadFile({
        contentType: file.type,
        byteSize: file.size,
        kind: "pop",
        existingRequestCount: 0,
        existingPopCount: uploaded,
      });
      if (!check.ok) throw new Error(check.error);

      const prepareRes = await fetch(API.action, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          token,
          step: "prepare_pop",
          fileName: file.name,
          contentType: file.type,
          byteSize: file.size,
        }),
      });
      const prepareBody = await prepareRes.json();
      if (!prepareRes.ok) throw new Error(prepareBody.error ?? "Could not prepare upload");

      const putRes = await fetch(prepareBody.signedUrl as string, {
        method: "PUT",
        headers: {
          "Content-Type": file.type,
          "x-upsert": "false",
        },
        body: file,
      });
      if (!putRes.ok) {
        throw new Error("Storage upload failed");
      }

      const confirmRes = await fetch(API.action, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          token,
          step: "confirm_pop",
          storagePath: prepareBody.storagePath,
          fileName: file.name,
          contentType: file.type,
          byteSize: file.size,
        }),
      });
      const confirmBody = await confirmRes.json();
      if (!confirmRes.ok) throw new Error(confirmBody.error ?? "Could not register POP");
      uploaded += 1;
    }
    setPopUploaded(uploaded);
    return uploaded;
  }

  async function onConfirm(e?: FormEvent) {
    e?.preventDefault();
    if (!preview || !isEmailAction(preview.action)) return;
    if (actionRequiresReason(preview.action) && !reason.trim()) {
      toast.error("Decline reason is required");
      return;
    }
    setBusy(true);
    try {
      let pops = popUploaded;
      if (preview.requiresPop && popFiles.length > 0) {
        pops = await uploadPopFiles(popFiles);
        setPopFiles([]);
      }
      if (preview.requiresPop && pops < 1) {
        throw new Error("Upload at least one Proof of Payment (PDF, JPG, or PNG) before Mark Paid");
      }

      const res = await fetch(API.action, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ token, reason: reason.trim() || undefined }),
      });
      const body = await res.json();
      if (!res.ok) throw new Error(body.error ?? "Action failed");
      setDone(true);
      toast.success("Done");
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Action failed");
      try {
        await loadPreview();
      } catch {
        /* ignore reload errors */
      }
    } finally {
      setBusy(false);
    }
  }

  if (error) {
    return (
      <div className="login-hero">
        <div className="login-card">
          <h1>Kruispad</h1>
          <p style={{ color: "var(--kp-danger)", fontWeight: 700 }}>This link is invalid</p>
          <p>It may be expired, revoked, or mistyped. Request a fresh email link or sign in.</p>
          <Link className="btn btn-secondary" to="/login">
            Magic link sign-in
          </Link>
        </div>
      </div>
    );
  }

  if (!preview) {
    return (
      <div className="login-hero">
        <div className="login-card">Loading secure action…</div>
      </div>
    );
  }

  const terminal = terminalFromPreview(preview);
  const label = isEmailAction(preview.action)
    ? actionButtonLabel(preview.action)
    : formatAuditActionLabel(preview.action);
  const needsReason = isEmailAction(preview.action) && actionRequiresReason(preview.action);
  const needsPop = Boolean(preview.requiresPop);
  const requestAttachments = preview.attachments.filter((a) => a.attachment_kind !== "pop");
  const popAttachments = preview.attachments.filter((a) => a.attachment_kind === "pop");
  const unusable = terminal.status !== "usable";
  const terminalSummary = terminalRequestSummary(preview.request);
  const usableSummary = usableRequestSummary(preview.request);

  if (unusable && !done) {
    return (
      <div className="login-hero">
        <div className="login-card action-card rise">
          <h1>Kruispad</h1>
          <div className="panel" role="status">
            <p style={{ fontWeight: 700, marginTop: 0, color: "var(--kp-danger)" }}>
              {terminal.title}
            </p>
            <p>{terminal.body}</p>
            {terminalSummary ? (
              <p className="tabular-num" style={{ fontSize: "0.9rem", color: "var(--kp-ink)" }}>
                {terminalSummary}
              </p>
            ) : null}
            <Link className="btn btn-secondary" to="/login">
              Magic link sign-in (optional)
            </Link>
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className="login-hero">
      <div className="login-card action-card rise">
        <h1>Kruispad</h1>
        <p style={{ marginTop: 0, fontWeight: 600, color: "var(--kp-teal)" }}>
          Hello {preview.recipientName || "there"}. Confirm <strong>{label}</strong>
        </p>

        {done ? (
          <div className="panel">
            <p style={{ fontWeight: 700, marginTop: 0 }}>Action recorded.</p>
            <p>Audit trail updated with channel = email link. You can close this tab.</p>
            <Link className="btn btn-secondary" to="/login">
              Magic link sign-in (optional)
            </Link>
          </div>
        ) : (
          <form onSubmit={onConfirm}>
            <div className="panel" style={{ marginBottom: "1rem" }}>
              <h2 style={{ marginTop: 0 }}>
                {preview.request.beneficiary_name?.trim() || "Payment request"}
              </h2>
              {usableSummary ? <p className="tabular-num">{usableSummary}</p> : null}
              {preview.request.description ? (
                <div dangerouslySetInnerHTML={{ __html: preview.request.description }} />
              ) : null}
              <h3>Request attachments</h3>
              <ul>
                {requestAttachments.map((a) => (
                  <li key={a.file_name}>
                    {a.url ? (
                      <a href={a.url} target="_blank" rel="noreferrer">
                        {a.file_name}
                      </a>
                    ) : (
                      a.file_name
                    )}
                  </li>
                ))}
                {requestAttachments.length === 0 && <li>None</li>}
              </ul>
              {(needsPop || popAttachments.length > 0) && (
                <>
                  <h3>Proof of Payment</h3>
                  <ul>
                    {popAttachments.map((a) => (
                      <li key={`pop-${a.file_name}`}>
                        {a.url ? (
                          <a href={a.url} target="_blank" rel="noreferrer">
                            {a.file_name}
                          </a>
                        ) : (
                          a.file_name
                        )}
                      </li>
                    ))}
                    {popAttachments.length === 0 && popUploaded === 0 && (
                      <li>None yet (required before Mark Paid)</li>
                    )}
                    {popUploaded > popAttachments.length && (
                      <li>
                        <span className="tabular-num">
                          {popUploaded - popAttachments.length}
                        </span>{" "}
                        newly uploaded this session
                      </li>
                    )}
                  </ul>
                </>
              )}
            </div>

            {needsPop && (
              <div className="field">
                <label htmlFor="pop">
                  Proof of Payment (required). PDF, JPG, PNG. Max{" "}
                  {MAX_UPLOAD_BYTES / (1024 * 1024)} MB · up to{" "}
                  {preview.maxPopAttachments ?? MAX_POP_ATTACHMENTS} files
                </label>
                <input
                  id="pop"
                  type="file"
                  accept=".pdf,.jpg,.jpeg,.png,application/pdf,image/jpeg,image/png"
                  multiple
                  onChange={(e) => {
                    const files = Array.from(e.target.files ?? []);
                    const check = validatePopSelection({
                      selectedCount: files.length,
                      existingPopCount: popUploaded,
                      maxPop: preview.maxPopAttachments ?? MAX_POP_ATTACHMENTS,
                    });
                    if (!check.ok) {
                      toast.error(check.error);
                      setPopFiles([]);
                      e.target.value = "";
                      return;
                    }
                    setPopFiles(files);
                  }}
                />
                {popFiles.length > 0 && (
                  <p style={{ fontSize: "0.9rem" }}>
                    Selected: {popFiles.map((f) => f.name).join(", ")}
                  </p>
                )}
              </div>
            )}

            {needsReason && (
              <div className="field">
                <label htmlFor="reason">Decline reason</label>
                <textarea
                  id="reason"
                  required
                  value={reason}
                  onChange={(e) => setReason(e.target.value)}
                />
              </div>
            )}

            <button className="btn btn-primary" type="submit" disabled={busy} style={{ width: "100%" }}>
              {busy ? "Working…" : label}
            </button>
          </form>
        )}
      </div>
    </div>
  );
}
