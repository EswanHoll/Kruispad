import {
  useCallback,
  useEffect,
  useId,
  useRef,
  useState,
  type FormEvent,
} from "react";
import { createPortal } from "react-dom";
import { toast } from "sonner";
import { useAuth } from "@/auth/useAuth";
import {
  decideRegistration,
  inviteUser,
  listPendingRegistrations,
  listProfiles,
  removeUser,
  updateUser,
} from "@/lib/api";
import { formatSast } from "@/lib/format";
import {
  ROLE_LABELS,
  isExclusiveRole,
  type AppRole,
  type Profile,
  type RegistrationRequest,
} from "@/lib/types";

const ROLES = Object.keys(ROLE_LABELS) as AppRole[];

type EditDraft = {
  fullName: string;
  email: string;
  role: AppRole;
  isActive: boolean;
};

export function UsersPage() {
  const { profile: me } = useAuth();
  const editTitleId = useId();
  const editNameRef = useRef<HTMLInputElement | null>(null);
  const [rows, setRows] = useState<Profile[]>([]);
  const [pending, setPending] = useState<RegistrationRequest[]>([]);
  const [approveRoles, setApproveRoles] = useState<Record<string, AppRole>>({});
  const [email, setEmail] = useState("");
  const [fullName, setFullName] = useState("");
  const [role, setRole] = useState<AppRole>("requestor");
  const [busy, setBusy] = useState(false);
  const [decisionBusy, setDecisionBusy] = useState<string | null>(null);
  const [removeBusy, setRemoveBusy] = useState<string | null>(null);
  const [editing, setEditing] = useState<Profile | null>(null);
  const [editDraft, setEditDraft] = useState<EditDraft | null>(null);
  const [editBusy, setEditBusy] = useState(false);

  const activeAdminCount = rows.filter((r) => r.role === "admin" && r.is_active).length;
  const editOpen = Boolean(editing && editDraft);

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

  useEffect(() => {
    if (!editOpen) return;
    const frame = window.requestAnimationFrame(() => {
      editNameRef.current?.focus();
    });
    return () => window.cancelAnimationFrame(frame);
  }, [editOpen]);

  useEffect(() => {
    if (!editOpen) return;
    function onKeyDown(ev: KeyboardEvent) {
      if (ev.key !== "Escape") return;
      if (editBusy) return;
      ev.preventDefault();
      setEditing(null);
      setEditDraft(null);
    }
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [editOpen, editBusy]);

  function openEdit(row: Profile) {
    setEditing(row);
    setEditDraft({
      fullName: row.full_name,
      email: row.email,
      role: row.role,
      isActive: row.is_active,
    });
  }

  function closeEdit() {
    if (editBusy) return;
    setEditing(null);
    setEditDraft(null);
  }

  async function onSaveEdit(e: FormEvent) {
    e.preventDefault();
    if (!editing || !editDraft) return;
    setEditBusy(true);
    try {
      const previousRole = editing.role;
      const result = await updateUser({
        userId: editing.id,
        fullName: editDraft.fullName.trim(),
        email: editDraft.email.trim(),
        role: editDraft.role,
        isActive: editDraft.isActive,
      });
      setRows((prev) => prev.map((p) => (p.id === result.profile.id ? result.profile : p)));
      // Demotion only happens when assigning an active exclusive role that changed.
      const mayHaveDemoted =
        editDraft.isActive &&
        isExclusiveRole(editDraft.role) &&
        previousRole !== editDraft.role;
      toast.success(
        mayHaveDemoted
          ? "User updated. Previous exclusive holder (if any) demoted to Requestor."
          : "User updated",
      );
      setEditing(null);
      setEditDraft(null);
      await reload();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Update failed");
    } finally {
      setEditBusy(false);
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

  const editModal =
    editing && editDraft
      ? createPortal(
          <div
            className="modal-backdrop"
            role="presentation"
            onClick={(ev) => {
              if (ev.target === ev.currentTarget) closeEdit();
            }}
          >
            <div
              className="modal-panel"
              role="dialog"
              aria-modal="true"
              aria-labelledby={editTitleId}
            >
              <h2 id={editTitleId} style={{ marginTop: 0, fontSize: "1.1rem" }}>
                Edit User
              </h2>
              <p className="modal-lead">
                Update name, email, role, and status. Email changes sync with sign-in without
                sending a confirmation email.
              </p>
              <form onSubmit={(ev) => void onSaveEdit(ev)}>
                <div className="field">
                  <label htmlFor="edit-full-name">Full Name</label>
                  <input
                    id="edit-full-name"
                    ref={editNameRef}
                    required
                    value={editDraft.fullName}
                    onChange={(e) =>
                      setEditDraft((prev) =>
                        prev ? { ...prev, fullName: e.target.value } : prev,
                      )
                    }
                    disabled={editBusy}
                  />
                </div>
                <div className="field">
                  <label htmlFor="edit-email">Email</label>
                  <input
                    id="edit-email"
                    type="email"
                    required
                    value={editDraft.email}
                    onChange={(e) =>
                      setEditDraft((prev) => (prev ? { ...prev, email: e.target.value } : prev))
                    }
                    disabled={editBusy}
                  />
                </div>
                <div className="field">
                  <label htmlFor="edit-role">Role</label>
                  <select
                    id="edit-role"
                    value={editDraft.role}
                    onChange={(e) =>
                      setEditDraft((prev) =>
                        prev ? { ...prev, role: e.target.value as AppRole } : prev,
                      )
                    }
                    disabled={editBusy}
                  >
                    {ROLES.map((r) => (
                      <option key={r} value={r}>
                        {ROLE_LABELS[r]}
                      </option>
                    ))}
                  </select>
                </div>
                <div className="field field-checkbox">
                  <label htmlFor="edit-active">
                    <input
                      id="edit-active"
                      type="checkbox"
                      checked={editDraft.isActive}
                      onChange={(e) =>
                        setEditDraft((prev) =>
                          prev ? { ...prev, isActive: e.target.checked } : prev,
                        )
                      }
                      disabled={editBusy}
                    />
                    <span>Active</span>
                  </label>
                </div>
                <div className="modal-actions">
                  <button
                    type="button"
                    className="btn btn-ghost"
                    disabled={editBusy}
                    onClick={closeEdit}
                  >
                    Cancel
                  </button>
                  <button type="submit" className="btn btn-primary" disabled={editBusy}>
                    {editBusy ? "Saving…" : "Save Changes"}
                  </button>
                </div>
              </form>
            </div>
          </div>,
          document.body,
        )
      : null;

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
        <h2 style={{ marginTop: 0, fontSize: "1.05rem" }}>Pending Registrations</h2>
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
                      <div className="row-actions">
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
          <label htmlFor="invite-name">Full Name</label>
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
          {busy ? "Sending invite…" : "Send Invite"}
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
                  <td>{ROLE_LABELS[row.role]}</td>
                  <td>
                    <div className="row-actions">
                      <button
                        type="button"
                        className="btn btn-secondary"
                        onClick={() => openEdit(row)}
                      >
                        Edit
                      </button>
                      <button
                        type="button"
                        className="btn btn-secondary"
                        disabled={!gate.ok || removing}
                        title={gate.ok ? "Delete or deactivate this user" : gate.reason}
                        onClick={() => void onRemove(row)}
                      >
                        {removing ? "…" : "Remove"}
                      </button>
                    </div>
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>

      {editModal}
    </div>
  );
}
