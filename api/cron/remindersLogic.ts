/**
 * Pure cron reminder orchestration helpers (CT-12).
 * Kept separate from the Vercel handler so unit tests need no Supabase/SendGrid.
 */

import {
  planRemindersForRequest,
  reminderKey,
  type ReminderCandidate,
  type ReminderPlan,
  type ReminderSentKey,
} from "../../src/lib/reminders.js";
import {
  actionButtonLabel,
  buildActionUrl,
  type EmailAction,
} from "../../src/lib/emailActions.js";

export type ReminderProfile = {
  id: string;
  email: string;
  full_name: string;
  role: string;
};

export type PreparedReminderEmail = {
  to: string;
  subject: string;
  text: string;
  htmlIntro: string;
  actions: { label: string; url: string; primary?: boolean }[];
  plan: ReminderPlan;
  recipientId: string;
};

/** Email actions to mint for a waiting role at a given stage. */
export function actionsForRole(
  role: ReminderPlan["recipientRoles"][number],
): EmailAction[] {
  switch (role) {
    case "approver_1":
      return ["approver_1_approve", "approver_1_decline"];
    case "approver_2":
      return ["approver_2_approve", "approver_2_decline"];
    case "finance":
      return ["finance_pay", "finance_decline"];
    case "admin":
      return ["file_document"];
    default: {
      const _x: never = role;
      return _x;
    }
  }
}

export function buildSentSet(
  rows: { request_id: string; stage: string; threshold_days: number }[],
): Set<string> {
  const set = new Set<string>();
  for (const row of rows) {
    set.add(
      reminderKey({
        requestId: row.request_id,
        stage: row.stage as ReminderSentKey["stage"],
        thresholdDays: row.threshold_days as ReminderSentKey["thresholdDays"],
      }),
    );
  }
  return set;
}

export function selectReminderPlans(
  candidates: ReminderCandidate[],
  alreadySent: ReadonlySet<string>,
  now: Date = new Date(),
): ReminderPlan[] {
  const plans: ReminderPlan[] = [];
  for (const candidate of candidates) {
    const { plans: next } = planRemindersForRequest(candidate, alreadySent, now);
    plans.push(...next);
  }
  return plans;
}

export function mapRequestRow(row: {
  id: string;
  status: string;
  status_entered_at: string;
  beneficiary_name: string;
  amount: number | string;
  approver_1_status: string;
  approver_2_status: string;
}): ReminderCandidate {
  return {
    id: row.id,
    status: row.status as ReminderCandidate["status"],
    statusEnteredAt: row.status_entered_at,
    beneficiaryName: row.beneficiary_name,
    amount: Number(row.amount),
    approver1Status: row.approver_1_status as ReminderCandidate["approver1Status"],
    approver2Status: row.approver_2_status as ReminderCandidate["approver2Status"],
  };
}

export function assertCronAuthorized(
  authHeader: string | undefined,
  cronSecret: string | undefined,
): void {
  if (!cronSecret) {
    throw new Error("cron_secret_not_configured");
  }
  if (!authHeader || !authHeader.startsWith("Bearer ")) {
    throw new Error("unauthorized");
  }
  const token = authHeader.slice("Bearer ".length).trim();
  if (!token || token !== cronSecret) {
    throw new Error("unauthorized");
  }
}

export function reminderSubject(
  beneficiary: string,
  thresholdDays: number,
): string {
  return `Kruispad — reminder (${thresholdDays} days): ${beneficiary}`;
}

export function reminderIntro(thresholdDays: number, stage: string): string {
  const waitLabel =
    stage === "submitted"
      ? "approval"
      : stage === "fully_approved"
        ? "payment"
        : "filing";
  return `This payment request has been waiting for ${waitLabel} for ${thresholdDays} or more days. A fresh Action Link is below (single-use, no login).`;
}

/** Build outbound reminder emails for one plan (one per recipient profile). */
export function prepareReminderEmails(input: {
  plan: ReminderPlan;
  beneficiaryName: string;
  profilesByRole: Map<string, ReminderProfile[]>;
  mintUrl: (recipientId: string, action: EmailAction) => string;
}): PreparedReminderEmail[] {
  const out: PreparedReminderEmail[] = [];
  const subject = reminderSubject(input.beneficiaryName, input.plan.thresholdDays);
  const intro = reminderIntro(input.plan.thresholdDays, input.plan.stage);

  for (const role of input.plan.recipientRoles) {
    const people = input.profilesByRole.get(role) ?? [];
    for (const person of people) {
      if (!person.email) continue;
      const actions = actionsForRole(role).map((act) => {
        const url = input.mintUrl(person.id, act);
        return {
          label: actionButtonLabel(act),
          url,
          primary: !act.includes("decline"),
        };
      });
      const textButtons = actions.map((a) => `${a.label}: ${a.url}`).join("\n");
      out.push({
        to: person.email,
        subject,
        text: `${intro}\n\nActions:\n${textButtons}`,
        htmlIntro: intro,
        actions,
        plan: input.plan,
        recipientId: person.id,
      });
    }
  }
  return out;
}

export { buildActionUrl };
