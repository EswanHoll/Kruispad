import { describe, expect, it } from "vitest";
import {
  daysWaiting,
  planRemindersForRequest,
  reminderKey,
  selectStuckRequests,
  type ReminderCandidate,
} from "../src/lib/reminders";
import {
  assertCronAuthorized,
  buildSentSet,
  selectReminderPlans,
  actionsForRole,
} from "../api/cron/remindersLogic";

const NOW = new Date("2026-12-13T08:00:00.000Z");

function candidate(overrides: Partial<ReminderCandidate> = {}): ReminderCandidate {
  return {
    id: "44444444-4444-4444-4444-444444444444",
    status: "submitted",
    statusEnteredAt: "2026-12-06T08:00:00.000Z", // 7 days before NOW
    beneficiaryName: "Stuck Supplier",
    amount: 100,
    approver1Status: "pending",
    approver2Status: "pending",
    ...overrides,
  };
}

describe("reminders (CT-12)", () => {
  it("computes whole days waiting", () => {
    expect(daysWaiting("2026-12-10T08:00:00.000Z", NOW)).toBe(3);
    expect(daysWaiting("2026-12-06T08:00:00.000Z", NOW)).toBe(7);
  });

  it("plans 3-day and 7-day reminders once per stage", () => {
    const c = candidate({ statusEnteredAt: "2026-12-06T08:00:00.000Z" });
    const first = planRemindersForRequest(c, new Set(), NOW);
    expect(first.stuck).toBe(true);
    expect(first.plans.map((p) => p.thresholdDays).sort()).toEqual([3, 7]);

    const sent = new Set(
      first.plans.map((p) =>
        reminderKey({
          requestId: p.requestId,
          stage: p.stage,
          thresholdDays: p.thresholdDays,
        }),
      ),
    );
    const second = planRemindersForRequest(c, sent, NOW);
    expect(second.plans).toEqual([]);
    expect(second.stuck).toBe(true);
  });

  it("does not remind before 3 days", () => {
    const c = candidate({ statusEnteredAt: "2026-12-12T08:00:00.000Z" });
    const { plans, stuck } = planRemindersForRequest(c, new Set(), NOW);
    expect(plans).toEqual([]);
    expect(stuck).toBe(false);
  });

  it("only reminds pending approver lanes", () => {
    const c = candidate({
      statusEnteredAt: "2026-12-06T08:00:00.000Z",
      approver1Status: "approved",
      approver2Status: "pending",
    });
    const { plans } = planRemindersForRequest(c, new Set(), NOW);
    expect(plans[0]?.recipientRoles).toEqual(["approver_2"]);
  });

  it("targets finance for fully_approved; no paid/filing stage (CT-19)", () => {
    const finance = planRemindersForRequest(
      candidate({
        status: "fully_approved",
        statusEnteredAt: "2026-12-09T08:00:00.000Z",
      }),
      new Set(),
      NOW,
    );
    expect(finance.plans).toHaveLength(1);
    expect(finance.plans[0]?.thresholdDays).toBe(3);
    expect(finance.plans[0]?.recipientRoles).toEqual(["finance"]);

    const paid = planRemindersForRequest(
      candidate({
        status: "paid",
        statusEnteredAt: "2026-12-06T08:00:00.000Z",
      }),
      new Set(),
      NOW,
    );
    expect(paid.plans).toEqual([]);
    expect(paid.stuck).toBe(false);
  });

  it("builds stuck list for admin dashboard", () => {
    const stuck = selectStuckRequests(
      [
        candidate({ id: "a", statusEnteredAt: "2026-12-06T08:00:00.000Z" }),
        candidate({ id: "b", statusEnteredAt: "2026-12-12T08:00:00.000Z" }),
        candidate({ id: "c", status: "filed", statusEnteredAt: "2026-11-01T08:00:00.000Z" }),
      ],
      NOW,
    );
    expect(stuck.map((s) => s.id)).toEqual(["a"]);
  });

  it("selectReminderPlans + buildSentSet are idempotent across cron runs", () => {
    const rows = [candidate({ statusEnteredAt: "2026-12-06T08:00:00.000Z" })];
    const first = selectReminderPlans(rows, new Set(), NOW);
    expect(first).toHaveLength(2);
    const sent = buildSentSet(
      first.map((p) => ({
        request_id: p.requestId,
        stage: p.stage,
        threshold_days: p.thresholdDays,
      })),
    );
    expect(selectReminderPlans(rows, sent, NOW)).toEqual([]);
  });

  it("maps roles to email actions (no admin/file_document)", () => {
    expect(actionsForRole("finance")).toEqual(["finance_pay", "finance_decline"]);
    expect(actionsForRole("approver_1")).toEqual(["approver_1_approve", "approver_1_decline"]);
  });

  it("requires Bearer CRON_SECRET", () => {
    expect(() => assertCronAuthorized(undefined, "secret")).toThrow(/unauthorized/);
    expect(() => assertCronAuthorized("Bearer secret", undefined)).toThrow(
      /cron_secret_not_configured/,
    );
    expect(() => assertCronAuthorized("Bearer wrong", "secret")).toThrow(/unauthorized/);
    expect(() => assertCronAuthorized("Bearer secret", "secret")).not.toThrow();
  });
});
