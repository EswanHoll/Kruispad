import { useState, type FormEvent } from "react";
import { Link, useLocation } from "react-router-dom";
import { toast } from "sonner";
import { supabase, supabaseConfigured } from "@/lib/supabase";

export function ForgotPasswordPage() {
  const location = useLocation();
  const prefill = (location.state as { email?: string } | null)?.email ?? "";
  const [email, setEmail] = useState(prefill);
  const [busy, setBusy] = useState(false);
  const [sent, setSent] = useState(false);

  async function onSubmit(e: FormEvent) {
    e.preventDefault();
    const trimmed = email.trim();
    if (!trimmed) {
      toast.error("Enter your email address.");
      return;
    }
    setBusy(true);
    try {
      const { error } = await supabase.auth.resetPasswordForEmail(trimmed, {
        redirectTo: `${window.location.origin}/set-password`,
      });
      if (error) throw error;
      setSent(true);
    } catch (err) {
      const message = err instanceof Error ? err.message : "Could not send reset email";
      toast.error(message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="login-hero">
      <div className="login-card rise">
        <div className="login-brand">
          <img src="/kruispad-logo.png" alt="Kruispad Hazeldean Gemeente" width={64} height={64} />
          <h1>Kruispad</h1>
        </div>
        <p style={{ marginTop: 0, color: "var(--kp-navy)", fontWeight: 600 }}>
          Reset your password
        </p>
        <p style={{ color: "var(--kp-ink)" }}>
          Enter the email on your invite. We will send a link to choose a new password.
        </p>

        {!supabaseConfigured && (
          <p style={{ color: "var(--kp-danger)", fontWeight: 600 }}>
            Frontend Supabase env vars are missing. Sync from Bitwarden (`SUPABASE_*__KRUISPAD`).
          </p>
        )}

        {sent ? (
          <div className="panel" style={{ margin: 0 }}>
            <p style={{ marginTop: 0 }}>
              If an account exists for <strong>{email.trim()}</strong>, a reset link is on its way.
              Open it on this device to continue.
            </p>
            <Link className="login-text-link" to="/login">
              Back to sign in
            </Link>
          </div>
        ) : (
          <form onSubmit={onSubmit}>
            <div className="field">
              <label htmlFor="forgot-email">Email</label>
              <input
                id="forgot-email"
                type="email"
                autoComplete="username"
                required
                value={email}
                onChange={(e) => setEmail(e.target.value)}
              />
            </div>
            <button
              className="btn btn-primary"
              type="submit"
              disabled={busy || !supabaseConfigured}
              style={{ width: "100%" }}
            >
              {busy ? "Sending…" : "Send reset link"}
            </button>
            <p style={{ marginBottom: 0, marginTop: "0.85rem", textAlign: "center" }}>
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
