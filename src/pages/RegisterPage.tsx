import { useState, type FormEvent } from "react";
import { Link } from "react-router-dom";
import { toast } from "sonner";
import { submitRegistration } from "@/lib/api";
import { supabaseConfigured } from "@/lib/supabase";

export function RegisterPage() {
  const [fullName, setFullName] = useState("");
  const [email, setEmail] = useState("");
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState(false);

  async function onSubmit(e: FormEvent) {
    e.preventDefault();
    setBusy(true);
    try {
      // already_pending / already_active share the same confirmation UX (no data leak).
      await submitRegistration(email.trim(), fullName.trim(), note.trim());
      setDone(true);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Could not submit request");
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="login-hero">
      <div className="login-card rise" style={{ width: "min(460px, 100%)" }}>
        <div className="login-brand">
          <img src="/kruispad-logo.png" alt="Kruispad Hazeldean Gemeente" width={64} height={64} />
          <h1>Kruispad</h1>
        </div>
        <p style={{ marginTop: 0, color: "var(--kp-navy)", fontWeight: 600 }}>Request access</p>
        <p style={{ color: "var(--kp-ink)" }}>
          Ask an admin to approve your account. You will receive an email to set your password once
          approved. Default access is view-only.
        </p>

        {!supabaseConfigured && (
          <p style={{ color: "var(--kp-danger)", fontWeight: 600 }}>
            Frontend Supabase env vars are missing. Sync from Bitwarden (`SUPABASE_*__KRUISPAD`).
          </p>
        )}

        {done ? (
          <div className="panel" style={{ margin: 0 }}>
            <p style={{ marginTop: 0, fontWeight: 600, color: "var(--kp-navy)" }}>
              Request received — an admin will review it and email you once approved.
            </p>
            <p style={{ color: "var(--kp-ink)" }}>
              Until then you cannot sign in or view church payment data.
            </p>
            <Link className="login-text-link" to="/login">
              Back to sign in
            </Link>
          </div>
        ) : (
          <form onSubmit={onSubmit}>
            <div className="field">
              <label htmlFor="register-name">Full name</label>
              <input
                id="register-name"
                required
                minLength={2}
                autoComplete="name"
                value={fullName}
                onChange={(e) => setFullName(e.target.value)}
              />
            </div>
            <div className="field">
              <label htmlFor="register-email">Email</label>
              <input
                id="register-email"
                type="email"
                required
                autoComplete="email"
                value={email}
                onChange={(e) => setEmail(e.target.value)}
              />
            </div>
            <div className="field">
              <label htmlFor="register-note">Note / Ministry (optional)</label>
              <textarea
                id="register-note"
                rows={3}
                maxLength={1000}
                value={note}
                onChange={(e) => setNote(e.target.value)}
                placeholder="e.g. Worship team, Finance volunteer"
              />
            </div>
            <button
              className="btn btn-primary"
              type="submit"
              disabled={busy || !supabaseConfigured}
              style={{ width: "100%" }}
            >
              {busy ? "Submitting…" : "Submit request"}
            </button>
            <p style={{ marginBottom: 0, marginTop: "0.85rem", textAlign: "center" }}>
              Already invited?{" "}
              <Link className="login-text-link" to="/login">
                Back to sign in
              </Link>
            </p>
          </form>
        )}
      </div>
    </div>
  );
}
