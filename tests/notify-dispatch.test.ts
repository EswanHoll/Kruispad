import { describe, expect, it } from "vitest";
import {
  assertJwtNotifyActor,
  claimSucceeded,
  deriveNotifyDispatch,
  NOTIFY_ACTOR_WINDOW_MS,
  type AuditEventForNotify,
} from "../api/notifyLogic";

const baseEvent = (over: Partial<AuditEventForNotify> = {}): AuditEventForNotify => ({
  id: "11111111-1111-1111-1111-111111111111",
  request_id: "22222222-2222-2222-2222-222222222222",
  actor_id: "33333333-3333-3333-3333-333333333333",
  action: "submit",
  from_status: "drafted",
  to_status: "submitted",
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
