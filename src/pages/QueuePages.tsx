import { useEffect, useState } from "react";
import { useAuth } from "@/auth/useAuth";
import { RequestTable } from "@/components/RequestTable";
import { listAllRequests, listByStatus } from "@/lib/api";
import type { PaymentRequest, PaymentRequestSummary } from "@/lib/types";

export function ApprovalQueuePage() {
  const { profile } = useAuth();
  const [rows, setRows] = useState<PaymentRequest[]>([]);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    void listByStatus("submitted")
      .then((data) => {
        if (profile?.role === "approver_1") {
          setRows(data.filter((row) => row.approver_1_status === "pending"));
        } else if (profile?.role === "approver_2") {
          setRows(data.filter((row) => row.approver_2_status === "pending"));
        } else {
          setRows(data);
        }
      })
      .catch((e: unknown) => setError(e instanceof Error ? e.message : "Failed"));
  }, [profile?.role]);

  return (
    <div className="rise">
      <h1 style={{ marginTop: 0 }}>Approval queue</h1>
      {error && <p style={{ color: "var(--kp-danger)" }}>{error}</p>}
      <RequestTable rows={rows} />
    </div>
  );
}

function StatusQueue({ title, status }: { title: string; status: PaymentRequest["status"] }) {
  const [rows, setRows] = useState<PaymentRequest[]>([]);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    void listByStatus(status)
      .then(setRows)
      .catch((e: unknown) => setError(e instanceof Error ? e.message : "Failed"));
  }, [status]);

  return (
    <div className="rise">
      <h1 style={{ marginTop: 0 }}>{title}</h1>
      {error && <p style={{ color: "var(--kp-danger)" }}>{error}</p>}
      <RequestTable rows={rows} />
    </div>
  );
}

export function PaymentQueuePage() {
  return <StatusQueue title="Payment queue" status="fully_approved" />;
}

export function FilingQueuePage() {
  return <StatusQueue title="Filing queue" status="paid" />;
}

/** @deprecated Use FilingQueuePage */
export const PrintQueuePage = FilingQueuePage;

export function AllRequestsPage() {
  const { profile } = useAuth();
  const [rows, setRows] = useState<Array<PaymentRequest | PaymentRequestSummary>>([]);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    void listAllRequests(profile?.role)
      .then(setRows)
      .catch((e: unknown) => setError(e instanceof Error ? e.message : "Failed"));
  }, [profile?.role]);

  return (
    <div className="rise">
      <h1 style={{ marginTop: 0 }}>All requests</h1>
      {profile?.role === "viewer" && (
        <p>View-only: amounts and status. Attachments and the audit trail are hidden.</p>
      )}
      {error && <p style={{ color: "var(--kp-danger)" }}>{error}</p>}
      <RequestTable rows={rows as PaymentRequest[]} />
    </div>
  );
}
