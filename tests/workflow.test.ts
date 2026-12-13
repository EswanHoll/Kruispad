import { describe, expect, it } from "vitest";
import {
  applyConcurrentApprovals,
  applyTransition,
  canCancelRequest,
  canEditRequest,
  queueFilter,
  WorkflowError,
} from "../src/lib/workflow";
import { canActAsRequestor } from "../src/lib/types";
import type { PaymentRequest } from "../src/lib/types";

const NOW = "2026-10-27T10:00:00.000Z";
const OWNER = "aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa";

function baseRequest(overrides: Partial<PaymentRequest> = {}): PaymentRequest {
  return {
    id: "11111111-1111-1111-1111-111111111111",
    requestor_id: OWNER,
    date_requested: "2026-10-27",
    beneficiary_name: "Supplier Pty Ltd",
    payment_type: "expense",
    description: "Office supplies",
    amount: 1250.5,
    status: "drafted",
    status_entered_at: NOW,
    approver_1_status: "pending",
    approver_1_action_at: null,
    approver_1_decline_reason: null,
    approver_2_status: "pending",
    approver_2_action_at: null,
    approver_2_decline_reason: null,
    finance_action_at: null,
    finance_decline_reason: null,
    created_at: NOW,
    updated_at: NOW,
    ...overrides,
  };
}

