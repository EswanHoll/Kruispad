import { describe, expect, it } from "vitest";
import {
  resolveActionLinkStatus,
  type ActionLinkStatus,
} from "../src/lib/actionLinkStatus";

const TERMINAL: ActionLinkStatus[] = ["used", "expired", "revoked", "cancelled"];

describe("GET /api/action terminal link policy (M1)", () => {
  it("classifies used/expired/revoked/cancelled as terminal (no signed URLs)", () => {
    const cases: { status: ActionLinkStatus; opts: Parameters<typeof resolveActionLinkStatus>[0] }[] =
      [
        {
          status: "used",
          opts: {
            usedAt: "2026-12-13T10:00:00Z",
            expiresAt: "2026-12-20T10:00:00Z",
            action: "approver_1_approve",
            requestStatus: "submitted",
          },
        },
        {
          status: "expired",
          opts: {
            usedAt: null,
            expiresAt: "2026-12-01T10:00:00Z",
            action: "approver_1_approve",
            requestStatus: "submitted",
            now: new Date("2026-12-13T10:00:00Z"),
          },
        },
        {
          status: "revoked",
          opts: {
            usedAt: null,
            expiresAt: "2026-12-20T10:00:00Z",
            action: "approver_1_approve",
            requestStatus: "fully_approved",
          },
        },
        {
          status: "cancelled",
          opts: {
            usedAt: null,
            expiresAt: "2026-12-20T10:00:00Z",
            action: "finance_pay",
            requestStatus: "cancelled",
          },
        },
      ];

    for (const c of cases) {
      expect(resolveActionLinkStatus(c.opts)).toBe(c.status);
      expect(TERMINAL).toContain(c.status);
    }
  });

  it("keeps usable finance_pay links non-terminal", () => {
    expect(
      resolveActionLinkStatus({
        usedAt: null,
        expiresAt: "2026-12-20T10:00:00Z",
        action: "finance_pay",
        requestStatus: "fully_approved",
        now: new Date("2026-12-13T10:00:00Z"),
      }),
    ).toBe("usable");
  });

  it("treats legacy file_document links as revoked when already filed", () => {
    expect(
      resolveActionLinkStatus({
        usedAt: null,
        expiresAt: "2026-12-20T10:00:00Z",
        action: "file_document",
        requestStatus: "filed",
      }),
    ).toBe("revoked");
  });
});
