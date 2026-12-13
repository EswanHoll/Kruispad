import { describe, expect, it } from "vitest";
import {
  assertTokenBinding,
  buildActionUrl,
  hashToken,
  mintOpaqueToken,
} from "../src/lib/actionToken";
import {
  actionButtonLabel,
  actionRequiresReason,
  isEmailAction,
  isTokenUsable,
} from "../src/lib/emailActions";

describe("email action tokens", () => {
  it("mints opaque tokens whose hash matches sha256 hex", () => {
    const { raw, hash } = mintOpaqueToken();
    expect(raw).toMatch(/^[0-9a-f]{64}$/);
    expect(hash).toBe(hashToken(raw));
    expect(hash).not.toBe(raw);
  });

  it("builds action URLs without embedding forms", () => {
    const url = buildActionUrl("https://app.kruispadhazeldean.co.za", "abc123");
    expect(url).toBe("https://app.kruispadhazeldean.co.za/action/abc123");
    expect(url.includes("<form")).toBe(false);
  });

  it("labels and reason rules match product verbs", () => {
    expect(actionButtonLabel("approver_1_approve")).toBe("Approve");
    expect(actionButtonLabel("finance_pay")).toBe("Mark Paid");
    expect(actionButtonLabel("file_document")).toBe("Mark Filed");
    expect(actionRequiresReason("approver_1_decline")).toBe(true);
    expect(actionRequiresReason("finance_pay")).toBe(false);
    expect(isEmailAction("submit")).toBe(false);
    expect(isEmailAction("approver_2_approve")).toBe(true);
  });

  it("enforces single-use + expiry + recipient/request/action binding", () => {
    const base = {
      tokenRecipientId: "rec-1",
      expectedRecipientId: "rec-1",
      tokenAction: "approver_1_approve" as const,
      expectedAction: "approver_1_approve" as const,
      tokenRequestId: "req-1",
      expectedRequestId: "req-1",
      usedAt: null as string | null,
      expiresAt: new Date(Date.now() + 60_000).toISOString(),
    };
    expect(() => assertTokenBinding(base)).not.toThrow();

    expect(() =>
      assertTokenBinding({ ...base, expectedRecipientId: "other" }),
    ).toThrow(/recipient/);

    expect(() =>
      assertTokenBinding({ ...base, expectedAction: "approver_1_decline" }),
    ).toThrow(/action/);

    expect(() =>
      assertTokenBinding({ ...base, usedAt: new Date().toISOString() }),
    ).toThrow(/not usable/);

    expect(() =>
      assertTokenBinding({
        ...base,
        expiresAt: new Date(Date.now() - 1000).toISOString(),
      }),
    ).toThrow(/not usable/);

    expect(
      isTokenUsable({
        usedAt: null,
        expiresAt: new Date(Date.now() + 10_000).toISOString(),
      }),
    ).toBe(true);
  });
});
