import { describe, expect, it } from "vitest";
import {
  assertJwtNotifyActor,
  buildDeclinedByLine,
  claimSucceeded,
  declineActionRoleLabel,
  declineReasonFallbackFromRequest,
  declinerDisplayName,
  deriveNotifyDispatch,
  NOTIFY_ACTOR_WINDOW_MS,
  resolveDeclineRoleLabel,
  trimDeclineReason,
  type AuditEventForNotify,
} from "../api/notifyLogic";

const baseEvent = (over: Partial<AuditEventForNotify> = {}): AuditEventForNotify => ({
  id: "11111111-1111-1111-1111-111111111111",
  request_id: "22222222-2222-2222-2222-222222222222",
  actor_id: "33333333-3333-3333-3333-333333333333",
  action: "submit",
  from_status: "drafted",
  to_status: "submitted",
  reason: null,
  created_at: new Date().toISOString(),
  notified_at: null,
  ...over,
});

describe("deriveNotifyDispatch", () => {
  it("maps submit to both approver action mails", () => {
    const plan = deriveNotifyDispatch(baseEvent());
    expect(plan.kind).toBe("submit");
    expect(plan.actionRecipients.map((r) => r.role)).toEqual(["approver_1", "approver_2"]);
  });

  it("maps fully-approved approve to finance actions", () => {
    const plan = deriveNotifyDispatch(
      baseEvent({
        action: "approver_1_approve_fully",
        from_status: "submitted",
        to_status: "fully_approved",
      }),
    );
    expect(plan.kind).toBe("fully_approved");
    expect(plan.actionRecipients[0]?.actions).toEqual(["finance_pay", "finance_decline"]);
  });

  it("maps auto-file audit to paid_and_filed without action links", () => {
    const plan = deriveNotifyDispatch(
      baseEvent({
        action: "file_document",
        from_status: "paid",
        to_status: "filed",
      }),
    );
    expect(plan.kind).toBe("paid_and_filed");
    expect(plan.actionRecipients).toEqual([]);
    expect(plan.admins?.subjectSuffix).toContain("filed");
    expect(plan.requestor?.subjectSuffix).toContain("paid and filed");
  });

  it("maps decline without magic-link wording intent (login CTA)", () => {
    const plan = deriveNotifyDispatch(
      baseEvent({
        action: "approver_1_decline",
        from_status: "submitted",
        to_status: "drafted",
      }),
    );
    expect(plan.kind).toBe("declined");
    expect(plan.requestor?.loginCta).toBe(true);
    expect(plan.requestor?.intro).not.toMatch(/magic link/i);
    expect(plan.requestor?.reason).toBeUndefined();
  });

  it.each([
    ["approver_1_decline", "Approver 1"],
    ["approver_2_decline", "Approver 2"],
    ["finance_decline", "Finance"],
  ] as const)("includes trimmed decline reason and role label for %s", (action, label) => {
    const plan = deriveNotifyDispatch(
      baseEvent({
        action,
        from_status: action === "finance_decline" ? "fully_approved" : "submitted",
        to_status: "drafted",
        reason: "  Missing quote  ",
      }),
    );
    expect(plan.kind).toBe("declined");
    expect(plan.requestor?.reason).toBe("Missing quote");
    expect(plan.requestor?.declineRoleLabel).toBe(label);
  });

  it.each([
    "approver_1_decline",
    "approver_2_decline",
    "finance_decline",
  ] as const)("omits blank/whitespace reason for %s", (action) => {
    for (const reason of [null, "", "   ", "\n\t"] as const) {
      const plan = deriveNotifyDispatch(
        baseEvent({
          action,
          from_status: action === "finance_decline" ? "fully_approved" : "submitted",
          to_status: "drafted",
          reason,
        }),
      );
      expect(plan.requestor?.reason).toBeUndefined();
    }
  });
});

