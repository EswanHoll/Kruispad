import { describe, expect, it } from "vitest";
import {
  isViewer,
  redactRequestForRole,
  toViewerSummary,
  viewerMaySeeAttachments,
  viewerMaySeeAudit,
  VIEWER_SUMMARY_KEYS,
} from "../src/lib/viewerScope";
import type { PaymentRequest } from "../src/lib/types";

const sample: PaymentRequest = {
  id: "33333333-3333-3333-3333-333333333333",
  requestor_id: "cccccccc-cccc-cccc-cccc-cccccccccccc",
  date_requested: "2026-12-11",
  beneficiary_name: "Choir supplier",
  payment_type: "expense",
  description: "<p>Invoice secret</p>",
  amount: 990,
  status: "submitted",
  status_entered_at: "2026-12-11T09:00:00.000Z",
  approver_1_status: "approved",
  approver_1_action_at: "2026-12-11T10:00:00.000Z",
  approver_1_decline_reason: null,
  approver_2_status: "pending",
  approver_2_action_at: null,
  approver_2_decline_reason: "should not leak",
  finance_action_at: null,
  finance_decline_reason: null,
  created_at: "2026-12-11T09:00:00.000Z",
  updated_at: "2026-12-11T10:00:00.000Z",
};

describe("viewer scope (CT-8)", () => {
  it("identifies viewer role", () => {
    expect(isViewer("viewer")).toBe(true);
    expect(isViewer("admin")).toBe(false);
  });

  it("strips description, lanes, ownership, and decline reasons from summary", () => {
    const summary = toViewerSummary(sample);
    expect(Object.keys(summary).sort()).toEqual([...VIEWER_SUMMARY_KEYS].sort());
    expect(summary).toEqual({
      id: sample.id,
      beneficiary_name: sample.beneficiary_name,
      payment_type: sample.payment_type,
      amount: sample.amount,
      status: sample.status,
      date_requested: sample.date_requested,
      created_at: sample.created_at,
      updated_at: sample.updated_at,
    });
    expect(summary).not.toHaveProperty("description");
    expect(summary).not.toHaveProperty("approver_1_status");
    expect(summary).not.toHaveProperty("requestor_id");
  });

  it("redacts only for viewer; other roles keep full request", () => {
    expect(redactRequestForRole(sample, "viewer")).toEqual(toViewerSummary(sample));
    expect(redactRequestForRole(sample, "finance")).toBe(sample);
  });

  it("blocks attachments and audit trail for viewers", () => {
    expect(viewerMaySeeAttachments("viewer")).toBe(false);
    expect(viewerMaySeeAudit("viewer")).toBe(false);
    expect(viewerMaySeeAttachments("requestor")).toBe(true);
    expect(viewerMaySeeAudit("admin")).toBe(true);
  });
});
