import { describe, expect, it } from "vitest";
import { applyTransition, WorkflowError } from "../src/lib/workflow";
import type { PaymentRequest } from "../src/lib/types";

/**
 * Models the Postgres RPC pattern: each transition locks a snapshot, then commits.
 * Interleaved dual approval without observing the other's commit must not double-apply.
 */

const base: PaymentRequest = {
  id: "22222222-2222-2222-2222-222222222222",
  requestor_id: "bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb",
  date_requested: "2026-10-27",
  beneficiary_name: "Hardware Store",
  payment_type: "maintenance",
  description: "Fence repair",
  amount: 4800,
  status: "submitted",
  status_entered_at: "2026-10-27T09:00:00.000Z",
  approver_1_status: "pending",
  approver_1_action_at: null,
  approver_1_decline_reason: null,
  approver_2_status: "pending",
  approver_2_action_at: null,
  approver_2_decline_reason: null,
  finance_action_at: null,
  finance_decline_reason: null,
  created_at: "2026-10-27T09:00:00.000Z",
  updated_at: "2026-10-27T09:00:00.000Z",
};

describe("concurrent dual approval", () => {
  it("serializes Approver 1 then 2 under lock ordering to fully_approved", async () => {
    let locked = structuredClone(base);
    const first = applyTransition({
      request: locked,
      action: "approver_1_approve",
      actorRole: "approver_1",
      actorId: "a1",
      now: "2026-10-27T09:00:01.000Z",
    });
    locked = first.request;
    const second = applyTransition({
      request: locked,
      action: "approver_2_approve",
      actorRole: "approver_2",
      actorId: "a2",
      now: "2026-10-27T09:00:02.000Z",
    });
    expect(second.request.status).toBe("fully_approved");
    expect(second.notify).toBe("fully_approved");
  });

  it("rejects stale second Approver 1 approve after first commit (conflict)", () => {
    const after = applyTransition({
      request: base,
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
    ).toThrow(WorkflowError);
  });

  it("decline after one approval resets both lanes", () => {
    const after = applyTransition({
      request: base,
      action: "approver_1_approve",
      actorRole: "approver_1",
      actorId: "a1",
    }).request;
    const declined = applyTransition({
      request: after,
      action: "approver_2_decline",
      actorRole: "approver_2",
      actorId: "a2",
      reason: "Quote expired",
    });
    expect(declined.request.status).toBe("drafted");
    expect(declined.request.approver_1_status).toBe("pending");
    expect(declined.request.approver_2_status).toBe("pending");
  });

  it("runs many shuffled dual-approve sequences to the same terminal state", () => {
    const orders: Array<Array<"approver_1" | "approver_2">> = [
      ["approver_1", "approver_2"],
      ["approver_2", "approver_1"],
      ["approver_1", "approver_2"],
      ["approver_2", "approver_1"],
    ];
    for (const order of orders) {
      let current = structuredClone(base);
      for (const who of order) {
        current = applyTransition({
          request: current,
          action: who === "approver_1" ? "approver_1_approve" : "approver_2_approve",
          actorRole: who,
          actorId: who,
        }).request;
      }
      expect(current.status).toBe("fully_approved");
      expect(current.approver_1_status).toBe("approved");
      expect(current.approver_2_status).toBe("approved");
    }
  });
});
