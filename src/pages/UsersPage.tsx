import { useCallback, useEffect, useState, type FormEvent } from "react";
import { toast } from "sonner";
import { useAuth } from "@/auth/useAuth";
import {
  decideRegistration,
  inviteUser,
  listPendingRegistrations,
  listProfiles,
  removeUser,
  setUserRole,
} from "@/lib/api";
import { formatSast } from "@/lib/format";
import { ROLE_LABELS, type AppRole, type Profile, type RegistrationRequest } from "@/lib/types";

const ROLES = Object.keys(ROLE_LABELS) as AppRole[];

export function UsersPage() {
  const { profile: me } = useAuth();
  const [rows, setRows] = useState<Profile[]>([]);
  const [pending, setPending] = useState<RegistrationRequest[]>([]);
  const [approveRoles, setApproveRoles] = useState<Record<string, AppRole>>({});
  const [email, setEmail] = useState("");
  const [fullName, setFullName] = useState("");
  const [role, setRole] = useState<AppRole>("requestor");
  const [busy, setBusy] = useState(false);
  const [decisionBusy, setDecisionBusy] = useState<string | null>(null);
  const [removeBusy, setRemoveBusy] = useState<string | null>(null);

  const activeAdminCount = rows.filter((r) => r.role === "admin" && r.is_active).length;

  const reload = useCallback(async () => {
    const [profiles, registrations] = await Promise.all([
      listProfiles(),
      listPendingRegistrations(),
    ]);
    setRows(profiles);
    setPending(registrations);
    setApproveRoles((prev) => {
      const next: Record<string, AppRole> = {};
      for (const row of registrations) {
        next[row.id] = prev[row.id] ?? "requestor";
      }
      return next;
    });
  }, []);

  useEffect(() => {
    void reload().catch((e: unknown) => toast.error(e instanceof Error ? e.message : "Failed"));
  }, [reload]);

  async function onRoleChange(userId: string, next: AppRole) {
    try {
      const updated = await setUserRole(userId, next);
      setRows((prev) => prev.map((p) => (p.id === userId ? updated : p)));
      toast.success(
        next === "approver_1" || next === "approver_2" || next === "finance"
          ? "Role updated (previous exclusive holder demoted to Requestor)"
          : "Role updated",
      );
      await reload();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Update failed");
    }
  }

  async function onInvite(e: FormEvent) {
    e.preventDefault();
    setBusy(true);
    try {
      const result = await inviteUser(email.trim(), fullName.trim(), role);
      toast.success(
        result.emailSent
          ? result.mode === "recovery"
            ? "Invite saved. Existing account emailed a set-password link."
            : "Invite sent. They got an email to set their password."
          : "Invite saved (set-password email was not sent)",
      );
      setEmail("");
      setFullName("");
      setRole("requestor");
      await reload();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Invite failed");
    } finally {
      setBusy(false);
    }
  }

  async function onDecide(id: string, action: "approve" | "decline") {
    setDecisionBusy(id);
    try {
      const chosenRole = approveRoles[id] ?? "requestor";
      const result = await decideRegistration(id, action, chosenRole);
      if (result.action === "approve") {
        const roleLabel = ROLE_LABELS[result.role];
        toast.success(
          result.emailSent
            ? `Approved ${result.email} as ${roleLabel}. Set-password email sent.`
            : `Approved ${result.email} as ${roleLabel}`,
        );
      } else {
        toast.success(`Declined ${result.email}`);
      }
      await reload();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Decision failed");
    } finally {
      setDecisionBusy(null);
    }
  }

  function canRemove(row: Profile): { ok: true } | { ok: false; reason: string } {
    if (!me || row.id === me.id) {
      return { ok: false, reason: "You cannot remove your own account" };
    }
    if (row.role === "admin" && row.is_active && activeAdminCount <= 1) {
      return { ok: false, reason: "Cannot remove the last active admin" };
    }
    return { ok: true };
  }

  async function onRemove(row: Profile) {
    const gate = canRemove(row);
    if (!gate.ok) {
      toast.error(gate.reason);
      return;
    }

    const label = `${row.full_name || "User"} <${row.email}>`;
    const confirmed = window.confirm(
      [
        `Remove ${label}?`,
        "",
        "• Permanent delete if they have no payment/audit history (Auth user removed so the email can be re-invited).",
        "• Deactivate if they have history (preserves audit trail; they cannot sign in).",
        "",
        "This cannot be undone from the UI.",
      ].join("\n"),
    );
    if (!confirmed) return;

    setRemoveBusy(row.id);
    try {
      const result = await removeUser(row.id);
      if (result.outcome === "deleted") {
        toast.success(`Deleted ${result.email}`);
      } else {
        toast.success(`${result.email} deactivated. ${result.reason}`);
      }
      await reload();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Remove failed");
    } finally {
      setRemoveBusy(null);
    }
  }

  return (
    <div className="rise">
      <h1 style={{ marginTop: 0 }}>Users</h1>
      <p>
        Two onboarding paths: <strong>invite now</strong> (set-password email immediately), or
        approve a <strong>self-registration</strong> request (default role: Requestor). Open
        sign-up stays off until an admin approves. Pending registrants who sign in see only an
        onboarding landing page with zero payment data. Approver 1, Approver 2, and Finance each
        allow one active holder. Reassigning demotes the previous holder to Requestor and writes
        the Audit Trail. Do not seed real emails in git.
      </p>

      <section className="panel" style={{ marginBottom: 16 }}>
        <h2 style={{ marginTop: 0, fontSize: "1.05rem" }}>Pending registrations</h2>
        {pending.length === 0 ? (
          <p style={{ marginBottom: 0, color: "var(--kp-ink)" }}>No pending access requests.</p>
        ) : (
          <div className="table-scroll">
            <table className="table">
              <thead>
                <tr>
                  <th>Name</th>
                  <th>Email</th>
                  <th>Note / Ministry</th>
                  <th>Submitted</th>
                  <th>Role</th>
                  <th>Actions</th>
                </tr>
              </thead>
              <tbody>
                {pending.map((row) => (
                  <tr key={row.id}>
                    <td>{row.full_name}</td>
                    <td>{row.email}</td>
                    <td style={{ maxWidth: 220, whiteSpace: "pre-wrap" }}>
                      {row.note?.trim() ? row.note : <span className="muted-empty">No note</span>}
                    </td>
                    <td>{formatSast(row.created_at)}</td>
                    <td>
                      <select
                        aria-label={`Role for ${row.email}`}
                        value={approveRoles[row.id] ?? "requestor"}
                        disabled={decisionBusy === row.id}
                        onChange={(e) =>
                          setApproveRoles((prev) => ({
                            ...prev,
                            [row.id]: e.target.value as AppRole,
                          }))
                        }
                      >
                        {ROLES.map((r) => (
                          <option key={r} value={r}>
                            {ROLE_LABELS[r]}
                          </option>
                        ))}
                      </select>
                    </td>
                    <td>
                      <div style={{ display: "flex", gap: "0.4rem", flexWrap: "wrap" }}>
                        <button
                          type="button"
                          className="btn btn-primary"
                          disabled={decisionBusy === row.id}
                          onClick={() => void onDecide(row.id, "approve")}
                        >
                          {decisionBusy === row.id ? "…" : "Approve"}
                        </button>
                        <button
                          type="button"
                          className="btn btn-secondary"
                          disabled={decisionBusy === row.id}
                          onClick={() => void onDecide(row.id, "decline")}
                        >
                          Decline
                        </button>
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>

      <form className="panel" onSubmit={onInvite} style={{ marginBottom: 16 }}>
        <h2 style={{ marginTop: 0, fontSize: "1.05rem" }}>Invite</h2>
        <div className="field">
          <label htmlFor="invite-email">Email</label>
          <input
            id="invite-email"
            type="email"
            required
            value={email}
            onChange={(e) => setEmail(e.target.value)}
          />
        </div>
        <div className="field">
          <label htmlFor="invite-name">Full name</label>
          <input
            id="invite-name"
            value={fullName}
            onChange={(e) => setFullName(e.target.value)}
          />
        </div>
        <div className="field">
          <label htmlFor="invite-role">Role</label>
          <select
            id="invite-role"
            value={role}
            onChange={(e) => setRole(e.target.value as AppRole)}
          >
            {ROLES.map((r) => (
              <option key={r} value={r}>
                {ROLE_LABELS[r]}
              </option>
            ))}
          </select>
        </div>
        <button className="btn btn-primary" type="submit" disabled={busy}>
          {busy ? "Sending invite…" : "Send invite"}
        </button>
      </form>

      <div className="panel table-scroll">
        <table className="table">
          <thead>
            <tr>
              <th>Name</th>
              <th>Email</th>
              <th>Status</th>
              <th>Role</th>
              <th>Actions</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((row) => {
              const gate = canRemove(row);
              const removing = removeBusy === row.id;
              return (
                <tr key={row.id}>
                  <td>{row.full_name}</td>
                  <td>{row.email}</td>
                  <td>{row.is_active ? "Active" : "Inactive"}</td>
                  <td>
                    <select
                      value={row.role}
                      disabled={!row.is_active}
                      onChange={(e) => void onRoleChange(row.id, e.target.value as AppRole)}
                    >
                      {ROLES.map((r) => (
                        <option key={r} value={r}>
                          {ROLE_LABELS[r]}
                        </option>
                      ))}
                    </select>
                  </td>
                  <td>
                    <button
                      type="button"
                      className="btn btn-secondary"
                      disabled={!gate.ok || removing}
                      title={gate.ok ? "Delete or deactivate this user" : gate.reason}
                      onClick={() => void onRemove(row)}
                    >
                      {removing ? "…" : "Remove"}
                    </button>
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    </div>
  );
}
