/**
 * Terminal status for Action Link pages — distinguishes used vs revoked/superseded
 * vs cancelled vs expired so we never claim a never-clicked revoked link was "already used".
 */

export type ActionLinkStatus =
  | "usable"
  | "used"
  | "expired"
  | "revoked"
  | "cancelled";

export function actionStillApplicable(action: string, requestStatus: string): boolean {
  switch (action) {
    case "approver_1_approve":
    case "approver_1_decline":
    case "approver_2_approve":
    case "approver_2_decline":
      return requestStatus === "submitted";
    case "finance_pay":
    case "finance_decline":
      return requestStatus === "fully_approved";
    case "file_document":
      return requestStatus === "paid";
    default:
      return false;
  }
}

/** True when request status is consistent with this action having been executed. */
export function actionLooksConsumed(action: string, requestStatus: string): boolean {
  switch (action) {
    case "approver_1_approve":
    case "approver_2_approve":
      return ["submitted", "fully_approved", "paid", "filed"].includes(requestStatus);
    case "approver_1_decline":
    case "approver_2_decline":
    case "finance_decline":
      return requestStatus === "drafted";
    case "finance_pay":
      return requestStatus === "paid" || requestStatus === "filed";
    case "file_document":
      return requestStatus === "filed";
    default:
      return false;
  }
}

export function resolveActionLinkStatus(opts: {
  usedAt: string | null | undefined;
  expiresAt: string;
  action: string;
  requestStatus: string;
  now?: Date;
}): ActionLinkStatus {
  const now = opts.now ?? new Date();
  const expired = new Date(opts.expiresAt).getTime() <= now.getTime();
  const used = Boolean(opts.usedAt);

  if (opts.requestStatus === "cancelled") {
    return "cancelled";
  }

  if (!used) {
    if (!actionStillApplicable(opts.action, opts.requestStatus)) {
      return "revoked";
    }
    return expired ? "expired" : "usable";
  }

  // used_at set: primary use vs sibling invalidation / supersession.
  if (actionLooksConsumed(opts.action, opts.requestStatus)) {
    return "used";
  }
  return "revoked";
}

export function actionLinkStatusCopy(status: ActionLinkStatus): {
  title: string;
  body: string;
} {
  switch (status) {
    case "used":
      return {
        title: "This link was already used",
        body: "The action was recorded earlier. You can close this tab.",
      };
    case "expired":
      return {
        title: "This link has expired",
        body: "Request a fresh email action link, or sign in to continue in the app.",
      };
    case "revoked":
      return {
        title: "This link is no longer valid",
        body: "It was revoked or superseded (for example after another action on this request). It was never used for this action.",
      };
    case "cancelled":
      return {
        title: "This request was cancelled",
        body: "Action links for cancelled requests cannot be used.",
      };
    case "usable":
      return {
        title: "Ready",
        body: "Confirm the action below.",
      };
    default: {
      const _x: never = status;
      return _x;
    }
  }
}
