import { describe, expect, it } from "vitest";
import {
  assertNoForbiddenUiSymbols,
  EMPTY_BENEFICIARY_LABEL,
  EMPTY_VALUE_LABEL,
  FORBIDDEN_UI_SYMBOLS,
  STUCK_LIST_HEADING,
  formatAttachmentKindLabel,
  formatAuditActionLabel,
  formatBeneficiaryLabel,
  formatLaneStatusLabel,
  formatPaymentTypeLabel,
  formatRoleLabel,
  formatStatusLabel,
  formatStatusTransition,
  humanizeSnakeCase,
  isBeneficiaryEmpty,
  shouldIgnoreRowNavigateClick,
} from "../src/lib/labels";
import { STATUS_LABELS } from "../src/lib/types";
import { auditEventLifecycleRank } from "../src/lib/auditOrder";

describe("friendly UI labels (CT-29)", () => {
  it("maps every known audit lifecycle action to plain English", () => {
    const expected: Record<string, string> = {
      create_draft: "Draft created",
      save_draft: "Draft saved",
      submit: "Submitted",
      approver_1_approve: "Approved (Stage 1)",
      approver_1_approve_fully: "Approved (Stage 1, complete)",
      approver_2_approve: "Approved (Stage 2)",
      approver_2_approve_fully: "Approved (Stage 2, final)",
      approver_1_decline: "Declined (Stage 1)",
      approver_2_decline: "Declined (Stage 2)",
      finance_pay: "Paid",
      finance_decline: "Declined by Finance",
      file_document: "Document filed",
      cancel_request: "Cancelled",
      admin_note: "Admin note",
      attach_pop: "Proof of payment attached",
      attach_file: "Attachment added",
      print_document: "Document printed",
      reminder_3d: "Reminder sent (3 days)",
      reminder_7d: "Reminder sent (7 days)",
      role_change: "Role changed",
      role_invite: "Invite recorded",
      fred_approve: "Approved (Stage 1)",
      fred_approve_fully: "Approved (Stage 1, complete)",
      fred_decline: "Declined (Stage 1)",
      anton_approve: "Approved (Stage 2)",
      anton_approve_fully: "Approved (Stage 2, final)",
      anton_decline: "Declined (Stage 2)",
      approve_1: "Approved (Stage 1)",
      approve_2: "Approved (Stage 2)",
      decline: "Declined",
    };

    for (const [action, label] of Object.entries(expected)) {
      expect(formatAuditActionLabel(action)).toBe(label);
      expect(assertNoForbiddenUiSymbols(label)).toBe(true);
    }
  });

  it("covers every action ranked in auditOrder with a friendly label (no snake_case leak)", () => {
    const ranked = [
      "create_draft",
      "save_draft",
      "submit",
      "approver_1_approve",
      "approver_2_approve",
      "approver_1_approve_fully",
      "approver_2_approve_fully",
      "approver_1_decline",
      "approver_2_decline",
      "finance_decline",
      "finance_pay",
      "file_document",
      "cancel_request",
      "admin_note",
    ];
    for (const action of ranked) {
      expect(auditEventLifecycleRank(action)).toBeLessThan(500);
      const label = formatAuditActionLabel(action);
      expect(label).not.toMatch(/_/);
      expect(label).not.toBe(action);
      expect(assertNoForbiddenUiSymbols(label)).toBe(true);
    }
  });

  it("humanizes unknown snake_case actions instead of leaking them", () => {
    expect(formatAuditActionLabel("mystery_rpc_event")).toBe("Mystery Rpc Event");
    expect(formatAuditActionLabel("")).toBe("Unknown action");
    expect(formatAuditActionLabel(null)).toBe("Unknown action");
    expect(humanizeSnakeCase("foo_bar-baz")).toBe("Foo Bar Baz");
  });

  it("uses plain status labels without numbered prefixes", () => {
    expect(STATUS_LABELS.drafted).toBe("Draft");
    expect(STATUS_LABELS.submitted).toBe("Submitted");
    expect(STATUS_LABELS.fully_approved).toBe("Fully approved");
    expect(STATUS_LABELS.paid).toBe("Paid");
    expect(STATUS_LABELS.filed).toBe("Filed");
    expect(STATUS_LABELS.cancelled).toBe("Cancelled");

    for (const label of Object.values(STATUS_LABELS)) {
      expect(label).not.toMatch(/^\d/);
      expect(assertNoForbiddenUiSymbols(label)).toBe(true);
    }
  });

  it("formats status transitions in plain English (no arrows)", () => {
    expect(formatStatusTransition(null, "drafted")).toBe("Status: Draft");
    expect(formatStatusTransition("", "drafted")).toBe("Status: Draft");
    expect(formatStatusTransition("drafted", "submitted")).toBe("Draft to Submitted");
    expect(formatStatusTransition("submitted", "fully_approved")).toBe(
      "Submitted to Fully approved",
    );
    expect(formatStatusTransition("paid", "filed")).toBe("Paid to Filed");
    expect(formatStatusTransition("submitted", "submitted")).toBe("Status: Submitted");
    expect(formatStatusTransition(null, null)).toBe("Status unchanged");
    expect(formatStatusTransition("weird_state", "drafted")).toBe("Weird State to Draft");

    const samples = [
      formatStatusTransition(null, "drafted"),
      formatStatusTransition("drafted", "submitted"),
      formatStatusTransition("paid", "filed"),
    ];
    for (const sample of samples) {
      for (const symbol of FORBIDDEN_UI_SYMBOLS) {
        expect(sample).not.toContain(symbol);
      }
      expect(sample).not.toContain("—");
    }
  });

  it("formats lanes, roles, payment types, and attachment kinds for UI", () => {
    expect(formatLaneStatusLabel("pending")).toBe("Pending");
    expect(formatLaneStatusLabel("approved")).toBe("Approved");
    expect(formatLaneStatusLabel("declined")).toBe("Declined");
    expect(formatRoleLabel("approver_1")).toBe("Approver 1");
    expect(formatPaymentTypeLabel("expense")).toBe("Expense");
    expect(formatAttachmentKindLabel("pop")).toBe("Proof of Payment");
    expect(formatStatusLabel("unknown_status")).toBe("Unknown Status");
  });

  it("uses a friendly empty beneficiary fallback", () => {
    expect(formatBeneficiaryLabel("")).toBe(EMPTY_BENEFICIARY_LABEL);
    expect(formatBeneficiaryLabel("   ")).toBe(EMPTY_BENEFICIARY_LABEL);
    expect(formatBeneficiaryLabel(null)).toBe(EMPTY_BENEFICIARY_LABEL);
    expect(formatBeneficiaryLabel("Acme Pty")).toBe("Acme Pty");
    expect(isBeneficiaryEmpty("")).toBe(true);
    expect(isBeneficiaryEmpty("Acme")).toBe(false);
    expect(EMPTY_BENEFICIARY_LABEL).toBe("No beneficiary yet");
    expect(EMPTY_VALUE_LABEL).toBe("Not available");
  });

  it("ignores row navigation clicks on nested controls or text selection", () => {
    expect(
      shouldIgnoreRowNavigateClick({ target: null, selectionCollapsed: true }),
    ).toBe(false);
    expect(
      shouldIgnoreRowNavigateClick({ target: null, selectionCollapsed: false }),
    ).toBe(true);
  });

  it("maps legacy document_printed status for audit history", () => {
    expect(formatStatusLabel("document_printed")).toBe("Document printed");
    expect(formatStatusTransition("paid", "document_printed")).toBe(
      "Paid to Document printed",
    );
  });

  it("uses plain English for the stuck list heading (no ≥ symbol)", () => {
    expect(STUCK_LIST_HEADING).toBe("Stuck list (waiting 7 days or more)");
    expect(assertNoForbiddenUiSymbols(STUCK_LIST_HEADING)).toBe(true);
    expect(STUCK_LIST_HEADING).not.toContain("≥");
  });
});
