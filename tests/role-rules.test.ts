import { describe, expect, it } from "vitest";
import {
  canActAsRequestor,
  EXCLUSIVE_ROLES,
  isExclusiveRole,
  ROLE_LABELS,
  STATUS_LABELS,
  type AppRole,
} from "../src/lib/types";
import { APP_ROLES } from "../api/admin/inviteLogic";

describe("role rules (CT-9)", () => {
  it("names exclusive single-holder roles", () => {
    expect(EXCLUSIVE_ROLES).toEqual(["approver_1", "approver_2", "finance"]);
    expect(isExclusiveRole("approver_1")).toBe(true);
    expect(isExclusiveRole("requestor")).toBe(false);
    expect(isExclusiveRole("admin")).toBe(false);
  });

  it("only requestor and admin may act as requestor", () => {
    const allowed: AppRole[] = ["requestor", "admin"];
    for (const role of APP_ROLES) {
      expect(canActAsRequestor(role)).toBe(allowed.includes(role));
    }
  });

  it("exposes neutral role and status labels", () => {
    expect(ROLE_LABELS.requestor).toBe("Requestor");
    expect(ROLE_LABELS.approver_1).toBe("Approver 1");
    expect(ROLE_LABELS.approver_2).toBe("Approver 2");
    expect(STATUS_LABELS.filed).toBe("Filed");
    expect(STATUS_LABELS.cancelled).toBe("Cancelled");
    expect(STATUS_LABELS.drafted).toBe("Draft");
    expect(STATUS_LABELS.fully_approved).toBe("Fully approved");
  });
});
