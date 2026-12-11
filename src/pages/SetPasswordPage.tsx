import { useEffect, useState, type FormEvent } from "react";
import { Link, useNavigate } from "react-router-dom";
import { toast } from "sonner";
import { validatePassword } from "@/lib/password";
import { supabase, supabaseConfigured } from "@/lib/supabase";

export function SetPasswordPage() {
  const navigate = useNavigate();
  const [checking, setChecking] = useState(true);
  const [hasSession, setHasSession] = useState(false);
  const [password, setPassword] = useState("");
  const [confirm, setConfirm] = useState("");
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    let mounted = true;
    void (async () => {
      const { data } = await supabase.auth.getSession();
      if (!mounted) return;
      setHasSession(Boolean(data.session));
      setChecking(false);
    })();

    const { data: sub } = supabase.auth.onAuthStateChange((_event, session) => {
      setHasSession(Boolean(session));
      setChecking(false);
    });

    return () => {
      mounted = false;
      sub.subscription.unsubscribe();
    };
  }, []);

  async function onSubmit(e: FormEvent) {
    e.preventDefault();
    const lengthError = validatePassword(password);
    if (lengthError) {
      toast.error(lengthError);
      return;
    }
    if (password !== confirm) {
      toast.error("Passwords do not match.");
      return;
    }
    setBusy(true);
    try {
      const { error } = await supabase.auth.updateUser({ password });
      if (error) throw error;
      toast.success("Password saved");
      navigate("/", { replace: true });
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Could not update password");
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="login-hero">
      <form className="login-card rise" onSubmit={onSubmit}>
        <div className="login-brand">
          <img src="/kruispad-logo.png" alt="Kruispad Hazeldean Gemeente" width={64} height={64} />
          <h1>Kruispad</h1>
        </div>
        <p style={{ marginTop: 0, color: "var(--kp-navy)", fontWeight: 600 }}>Set your password</p>
        <p style={{ color: "var(--kp-ink)" }}>
          Choose a password for your invite-only account (at least 10 characters).
        </p>

        {!supabaseConfigured && (
          <p style={{ color: "var(--kp-danger)", fontWeight: 600 }}>
            Frontend Supabase env vars are missing. Sync from Bitwarden (`SUPABASE_*__KRUISPAD`).
          </p>
        )}

        {checking ? (
          <p className="panel" style={{ margin: 0 }}>
            Checking your invite link…
          </p>
        ) : !hasSession ? (
          <div className="panel" style={{ margin: 0 }}>
            <p style={{ marginTop: 0 }}>
              This page needs a valid invite or password-reset link from your email.
            </p>
            <Link className="btn btn-secondary" to="/login" style={{ display: "inline-block" }}>
              Back to sign in
            </Link>
          </div>
        ) : (
          <>
            <div className="field">
              <label htmlFor="new-password">New password</label>
              <input
                id="new-password"
                type="password"
                autoComplete="new-password"
                required
                minLength={10}
                value={password}
                onChange={(e) => setPassword(e.target.value)}
              />
            </div>
            <div className="field">
              <label htmlFor="confirm-password">Confirm password</label>
              <input
                id="confirm-password"
                type="password"
                autoComplete="new-password"
                required
                minLength={10}
                value={confirm}
                onChange={(e) => setConfirm(e.target.value)}
              />
            </div>
            <button
              className="btn btn-primary"
              type="submit"
              disabled={busy || !supabaseConfigured}
              style={{ width: "100%" }}
            >
              {busy ? "Saving…" : "Save password"}
            </button>
          </>
        )}
      </form>
    </div>
  );
}
