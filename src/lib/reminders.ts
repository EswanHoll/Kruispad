/**
 * Reminder selection + idempotency (CT-12).
 * Pure helpers mirrored by /api/cron/reminders and SQL tracking table.
 */

import type { AppRole, LaneStatus, RequestStatus } from "./types.js";

export const REMINDER_THRESHOLDS = [3, 7] as const;
export type ReminderThresholdDays = (typeof REMINDER_THRESHOLDS)[number];

/** Stages that wait on a role holder and receive 3/7-day reminders. */
export const REMINDER_STAGES = ["submitted", "fully_approved", "paid"] as const;
export type ReminderStage = (typeof REMINDER_STAGES)[number];

export type ReminderSentKey = {
  requestId: string;
  stage: ReminderStage;
  thresholdDays: ReminderThresholdDays;
};

export type ReminderCandidate = {
  id: string;
  status: RequestStatus;
  statusEnteredAt: string;
  beneficiaryName: string;
  amount: number;
  approver1Status: LaneStatus;
  approver2Status: LaneStatus;
};

export type ReminderRecipientRole = Extract<
  AppRole,
  "approver_1" | "approver_2" | "finance" | "admin"
>;

export type ReminderPlan = {
  requestId: string;
  stage: ReminderStage;
  thresholdDays: ReminderThresholdDays;
  recipientRoles: ReminderRecipientRole[];
  stuck: boolean;
};

export function isReminderStage(status: RequestStatus): status is ReminderStage {
  return (REMINDER_STAGES as readonly string[]).includes(status);
}

/** Age in whole days since stage entry (floor). */
export function daysWaiting(statusEnteredAt: string, now: Date = new Date()): number {
  const entered = new Date(statusEnteredAt).getTime();
  const ms = now.getTime() - entered;
  if (Number.isNaN(entered) || ms < 0) return 0;
  return Math.floor(ms / (24 * 60 * 60 * 1000));
}

export function reminderKey(k: ReminderSentKey): string {
  return `${k.requestId}|${k.stage}|${k.thresholdDays}`;
}

/** Which role holders still need to act for this stage. */
export function waitingRolesForStage(candidate: ReminderCandidate): ReminderRecipientRole[] {
  if (candidate.status === "submitted") {
    const roles: ReminderRecipientRole[] = [];
    if (candidate.approver1Status === "pending") roles.push("approver_1");
    if (candidate.approver2Status === "pending") roles.push("approver_2");
    return roles;
  }
  if (candidate.status === "fully_approved") return ["finance"];
  if (candidate.status === "paid") return ["admin"];
  return [];
}

/**
 * Select reminders to send for one request.
 * Each (request, stage, threshold) fires at most once (idempotent via sent set).
 * Stuck = eligible for the Admin stuck list (≥7 days waiting in a reminder stage).
 */
export function planRemindersForRequest(
  candidate: ReminderCandidate,
  alreadySent: ReadonlySet<string>,
  now: Date = new Date(),
): { plans: ReminderPlan[]; stuck: boolean } {
  if (!isReminderStage(candidate.status)) {
    return { plans: [], stuck: false };
  }

  const ageDays = daysWaiting(candidate.statusEnteredAt, now);
  const roles = waitingRolesForStage(candidate);
  if (roles.length === 0) {
    return { plans: [], stuck: false };
  }

  const stage = candidate.status;
  const stuck = ageDays >= 7;
  const plans: ReminderPlan[] = [];

  for (const threshold of REMINDER_THRESHOLDS) {
    if (ageDays < threshold) continue;
    const key = reminderKey({
      requestId: candidate.id,
      stage,
      thresholdDays: threshold,
    });
    if (alreadySent.has(key)) continue;
    plans.push({
      requestId: candidate.id,
      stage,
      thresholdDays: threshold,
      recipientRoles: roles,
      stuck: threshold === 7,
    });
  }

  return { plans, stuck };
}

/** Build Admin stuck list from open waiting requests (≥7 days, reminder stage). */
export function selectStuckRequests(
  candidates: ReminderCandidate[],
  now: Date = new Date(),
): ReminderCandidate[] {
  return candidates.filter((c) => {
    if (!isReminderStage(c.status)) return false;
    if (waitingRolesForStage(c).length === 0) return false;
    return daysWaiting(c.statusEnteredAt, now) >= 7;
  });
}
