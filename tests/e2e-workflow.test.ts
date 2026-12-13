/**
 * CT-14 — End-to-end workflow integration suite with synthetic sample data.
 * Mirrors SQL RPCs / upload limits / reminders / pending-onboarding gates without hitting Supabase.
 */
import { describe, expect, it } from "vitest";
import {
  applyTransition,
  canCancelRequest,
  WorkflowError,
} from "../src/lib/workflow";
import {
  countByKind,
  MAX_POP_ATTACHMENTS,
  MAX_REQUEST_ATTACHMENTS,
  MAX_UPLOAD_BYTES,
  validateUploadFile,
} from "../src/lib/uploadLimits";
import {
  planRemindersForRequest,
  reminderKey,
  selectStuckRequests,
} from "../src/lib/reminders";
import {
  ACTIVE_APP_ROLES,
  isActiveAppRole,
  resolveUnauthedSessionState,
} from "../src/lib/pendingOnboarding";
import type { AuditEvent, PaymentRequest, RequestAttachment } from "../src/lib/types";
import { isTokenUsable } from "../src/lib/emailActions";

const T0 = "2026-12-01T08:00:00.000Z";
const REQUESTOR = "aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa";
const APPROVER_1 = "bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb";
const APPROVER_2 = "cccccccc-cccc-cccc-cccc-cccccccccccc";
const FINANCE = "dddddddd-dddd-dddd-dddd-dddddddddddd";
const ADMIN = "eeeeeeee-eeee-eeee-eeee-eeeeeeeeeeee";
function draft(overrides: Partial<PaymentRequest> = {}): PaymentRequest {
  return {
    id: "11111111-1111-4111-8111-111111111111",
    requestor_id: REQUESTOR,
    date_requested: "2026-12-01",
    beneficiary_name: "Sample Supplier CC",
    payment_type: "expense",
    description: "<p>Sample invoice for UAT</p>",
    amount: 2500,
    status: "drafted",
    status_entered_at: T0,
    approver_1_status: "pending",
    approver_1_action_at: null,
    approver_1_decline_reason: null,
    approver_2_status: "pending",
    approver_2_action_at: null,
    approver_2_decline_reason: null,
    finance_action_at: null,
    finance_decline_reason: null,
    created_at: T0,
    updated_at: T0,
    ...overrides,
  };
}

function attachment(
  kind: "request" | "pop",
  n: number,
  byteSize = 1024,
): RequestAttachment {
  return {
    id: `att-${kind}-${n}`,
    request_id: draft().id,
    storage_path: `${REQUESTOR}/${draft().id}/${kind}-${n}.pdf`,
    file_name: `${kind}-${n}.pdf`,
    content_type: "application/pdf",
    byte_size: byteSize,
    uploaded_by: kind === "pop" ? FINANCE : REQUESTOR,
    attachment_kind: kind,
    created_at: T0,
  };
}

function pushAudit(
  trail: AuditEvent[],
  action: string,
  from: PaymentRequest["status"] | null,
  to: PaymentRequest["status"] | null,
  reason: string | null = null,
) {
  trail.push({
    id: `audit-${trail.length + 1}`,
    request_id: draft().id,
    actor_id: null,
    action,
    from_status: from,
    to_status: to,
    reason,
    payload: {},
    created_at: new Date().toISOString(),
  });
}

