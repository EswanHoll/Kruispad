import { useAuth } from "@/auth/useAuth";

/** Onboarding contact for pending self-registration (CT-8). */
export const ONBOARDING_CONTACT_NAME = "Elsje";
export const ONBOARDING_CONTACT_EMAIL = "admin@kruispadhazeldean.co.za";

/**
 * Shown to signed-in users with a pending self-registration and no approved profile.
 * Zero access to payment requests, amounts, attachments, POP, or audit.
 */
export function PendingOnboardingPage() {
  const { user, signOut } = useAuth();

  return (
    <div className="login-hero">
      <div className="login-card rise" style={{ width: "min(520px, 100%)" }}>
        <div className="login-brand">
          <img src="/kruispad-logo.png" alt="Kruispad Hazeldean Gemeente" width={64} height={64} />
          <h1>Kruispad</h1>
        </div>
        <p style={{ marginTop: 0, color: "var(--kp-navy)", fontWeight: 600 }}>
          Payment request &amp; approval system
        </p>
        <p style={{ color: "var(--kp-ink)" }}>
          Kruispad Hazeldean uses this app to record payment requests, collect Approver 1 and
          Approver 2 decisions, let Finance mark payments with proof of payment, and have Admin
          file completed requests. It does not move money.
        </p>
        <div className="panel" style={{ margin: "1rem 0" }}>
          <p style={{ marginTop: 0, fontWeight: 600, color: "var(--kp-navy)" }}>
            Your onboarding approval is pending
          </p>
          <p style={{ color: "var(--kp-ink)", marginBottom: 0 }}>
            {user?.email ? (
              <>
                We received an access request for <strong>{user.email}</strong>. Until Admin
                approves it and assigns a role, you cannot view payment requests, amounts,
                attachments, proof of payment, or the audit trail.
              </>
            ) : (
              <>
                Until Admin approves your access request and assigns a role, you cannot view payment
                requests, amounts, attachments, proof of payment, or the audit trail.
              </>
            )}
          </p>
        </div>
        <p style={{ color: "var(--kp-ink)" }}>
          To complete onboarding, check in with{" "}
          <strong>{ONBOARDING_CONTACT_NAME}</strong> (
          <a className="login-text-link" href={`mailto:${ONBOARDING_CONTACT_EMAIL}`}>
            {ONBOARDING_CONTACT_EMAIL}
          </a>
          ).
        </p>
        <button
          className="btn btn-secondary"
          type="button"
          style={{ width: "100%" }}
          onClick={() => void signOut()}
        >
          Sign out
        </button>
      </div>
    </div>
  );
}
