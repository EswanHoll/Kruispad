import { describe, expect, it } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import { MemoryRouter } from "react-router-dom";
import { RequestTable } from "../src/components/RequestTable";
import { EMPTY_BENEFICIARY_LABEL } from "../src/lib/labels";
import type { PaymentRequest } from "../src/lib/types";

function sampleRow(overrides: Partial<PaymentRequest> = {}): PaymentRequest {
  return {
    id: "11111111-1111-4111-8111-111111111111",
    requestor_id: "22222222-2222-4222-8222-222222222222",
    date_requested: "2026-12-01",
    beneficiary_name: "Acme Supplies",
    payment_type: "expense",
    description: "<p>Widgets</p>",
    amount: 1200,
    status: "submitted",
    status_entered_at: "2026-12-01T10:00:00.000Z",
    approver_1_status: "pending",
    approver_1_action_at: null,
    approver_1_decline_reason: null,
    approver_2_status: "pending",
    approver_2_action_at: null,
    approver_2_decline_reason: null,
    finance_action_at: null,
    finance_decline_reason: null,
    created_at: "2026-12-01T10:00:00.000Z",
    updated_at: "2026-12-01T10:00:00.000Z",
    ...overrides,
  };
}

function renderTable(rows: PaymentRequest[]): string {
  return renderToStaticMarkup(
    <MemoryRouter>
      <RequestTable rows={rows} />
    </MemoryRouter>,
  );
}

describe("RequestTable (CT-29)", () => {
  it("places Open first without nesting role=link around the Open anchor", () => {
    const html = renderTable([sampleRow()]);
    const desktopStart = html.indexOf('class="panel request-table-desktop"');
    const desktopEnd = html.indexOf('class="request-card-list"');
    expect(desktopStart).toBeGreaterThan(-1);
    expect(desktopEnd).toBeGreaterThan(desktopStart);
    const desktop = html.slice(desktopStart, desktopEnd);

    const openColIdx = desktop.indexOf("request-table-open-col");
    const beneficiaryHeaderIdx = desktop.indexOf(">Beneficiary</th>");
    const openLinkIdx = desktop.indexOf(">Open</a>");
    const beneficiaryCellIdx = desktop.indexOf(">Acme Supplies</strong>");

    expect(openColIdx).toBeGreaterThan(-1);
    expect(openColIdx).toBeLessThan(beneficiaryHeaderIdx);
    expect(openLinkIdx).toBeGreaterThan(-1);
    expect(openLinkIdx).toBeLessThan(beneficiaryCellIdx);
    expect(html).toContain('class="request-table-row"');
    // Single accessible Open link — no role=link / tabindex on the row.
    expect(html).not.toContain('role="link"');
    expect(html).not.toContain('tabindex="0"');
    expect(html).toContain('href="/requests/11111111-1111-4111-8111-111111111111"');
  });

  it("makes mobile cards clickable with the same Open link", () => {
    const html = renderTable([sampleRow()]);
    const cardsStart = html.indexOf('class="request-card-list"');
    expect(cardsStart).toBeGreaterThan(-1);
    const cards = html.slice(cardsStart);
    expect(cards).toContain("request-card-clickable");
    expect(cards).toContain(">Open</a>");
    expect(cards).toContain('href="/requests/11111111-1111-4111-8111-111111111111"');
  });

  it("shows a friendly muted empty beneficiary instead of a bare dash", () => {
    const html = renderTable([sampleRow({ beneficiary_name: "   " })]);
    expect(html).toContain(EMPTY_BENEFICIARY_LABEL);
    expect(html).toContain("muted-empty");
    expect(html).not.toContain(">—<");
    expect(html).not.toContain("≥");
    expect(html).not.toContain("→");
  });

  it("renders friendly status labels without numbered prefixes", () => {
    const html = renderTable([sampleRow({ status: "fully_approved" })]);
    expect(html).toContain("Fully approved");
    expect(html).not.toContain("03 Fully");
    expect(html).not.toContain("01 Draft");
  });
});