describe("workflow transitions (CT-9 / CT-10)", () => {
  it("submits a complete drafted request and resets both lanes", () => {
    const result = applyTransition({
      request: baseRequest({
        approver_1_status: "approved",
        approver_2_status: "approved",
      }),
      action: "submit",
      actorRole: "requestor",
      actorId: OWNER,
      attachmentCount: 1,
      now: NOW,
    });
    expect(result.toStatus).toBe("submitted");
    expect(result.notify).toBe("submitted");
    expect(result.request.approver_1_status).toBe("pending");
    expect(result.request.approver_2_status).toBe("pending");
  });

  it("rejects submit without attachments", () => {
    expect(() =>
      applyTransition({
        request: baseRequest(),
        action: "submit",
        actorRole: "requestor",
        actorId: OWNER,
        attachmentCount: 0,
      }),
    ).toThrow(WorkflowError);
  });

  it("enforces role exclusivity: exclusive roles cannot submit", () => {
    for (const role of ["approver_1", "approver_2", "finance"] as const) {
      expect(canActAsRequestor(role)).toBe(false);
      expect(() =>
        applyTransition({
          request: baseRequest(),
          action: "submit",
          actorRole: role,
          actorId: OWNER,
          attachmentCount: 1,
        }),
      ).toThrow(/Only requestors/);
    }
  });

  it("allows admin to submit own drafts as requestor", () => {
    const result = applyTransition({
      request: baseRequest(),
      action: "submit",
      actorRole: "admin",
      actorId: OWNER,
      attachmentCount: 1,
      now: NOW,
    });
    expect(result.toStatus).toBe("submitted");
  });

  it("auto-advances when both approvers approve (1 then 2)", () => {
    const submitted = baseRequest({ status: "submitted" });
    const after1 = applyTransition({
      request: submitted,
      action: "approver_1_approve",
      actorRole: "approver_1",
      actorId: "a1",
      now: NOW,
    });
    expect(after1.toStatus).toBe("submitted");
    expect(after1.notify).toBe("partial_approve");

    const after2 = applyTransition({
      request: after1.request,
      action: "approver_2_approve",
      actorRole: "approver_2",
      actorId: "a2",
      now: "2026-10-27T10:00:01.000Z",
    });
    expect(after2.toStatus).toBe("fully_approved");
    expect(after2.notify).toBe("fully_approved");
  });

  it("auto-advances when both approvers approve (2 then 1)", () => {
    const submitted = baseRequest({ status: "submitted" });
    const after2 = applyTransition({
      request: submitted,
      action: "approver_2_approve",
      actorRole: "approver_2",
      actorId: "a2",
      now: NOW,
    });
    const after1 = applyTransition({
      request: after2.request,
      action: "approver_1_approve",
      actorRole: "approver_1",
      actorId: "a1",
      now: "2026-10-27T10:00:01.000Z",
    });
    expect(after1.toStatus).toBe("fully_approved");
  });

  it("handles concurrent dual approval orderings to fully_approved", () => {
    const submitted = baseRequest({ status: "submitted" });
    const a = applyConcurrentApprovals(submitted, ["approver_1", "approver_2"]);
    const b = applyConcurrentApprovals(submitted, ["approver_2", "approver_1"]);
    expect(a.status).toBe("fully_approved");
    expect(b.status).toBe("fully_approved");
    expect(a.approver_1_status).toBe("approved");
    expect(a.approver_2_status).toBe("approved");
  });

  it("rejects a second Approver 1 approve (idempotent conflict)", () => {
    const after = applyTransition({
      request: baseRequest({ status: "submitted" }),
      action: "approver_1_approve",
      actorRole: "approver_1",
      actorId: "a1",
    }).request;
    expect(() =>
      applyTransition({
        request: after,
        action: "approver_1_approve",
        actorRole: "approver_1",
        actorId: "a1",
      }),
    ).toThrow(/already acted/);
  });

  it("Approver 1 decline resets both lanes to pending", () => {
    const result = applyTransition({
      request: baseRequest({
        status: "submitted",
        approver_2_status: "approved",
        approver_2_action_at: NOW,
      }),
      action: "approver_1_decline",
      actorRole: "approver_1",
      actorId: "a1",
      reason: "Missing invoice detail",
      now: NOW,
    });
    expect(result.toStatus).toBe("drafted");
    expect(result.reason).toBe("Missing invoice detail");
    expect(result.request.approver_1_status).toBe("pending");
    expect(result.request.approver_2_status).toBe("pending");
    expect(result.notify).toBe("declined");
  });

  it("requires decline reason", () => {
    expect(() =>
      applyTransition({
        request: baseRequest({ status: "submitted" }),
        action: "approver_2_decline",
        actorRole: "approver_2",
        actorId: "a2",
        reason: "   ",
      }),
    ).toThrow(/Decline reason/);
  });

  it("Admin cannot approve, decline, or pay (CT-9)", () => {
    const submitted = baseRequest({ status: "submitted" });
    expect(() =>
      applyTransition({
        request: submitted,
        action: "approver_1_approve",
        actorRole: "admin",
        actorId: "admin",
      }),
    ).toThrow(/Only Approver 1/);

    expect(() =>
      applyTransition({
        request: submitted,
        action: "approver_2_decline",
        actorRole: "admin",
        actorId: "admin",
        reason: "nope",
      }),
    ).toThrow(/Only Approver 2/);

    expect(() =>
      applyTransition({
        request: baseRequest({
          status: "fully_approved",
          approver_1_status: "approved",
          approver_2_status: "approved",
        }),
        action: "finance_pay",
        actorRole: "admin",
        actorId: "admin",
      }),
    ).toThrow(/Only Finance/);
  });

  it("finance pay auto-files in the same step (CT-19)", () => {
    const paid = applyTransition({
      request: baseRequest({
        status: "fully_approved",
        approver_1_status: "approved",
        approver_2_status: "approved",
      }),
      action: "finance_pay",
      actorRole: "finance",
      actorId: "finance",
      popCount: 1,
      now: NOW,
    });
    expect(paid.toStatus).toBe("filed");
    expect(paid.notify).toBe("paid_and_filed");
    expect(paid.request.status).toBe("filed");

    expect(() =>
      applyTransition({
        request: paid.request,
        action: "file_document",
        actorRole: "admin",
        actorId: "admin",
        now: NOW,
      }),
    ).toThrow(/final \(filed\)|automatic/i);
  });

  it("rejects finance pay without Proof of Payment (CT-11)", () => {
    expect(() =>
      applyTransition({
        request: baseRequest({
          status: "fully_approved",
          approver_1_status: "approved",
          approver_2_status: "approved",
        }),
        action: "finance_pay",
        actorRole: "finance",
        actorId: "finance",
        popCount: 0,
      }),
    ).toThrow(/Proof of Payment/);
  });

  it("Paid is one-way: cannot cancel or return to drafted", () => {
    const paid = baseRequest({
      status: "paid",
      approver_1_status: "approved",
      approver_2_status: "approved",
    });
    expect(() =>
      applyTransition({
        request: paid,
        action: "cancel_request",
        actorRole: "admin",
        actorId: "admin",
        reason: "mistake",
      }),
    ).toThrow(/one-way/);

    expect(() =>
      applyTransition({
        request: paid,
        action: "finance_decline",
        actorRole: "finance",
        actorId: "finance",
        reason: "oops",
      }),
    ).toThrow(/one-way/);

    const note = applyTransition({
      request: paid,
      action: "admin_note",
      actorRole: "admin",
      actorId: "admin",
      reason: "Wrong beneficiary — noted for audit",
    });
    expect(note.toStatus).toBe("paid");
    expect(note.auditAction).toBe("admin_note");
  });

  it("Requestor may cancel drafted or submitted (including partial approval)", () => {
    const partial = baseRequest({
      status: "submitted",
      approver_1_status: "approved",
      approver_1_action_at: NOW,
    });
    const cancelled = applyTransition({
      request: partial,
      action: "cancel_request",
      actorRole: "requestor",
      actorId: OWNER,
      reason: "No longer needed",
    });
    expect(cancelled.toStatus).toBe("cancelled");
    expect(cancelled.reason).toBe("No longer needed");
  });

  it("Admin may cancel pre-Paid including fully_approved", () => {
    const result = applyTransition({
      request: baseRequest({
        status: "fully_approved",
        approver_1_status: "approved",
        approver_2_status: "approved",
      }),
      action: "cancel_request",
      actorRole: "admin",
      actorId: "admin",
    });
    expect(result.toStatus).toBe("cancelled");
  });

  it("Requestor cannot cancel fully_approved", () => {
    expect(() =>
      applyTransition({
        request: baseRequest({ status: "fully_approved" }),
        action: "cancel_request",
        actorRole: "requestor",
        actorId: OWNER,
      }),
    ).toThrow(/drafted or submitted/);
  });

  it("finance decline resets lanes to drafted", () => {
    const result = applyTransition({
      request: baseRequest({
        status: "fully_approved",
        approver_1_status: "approved",
        approver_2_status: "approved",
      }),
      action: "finance_decline",
      actorRole: "finance",
      actorId: "finance",
      reason: "Bank details incomplete",
    });
    expect(result.toStatus).toBe("drafted");
    expect(result.request.approver_1_status).toBe("pending");
    expect(result.request.approver_2_status).toBe("pending");
  });

  it("queue filters match role views", () => {
    expect(queueFilter("submitted", "approver_1", "pending", "approved")).toBe(true);
    expect(queueFilter("submitted", "approver_1", "approved", "pending")).toBe(false);
    expect(queueFilter("submitted", "approver_2", "approved", "pending")).toBe(true);
    expect(queueFilter("fully_approved", "finance")).toBe(true);
    expect(queueFilter("paid", "admin")).toBe(false);
  });

  it("canEditRequest / canCancelRequest helpers", () => {
    const drafted = baseRequest();
    expect(canEditRequest(drafted, "requestor", OWNER)).toBe(true);
    expect(canEditRequest(drafted, "approver_1", OWNER)).toBe(false);
    expect(canCancelRequest(drafted, "requestor", OWNER)).toBe(true);
    expect(canCancelRequest(baseRequest({ status: "paid" }), "admin", "admin")).toBe(false);
  });
});
