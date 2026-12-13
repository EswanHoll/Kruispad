import { useEffect, useState } from "react";
import { Link, useNavigate } from "react-router-dom";
import { useAuth } from "@/auth/useAuth";
import { fetchProfile } from "@/lib/api";
import { isGoogleOAuthDomainAllowed } from "@/lib/googleDomains";
import { supabase } from "@/lib/supabase";

/**
 * OAuth redirect target. Supabase detectSessionInUrl hydrates the session;
 * we reject Auth users with no kruispad.profiles row (invite-only) and
 * Google accounts outside the allowlisted domains (CT-19 M5).
 */
export function AuthCallbackPage() {
  const { loading, session, profile, signOut, refreshProfile } = useAuth();
  const navigate = useNavigate();
  const [message, setMessage] = useState("Signing you in…");
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    if (loading) return;

    let cancelled = false;

    void (async () => {
      const active = session ?? (await supabase.auth.getSession()).data.session;
      if (cancelled) return;

      if (!active) {
        setFailed(true);
        setMessage("Sign-in did not complete. Try again from the login page.");
        return;
      }

      const provider = active.user.app_metadata?.provider;
      const email = active.user.email;
      if (provider === "google" && !isGoogleOAuthDomainAllowed(email)) {
        await signOut();
        if (cancelled) return;
        setFailed(true);
        setMessage(
          "Google sign-in is limited to @kruispadhazeldean.co.za and @gekkotech.co.za accounts.",
        );
        return;
      }

      let nextProfile = profile;
      if (!nextProfile) {
        try {
          nextProfile = await fetchProfile(active.user.id);
          await refreshProfile();
        } catch {
          nextProfile = null;
        }
      }
      if (cancelled) return;

      if (!nextProfile) {
        await signOut();
        if (cancelled) return;
        setFailed(true);
        setMessage(
          "No invite for this Google account. Ask an admin to invite your email first.",
        );
        return;
      }

      navigate("/", { replace: true });
    })();

    return () => {
      cancelled = true;
    };
  }, [loading, session, profile, navigate, signOut, refreshProfile]);

  return (
    <div className="login-hero">
      <div className="login-card rise">
        <div className="login-brand">
          <img src="/kruispad-logo.png" alt="Kruispad Hazeldean Gemeente" width={64} height={64} />
          <h1>Kruispad</h1>
        </div>
        <p style={{ color: failed ? "var(--kp-danger)" : "var(--kp-ink)", fontWeight: failed ? 600 : 400 }}>
          {message}
        </p>
        {failed && (
          <Link className="btn btn-secondary" to="/login" style={{ display: "inline-block" }}>
            Back to sign in
          </Link>
        )}
      </div>
    </div>
  );
}
