import { useState, type FormEvent } from "react";
import { Link, Navigate, useLocation } from "react-router-dom";
import { toast } from "sonner";
import { useAuth } from "@/auth/useAuth";
import { GOOGLE_OAUTH_ALLOWED_DOMAINS } from "@/lib/googleDomains";
import { mapLoginErrorMessage } from "@/lib/loginErrors";
import { APP_BASENAME } from "@/lib/paths";
import { supabase } from "@/lib/supabase";

type Mode = "password" | "magic";

export function LoginPage() {
  const { session, profile, configured, signIn } = useAuth();
  const location = useLocation();
  const [mode, setMode] = useState<Mode>("password");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [busy, setBusy] = useState(false);
  const [sent, setSent] = useState(false);
  const from = (location.state as { from?: { pathname?: string } } | null)?.from?.pathname ?? "/";
  const authError = (location.state as { authError?: string } | null)?.authError;

  // Approved profile → app. Pending / no-invite sessions go through RequireAuth at `/`.
  if (session && profile) return <Navigate to={from === "/login" ? "/" : from} replace />;
  if (session && !profile) return <Navigate to="/" replace />;

  async function onPasswordSubmit(e: FormEvent) {
    e.preventDefault();
    setBusy(true);
    try {
      await signIn(email.trim(), password);
      toast.success("Signed in");
    } catch (err) {
      const message = err instanceof Error ? err.message : "Could not sign in";
      toast.error(mapLoginErrorMessage(message, "password"));
    } finally {
      setBusy(false);
    }
  }

  async function onMagicSubmit(e: FormEvent) {
    e.preventDefault();
    setBusy(true);
    try {
      const path = from === "/login" ? "/" : from;
      const redirectTo = `${window.location.origin}${APP_BASENAME}${path === "/" ? "/" : path}`;
      const { error } = await supabase.auth.signInWithOtp({
        email: email.trim(),
        options: {
          emailRedirectTo: redirectTo,
          // Invite-only: Auth users must already exist (admin invite).
          shouldCreateUser: false,
        },
      });
      if (error) throw error;
      setSent(true);
      toast.success("Magic link sent — check your email");
    } catch (err) {
      const message = err instanceof Error ? err.message : "Could not send magic link";
      toast.error(mapLoginErrorMessage(message, "magic"));
    } finally {
      setBusy(false);
    }
  }

  async function onGoogle() {
    setBusy(true);
    try {
      const { error } = await supabase.auth.signInWithOAuth({
        provider: "google",
        options: {
          redirectTo: `${window.location.origin}/auth/callback`,
          // Hint Google account picker toward allowlisted Workspace domains (M5).
          queryParams: {
            hd: GOOGLE_OAUTH_ALLOWED_DOMAINS[0],
          },
        },
      });
      if (error) throw error;
    } catch (err) {
      const message = err instanceof Error ? err.message : "Google sign-in failed";
      toast.error(message);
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
          Payment Request Approval Workflow
        </p>
        <p style={{ color: "var(--kp-ink)" }}>
          Sign-in for invited or approved accounts. Approvers and Finance usually act from email
          action buttons without signing in.
        </p>

        {authError && (
          <p style={{ color: "var(--kp-danger)", fontWeight: 600 }} role="alert">
            {authError}
          </p>
        )}

        {!configured && (
          <p style={{ color: "var(--kp-danger)", fontWeight: 600 }}>
            Frontend Supabase env vars are missing. Sync from Bitwarden (`SUPABASE_*__KRUISPAD`).
          </p>
        )}

        {sent ? (
          <p className="panel" style={{ margin: 0 }}>
            Link sent to <strong>{email}</strong>. Open it on this device to continue.
          </p>
        ) : (
          <>
            <div className="login-mode-toggle" role="tablist" aria-label="Sign-in method">
              <button
                type="button"
                role="tab"
                aria-selected={mode === "password"}
                className={mode === "password" ? "active" : undefined}
                onClick={() => setMode("password")}
                disabled={busy}
              >
                Email + password
              </button>
              <button
                type="button"
                role="tab"
                aria-selected={mode === "magic"}
                className={mode === "magic" ? "active" : undefined}
                onClick={() => setMode("magic")}
                disabled={busy}
              >
                Email me a magic link
              </button>
            </div>

            <form onSubmit={mode === "password" ? onPasswordSubmit : onMagicSubmit}>
              <div className="field">
                <label htmlFor="email">Email</label>
                <input
                  id="email"
                  type="email"
                  autoComplete="username"
                  required
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                />
              </div>

              {mode === "password" && (
                <div className="field">
                  <label htmlFor="password">Password</label>
                  <input
                    id="password"
                    type="password"
                    autoComplete="current-password"
                    required
                    value={password}
                    onChange={(e) => setPassword(e.target.value)}
                  />
                </div>
              )}

              <button
                className="btn btn-primary"
                type="submit"
                disabled={busy || !configured}
                style={{ width: "100%" }}
              >
                {busy
                  ? mode === "password"
                    ? "Signing in…"
                    : "Sending…"
                  : mode === "password"
                    ? "Sign in"
                    : "Email me a magic link"}
              </button>
            </form>

            {mode === "password" && (
              <p style={{ marginBottom: 0, marginTop: "0.85rem", textAlign: "center" }}>
                <Link
                  className="login-text-link"
                  to="/forgot-password"
                  state={{ email: email.trim() }}
                >
                  Forgot password?
                </Link>
              </p>
            )}

            <div className="login-divider" aria-hidden="true">
              <span>or</span>
            </div>

            <button
              type="button"
              className="btn btn-google"
              disabled={busy || !configured}
              onClick={() => void onGoogle()}
              style={{ width: "100%" }}
            >
              Continue with Google
            </button>

            <p style={{ marginBottom: 0, marginTop: "1rem", textAlign: "center" }}>
              Need an account?{" "}
              <Link className="login-text-link" to="/register">
                Request access
              </Link>
            </p>
          </>
        )}
      </div>
    </div>
  );
}
