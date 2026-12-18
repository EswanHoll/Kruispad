import { useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { useAuth } from "@/auth/useAuth";
import {
  dashboardStats,
  listStuckRequests,
  type DashboardStats,
  type StuckRequestRow,
} from "@/lib/api";
import { TabularNum } from "@/components/TabularNum";
import { formatZar } from "@/lib/format";
import {
  EMPTY_VALUE_LABEL,
  STUCK_LIST_HEADING,
  formatBeneficiaryLabel,
  formatStatusLabel,
} from "@/lib/labels";

export function DashboardPage() {
  const { profile, user } = useAuth();
  const [stats, setStats] = useState<DashboardStats | null>(null);
  const [stuck, setStuck] = useState<StuckRequestRow[]>([]);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!profile || !user) return;
    void dashboardStats(profile.role, user.id)
      .then(setStats)
      .catch((e: unknown) => setError(e instanceof Error ? e.message : "Failed to load"));
  }, [profile, user]);

  useEffect(() => {
    if (profile?.role !== "admin") {
      setStuck([]);
      return;
    }
    void listStuckRequests()
      .then(setStuck)
      .catch(() => setStuck([]));
  }, [profile?.role]);

  return (
    <div className="rise">
      <h1 style={{ marginTop: 0 }}>Dashboard</h1>
      <p style={{ maxWidth: "42rem" }}>
        Role-specific summary for pending work, approvals this month, and paid spend.
      </p>
      {error && <p className="panel" style={{ color: "var(--kp-danger)" }}>{error}</p>}
      <div className="stat-grid">
        <div className="stat">
          <div>Pending for you</div>
          <div className="value tabular-num">{stats?.pending ?? EMPTY_VALUE_LABEL}</div>
        </div>
        <div className="stat">
          <div>Approved this month</div>
          <div className="value tabular-num">{stats?.approvedThisMonth ?? EMPTY_VALUE_LABEL}</div>
        </div>
        <div className="stat">
          <div>Total paid spend</div>
          <div className="value tabular-num">
            {stats ? formatZar(stats.totalSpendZar) : EMPTY_VALUE_LABEL}
          </div>
          <div style={{ fontSize: "0.85rem", marginTop: "0.35rem", opacity: 0.85 }}>
            recorded, not reconciled
          </div>
        </div>
      </div>

      {profile?.role === "admin" && (
        <section className="panel" style={{ marginTop: "1.5rem" }}>
          <h2 style={{ marginTop: 0 }}>{STUCK_LIST_HEADING}</h2>
          <p style={{ marginTop: 0 }}>
            Open requests waiting on Approver or Finance. Reminder emails fire at 3 and 7 days
            (once per stage).
          </p>
          {stuck.length === 0 ? (
            <p>No stuck requests.</p>
          ) : (
            <ul>
              {stuck.map((row) => (
                <li key={row.id}>
                  <Link to={`/requests/${row.id}`}>
                    {formatBeneficiaryLabel(row.beneficiary_name)}{" "}
                    (<TabularNum>{formatZar(row.amount)}</TabularNum>)
                  </Link>{" "}
                  · {formatStatusLabel(row.status)} ·{" "}
                  <TabularNum>{row.days_waiting}</TabularNum> days
                </li>
              ))}
            </ul>
          )}
        </section>
      )}

      <div style={{ marginTop: "1.5rem", display: "flex", gap: "0.75rem", flexWrap: "wrap" }}>
        {(profile?.role === "requestor" || profile?.role === "admin") && (
          <Link className="btn btn-primary" to="/requests/new">
            New request
          </Link>
        )}
        {(profile?.role === "approver_1" || profile?.role === "approver_2") && (
          <Link className="btn btn-secondary" to="/queues/approval">
            Approval queue
          </Link>
        )}
        {profile?.role === "finance" && (
          <Link className="btn btn-secondary" to="/queues/payment">
            Payment queue
          </Link>
        )}
        {profile?.role === "admin" && (
          <Link className="btn btn-secondary" to="/all-requests">
            Browse all requests
          </Link>
        )}
      </div>
    </div>
  );
}