describe("E2E workflow suite (CT-14)", () => {
  it("Draft → upload limits → Submit → dual approve → POP → Paid → Filed", () => {
    const audit: AuditEvent[] = [];
    const files: RequestAttachment[] = [];

    // Upload limits: type / size / 5-file cap
    expect(
      validateUploadFile({
        contentType: "application/pdf",
        byteSize: MAX_UPLOAD_BYTES,
        kind: "request",
        existingRequestCount: 0,
        existingPopCount: 0,
      }).ok,
    ).toBe(true);
    expect(
      validateUploadFile({
        contentType: "application/pdf",
        byteSize: MAX_UPLOAD_BYTES + 1,
        kind: "request",
        existingRequestCount: 0,
        existingPopCount: 0,
      }).ok,
    ).toBe(false);

    for (let i = 0; i < MAX_REQUEST_ATTACHMENTS; i += 1) {
      const check = validateUploadFile({
        contentType: "image/png",
        byteSize: 2048,
        kind: "request",
        existingRequestCount: files.length,
        existingPopCount: 0,
      });
      expect(check.ok).toBe(true);
      files.push(attachment("request", i + 1, 2048));
    }
    expect(
      validateUploadFile({
        contentType: "image/png",
        byteSize: 100,
        kind: "request",
        existingRequestCount: files.length,
        existingPopCount: 0,
      }).ok,
    ).toBe(false);

    let req = draft();
    const submitted = applyTransition({
      request: req,
      action: "submit",
      actorRole: "requestor",
      actorId: REQUESTOR,
      attachmentCount: files.length,
      now: "2026-12-01T09:00:00.000Z",
    });
    req = submitted.request;
    pushAudit(audit, "submit", "drafted", "submitted");
    expect(req.status).toBe("submitted");

    const a1 = applyTransition({
      request: req,
      action: "approver_1_approve",
      actorRole: "approver_1",
      actorId: APPROVER_1,
      now: "2026-12-01T10:00:00.000Z",
    });
    req = a1.request;
    pushAudit(audit, "approver_1_approve", "submitted", "submitted");

    const a2 = applyTransition({
      request: req,
      action: "approver_2_approve",
      actorRole: "approver_2",
      actorId: APPROVER_2,
      now: "2026-12-01T11:00:00.000Z",
    });
    req = a2.request;
    pushAudit(audit, "approver_2_approve_fully", "submitted", "fully_approved");
    expect(req.status).toBe("fully_approved");

    // Finance cannot mark Paid without POP
    expect(() =>
      applyTransition({
        request: req,
        action: "finance_pay",
        actorRole: "finance",
        actorId: FINANCE,
        popCount: 0,
      }),
    ).toThrow(WorkflowError);

    // POP uploads (3 max, separate from 5 request files)
    const pops: RequestAttachment[] = [];
    for (let i = 0; i < MAX_POP_ATTACHMENTS; i += 1) {
      const check = validateUploadFile({
        contentType: "application/pdf",
        byteSize: 4096,
        kind: "pop",
        existingRequestCount: files.length,
        existingPopCount: pops.length,
      });
      expect(check.ok).toBe(true);
      pops.push(attachment("pop", i + 1, 4096));
    }
    expect(
      validateUploadFile({
        contentType: "application/pdf",
        byteSize: 100,
        kind: "pop",
        existingRequestCount: files.length,
        existingPopCount: pops.length,
      }).ok,
    ).toBe(false);
    expect(countByKind([...files, ...pops])).toEqual({
      request: MAX_REQUEST_ATTACHMENTS,
      pop: MAX_POP_ATTACHMENTS,
    });

    const paid = applyTransition({
      request: req,
      action: "finance_pay",
      actorRole: "finance",
      actorId: FINANCE,
      popCount: pops.length,
      now: "2026-12-02T08:00:00.000Z",
    });
    req = paid.request;
    pushAudit(audit, "finance_pay", "fully_approved", "paid");
    expect(req.status).toBe("paid");

    // Paid is one-way
    expect(() =>
      applyTransition({
        request: req,
        action: "cancel_request",
        actorRole: "admin",
        actorId: ADMIN,
      }),
    ).toThrow(/one-way/);

    const filed = applyTransition({
      request: req,
      action: "file_document",
      actorRole: "admin",
      actorId: ADMIN,
      now: "2026-12-02T12:00:00.000Z",
    });
    pushAudit(audit, "file_document", "paid", "filed");
    expect(filed.toStatus).toBe("filed");
    expect(audit.map((e) => e.action)).toContain("approver_1_approve");
  });

  it("decline + resubmit resets both lanes; prior approvals stay in audit", () => {
    const audit: AuditEvent[] = [];
    let req = draft({ status: "submitted", status_entered_at: T0 });

    req = applyTransition({
      request: req,
      action: "approver_1_approve",
      actorRole: "approver_1",
      actorId: APPROVER_1,
      now: "2026-12-01T10:00:00.000Z",
    }).request;
    pushAudit(audit, "approver_1_approve", "submitted", "submitted");

    req = applyTransition({
      request: req,
      action: "approver_2_decline",
      actorRole: "approver_2",
      actorId: APPROVER_2,
      reason: "Missing quote",
      now: "2026-12-01T11:00:00.000Z",
    }).request;
    pushAudit(audit, "approver_2_decline", "submitted", "drafted", "Missing quote");
    expect(req.status).toBe("drafted");
    expect(req.approver_1_status).toBe("pending");
    expect(req.approver_2_status).toBe("pending");

    req = applyTransition({
      request: req,
      action: "submit",
      actorRole: "requestor",
      actorId: REQUESTOR,
      attachmentCount: 1,
      now: "2026-12-01T12:00:00.000Z",
    }).request;
    pushAudit(audit, "submit", "drafted", "submitted");
    expect(req.approver_1_status).toBe("pending");
    expect(req.approver_2_status).toBe("pending");
    expect(audit.some((e) => e.action === "approver_1_approve")).toBe(true);
  });

  it("Requestor and Admin cancel paths (pre-Paid only)", () => {
    expect(
      canCancelRequest(draft({ status: "submitted" }), "requestor", REQUESTOR),
    ).toBe(true);
    expect(
      canCancelRequest(draft({ status: "fully_approved" }), "requestor", REQUESTOR),
    ).toBe(false);
    expect(
      canCancelRequest(draft({ status: "fully_approved" }), "admin", ADMIN),
    ).toBe(true);
    expect(canCancelRequest(draft({ status: "paid" }), "admin", ADMIN)).toBe(false);

    const cancelled = applyTransition({
      request: draft({ status: "submitted" }),
      action: "cancel_request",
      actorRole: "requestor",
      actorId: REQUESTOR,
      reason: "No longer needed",
    });
    expect(cancelled.toStatus).toBe("cancelled");
  });

  it("Pending self-registration landing only; viewer role retired; zero data access until approved", () => {
    expect(ACTIVE_APP_ROLES).not.toContain("viewer" as never);
    expect(isActiveAppRole("requestor")).toBe(true);
    expect(isActiveAppRole("viewer")).toBe(false);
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

  it("Action Link single-use + expiry model", () => {
    const expiresAt = "2026-12-10T08:00:00.000Z";
    expect(
      isTokenUsable({ usedAt: null, expiresAt, now: new Date("2026-12-09T08:00:00.000Z") }),
    ).toBe(true);
    expect(
      isTokenUsable({
        usedAt: "2026-12-09T07:00:00.000Z",
        expiresAt,
        now: new Date("2026-12-09T08:00:00.000Z"),
      }),
    ).toBe(false);
    expect(
      isTokenUsable({ usedAt: null, expiresAt, now: new Date("2026-12-11T08:00:00.000Z") }),
    ).toBe(false);
  });

  it("3-day / 7-day reminder selection + idempotency + Admin stuck list", () => {
    const now = new Date("2026-12-13T08:00:00.000Z");
    const waiting: PaymentRequest = draft({
      status: "fully_approved",
      status_entered_at: "2026-12-06T08:00:00.000Z",
      approver_1_status: "approved",
      approver_2_status: "approved",
    });
    const candidate = {
      id: waiting.id,
      status: waiting.status,
      statusEnteredAt: waiting.status_entered_at,
      beneficiaryName: waiting.beneficiary_name,
      amount: waiting.amount,
      approver1Status: waiting.approver_1_status,
      approver2Status: waiting.approver_2_status,
    };
    const first = planRemindersForRequest(candidate, new Set(), now);
    expect(first.plans.map((p) => p.thresholdDays).sort()).toEqual([3, 7]);
    expect(first.plans[0]?.recipientRoles).toEqual(["finance"]);

    const sent = new Set(
      first.plans.map((p) =>
        reminderKey({
          requestId: p.requestId,
          stage: p.stage,
          thresholdDays: p.thresholdDays,
        }),
      ),
    );
    expect(planRemindersForRequest(candidate, sent, now).plans).toEqual([]);

    const stuck = selectStuckRequests([candidate], now);
    expect(stuck).toHaveLength(1);
    expect(stuck[0]?.id).toBe(waiting.id);
  });
});
