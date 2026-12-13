import { describe, expect, it } from "vitest";
import {
  compareAuditEventsAsc,
  pickLatestAuditEvent,
  sortAuditEventsAsc,
} from "../src/lib/auditOrder";

const TS = "2026-12-13T10:00:00.000Z";

function event(
  action: string,
  id: string,
  created_at: string = TS,
): { id: string; action: string; created_at: string } {
  return { id, action, created_at };
}

describe("sortAuditEventsAsc (CT-25)", () => {
  it("places finance_pay before file_document when created_at ties and finance_pay.id is smaller", () => {
    const pay = event("finance_pay", "aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa");
    const file = event("file_document", "bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb");
    expect(sortAuditEventsAsc([file, pay]).map((e) => e.action)).toEqual([
      "finance_pay",
      "file_document",
    ]);
  });

  it("places finance_pay before file_document when created_at ties and finance_pay.id is larger", () => {
    const pay = event("finance_pay", "ffffffff-ffff-ffff-ffff-ffffffffffff");
    const file = event("file_document", "00000000-0000-0000-0000-000000000000");
    expect(sortAuditEventsAsc([pay, file]).map((e) => e.action)).toEqual([
      "finance_pay",
      "file_document",
    ]);
    expect(sortAuditEventsAsc([file, pay]).map((e) => e.action)).toEqual([
      "finance_pay",
      "file_document",
    ]);
  });

  it("still orders primarily by created_at", () => {
    const older = event("file_document", "bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb", "2026-12-13T09:00:00.000Z");
    const newer = event("finance_pay", "aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa", "2026-12-13T11:00:00.000Z");
    expect(sortAuditEventsAsc([newer, older]).map((e) => e.action)).toEqual([
      "file_document",
      "finance_pay",
    ]);
  });

  it("compareAuditEventsAsc is consistent with Array.sort", () => {
    const a = event("finance_pay", "bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb");
    const b = event("file_document", "aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa");
    expect(compareAuditEventsAsc(a, b)).toBeLessThan(0);
    expect(compareAuditEventsAsc(b, a)).toBeGreaterThan(0);
  });
});

describe("pickLatestAuditEvent (CT-25)", () => {
  it("selects file_document over finance_pay on identical created_at when finance_pay.id is smaller", () => {
    const pay = event("finance_pay", "aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa");
    const file = event("file_document", "bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb");
    expect(pickLatestAuditEvent([pay, file])?.action).toBe("file_document");
    expect(pickLatestAuditEvent([file, pay])?.action).toBe("file_document");
  });

  it("selects file_document over finance_pay on identical created_at when finance_pay.id is larger", () => {
    const pay = event("finance_pay", "ffffffff-ffff-ffff-ffff-ffffffffffff");
    const file = event("file_document", "00000000-0000-0000-0000-000000000000");
    expect(pickLatestAuditEvent([pay, file])?.action).toBe("file_document");
    expect(pickLatestAuditEvent([file, pay])?.action).toBe("file_document");
  });

  it("returns undefined for an empty list", () => {
    expect(pickLatestAuditEvent([])).toBeUndefined();
  });
});
