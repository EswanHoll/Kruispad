import { describe, expect, it } from "vitest";
import {
  terminalRequestSummary,
  usableRequestSummary,
} from "../src/lib/actionLinkSummary";
import {
  formatZar,
  formatZarIfFinite,
  joinSummaryParts,
} from "../src/lib/format";

describe("action-link dead-state summary (C2 / CT-19)", () => {
  it("never formats missing/undefined/null amount as RNaN", () => {
    expect(formatZarIfFinite(undefined)).toBeNull();
    expect(formatZarIfFinite(null)).toBeNull();
    expect(formatZarIfFinite(Number.NaN)).toBeNull();
    expect(formatZarIfFinite("")).toBeNull();
    expect(formatZarIfFinite("not-a-number")).toBeNull();
    // Baseline: unguarded Number(undefined) is what produced live "RNaN".
    expect(formatZar(Number(undefined))).toContain("NaN");
  });

  it("formats finite amounts as ZAR", () => {
    expect(formatZarIfFinite(1234.5)).toBe(formatZar(1234.5));
    expect(formatZarIfFinite("250.00")).toBe(formatZar(250));
  });

  it("omits empty · separator parts", () => {
    expect(joinSummaryParts(undefined, null, "")).toBeNull();
    expect(joinSummaryParts("  ", undefined, null)).toBeNull();
    expect(joinSummaryParts(undefined, "Expense", null)).toBe("Expense");
    expect(joinSummaryParts("Vendor", undefined, formatZarIfFinite(100))).toBe(
      `Vendor · ${formatZar(100)}`,
    );
  });

  it.each([
    { label: "used", request: { id: "req-used", status: "submitted" } },
    { label: "voided/revoked", request: { id: "req-revoked", status: "fully_approved" } },
    { label: "expired", request: { id: "req-expired", status: "submitted" } },
    {
      label: "cancelled",
      request: {
        id: "req-cancelled",
        status: "cancelled",
        amount: null,
        beneficiary_name: null,
        payment_type: null,
      },
    },
  ])(
    "terminal GET-shaped request (%s) yields no summary / no RNaN / no empty ··",
    ({ request }) => {
      const line = terminalRequestSummary(request);
      expect(line).toBeNull();
      const rendered = line ?? "";
      expect(rendered).not.toContain("RNaN");
      expect(rendered).not.toContain("NaN");
      expect(rendered).not.toMatch(/·\s*·/);
      expect(rendered.trim()).not.toBe("·");
    },
  );

  it("keeps a clean summary when only some fields are present", () => {
    expect(
      terminalRequestSummary({
        beneficiary_name: "Acme Supplies",
        payment_type: null,
        amount: undefined,
      }),
    ).toBe("Acme Supplies");

    expect(
      terminalRequestSummary({
        beneficiary_name: "",
        payment_type: "expense",
        amount: Number.NaN,
      }),
    ).toBe("Expense");
  });

  it("usable summary still joins type · amount · date when present", () => {
    expect(
      usableRequestSummary({
        beneficiary_name: "Acme Supplies",
        payment_type: "maintenance",
        amount: 500,
        date_requested: "2026-12-01",
      }),
    ).toBe(`Maintenance · ${formatZar(500)} · 2026-12-01`);
  });
});
