import type { ReactNode } from "react";
import { Navigate, useLocation } from "react-router-dom";
import { useAuth } from "@/auth/useAuth";
import type { AppRole } from "@/lib/types";
import { PendingOnboardingPage } from "@/pages/PendingOnboardingPage";

export function RequireAuth({
  children,
  roles,
}: {
  children: ReactNode;
  roles?: AppRole[];
}) {
  const { loading, session, profile, pendingOnboarding, configured, signOut } = useAuth();
  const location = useLocation();

  if (loading) {
    return <p className="panel">Loading session…</p>;
  }

  if (!configured) {
    return (
      <div className="panel">
        <h2>Supabase not configured</h2>
        <p>
          Set <code>VITE_SUPABASE_URL</code> and <code>VITE_SUPABASE_ANON_KEY</code> from Bitwarden
          names in <code>docs/architecture/SECRETS_INVENTORY.md</code> (owner step).
        </p>
      </div>
    );
  }

  if (!session) {
    return <Navigate to="/login" replace state={{ from: location }} />;
  }

  if (!profile) {
    if (pendingOnboarding) {
      return <PendingOnboardingPage />;
    }
    return (
      <div className="panel">
        <h2>No invite for this account</h2>
        <p>
          You signed in, but there is no Kruispad profile for this email. Ask an admin to invite you,
          or submit a registration request, then try again.
        </p>
        <button className="btn btn-secondary" type="button" onClick={() => void signOut()}>
          Sign out
        </button>
      </div>
    );
  }

  if (!profile.is_active) {
    return (
      <div className="panel">
        <h2>Account inactive</h2>
        <p>Your Kruispad account is inactive. Check in with the Kruispad Admin or church office.</p>
        <button className="btn btn-secondary" type="button" onClick={() => void signOut()}>
          Sign out
        </button>
      </div>
    );
  }

  if (roles && !roles.includes(profile.role) && profile.role !== "admin") {
    return (
      <div className="panel">
        <h2>Not authorised</h2>
        <p>Your role cannot open this view.</p>
      </div>
    );
  }

  return children;
}
