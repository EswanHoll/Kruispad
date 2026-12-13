import { describe, expect, it } from "vitest";
import {
  ACTIVE_APP_ROLES,
  isActiveAppRole,
  resolveUnauthedSessionState,
} from "../src/lib/pendingOnboarding";
import {
  ONBOARDING_CONTACT_EMAIL,
  ONBOARDING_CONTACT_NAME,
} from "../src/pages/PendingOnboardingPage";
import { ROLE_LABELS } from "../src/lib/types";
import { APP_ROLES } from "../api/admin/inviteLogic";

describe("pending onboarding (CT-8 updated)", () => {
  it("routes signed-in users without a profile to pending landing or no-invite", () => {
    expect(
      resolveUnauthedSessionState({ hasProfile: false, hasPendingRegistration: true }),
    ).toEqual({ kind: "pending_registration" });
    expect(
      resolveUnauthedSessionState({ hasProfile: false, hasPendingRegistration: false }),
    ).toEqual({ kind: "no_invite" });
    expect(
      resolveUnauthedSessionState({ hasProfile: true, hasPendingRegistration: true }),
    ).toBeNull();
  });

  it("names Elsje as the onboarding contact with mailto address", () => {
    expect(ONBOARDING_CONTACT_NAME).toBe("Elsje");
    expect(ONBOARDING_CONTACT_EMAIL).toBe("admin@kruispadhazeldean.co.za");
  });

  it("exposes only active roles — viewer is gone from app + invite lists", () => {
    expect(ACTIVE_APP_ROLES).toEqual([
      "requestor",
      "approver_1",
      "approver_2",
      "finance",
      "admin",
    ]);
    expect(Object.keys(ROLE_LABELS)).toEqual([...ACTIVE_APP_ROLES]);
    expect(APP_ROLES).toEqual([...ACTIVE_APP_ROLES]);
    expect(isActiveAppRole("viewer")).toBe(false);
    expect(isActiveAppRole("admin")).toBe(true);
  });
});