describe("trimDeclineReason / declineReasonFallbackFromRequest", () => {
  it("trims and rejects empty reasons", () => {
    expect(trimDeclineReason("  ok  ")).toBe("ok");
    expect(trimDeclineReason("")).toBeNull();
    expect(trimDeclineReason("   ")).toBeNull();
    expect(trimDeclineReason(null)).toBeNull();
    expect(trimDeclineReason(undefined)).toBeNull();
  });

  it("reads the matching request decline column", () => {
    const request = {
      approver_1_decline_reason: " A1 ",
      approver_2_decline_reason: " A2 ",
      finance_decline_reason: " Fin ",
    };
    expect(declineReasonFallbackFromRequest("approver_1_decline", request)).toBe("A1");
    expect(declineReasonFallbackFromRequest("approver_2_decline", request)).toBe("A2");
    expect(declineReasonFallbackFromRequest("finance_decline", request)).toBe("Fin");
    expect(declineReasonFallbackFromRequest("submit", request)).toBeNull();
  });
});

describe("declined-by helpers (CT-26)", () => {
  it("maps decline actions to friendly role labels", () => {
    expect(declineActionRoleLabel("approver_1_decline")).toBe("Approver 1");
    expect(declineActionRoleLabel("approver_2_decline")).toBe("Approver 2");
    expect(declineActionRoleLabel("finance_decline")).toBe("Finance");
    expect(declineActionRoleLabel("submit")).toBeNull();
  });

  it("labels Admin when the actor profile role is admin", () => {
    expect(resolveDeclineRoleLabel("approver_1_decline", "admin")).toBe("Admin");
    expect(resolveDeclineRoleLabel("finance_decline", "finance")).toBe("Finance");
    expect(resolveDeclineRoleLabel("approver_2_decline", null)).toBe("Approver 2");
  });

  it("prefers name then email for display", () => {
    expect(declinerDisplayName({ full_name: "  Pat  ", email: "p@x.com" })).toBe("Pat");
    expect(declinerDisplayName({ full_name: "   ", email: "p@x.com" })).toBe("p@x.com");
    expect(declinerDisplayName({ full_name: "", email: "  " })).toBeNull();
    expect(declinerDisplayName(null)).toBeNull();
  });

  it("builds or omits the Declined by line cleanly", () => {
    expect(
      buildDeclinedByLine("approver_1_decline", "actor-1", {
        full_name: "Jane",
        email: "j@x.com",
        role: "approver_1",
      }),
    ).toBe("Declined by: Approver 1 (Jane)");
    expect(
      buildDeclinedByLine("approver_1_decline", "actor-1", {
        full_name: "",
        email: "j@x.com",
        role: "admin",
      }),
    ).toBe("Declined by: Admin (j@x.com)");
    expect(buildDeclinedByLine("approver_1_decline", null, { full_name: "Jane" })).toBeNull();
    expect(buildDeclinedByLine("approver_1_decline", "actor-1", null)).toBeNull();
    expect(
      buildDeclinedByLine("approver_1_decline", "actor-1", { full_name: " ", email: "" }),
    ).toBeNull();
  });
});

describe("assertJwtNotifyActor", () => {
  it("allows the audit actor within the 10-minute window", () => {
    const event = baseEvent({ created_at: new Date().toISOString() });
    expect(() => assertJwtNotifyActor(event, event.actor_id!)).not.toThrow();
  });

  it("rejects a different actor", () => {
    const event = baseEvent();
    expect(() =>
      assertJwtNotifyActor(event, "44444444-4444-4444-4444-444444444444"),
    ).toThrow(/forbidden_actor/);
  });

  it("rejects outside the actor window", () => {
    const old = new Date(Date.now() - NOTIFY_ACTOR_WINDOW_MS - 1000).toISOString();
    const event = baseEvent({ created_at: old });
    expect(() => assertJwtNotifyActor(event, event.actor_id!)).toThrow(/notify_window_expired/);
  });
});

describe("claimSucceeded", () => {
  it("treats a returned row as first claim", () => {
    expect(claimSucceeded({ id: "x" })).toBe(true);
    expect(claimSucceeded(null)).toBe(false);
    expect(claimSucceeded(undefined)).toBe(false);
  });
});
