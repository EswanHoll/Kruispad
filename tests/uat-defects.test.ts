import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it, vi } from "vitest";
import {
  actionLooksConsumed,
  actionLinkStatusCopy,
  actionStillApplicable,
  resolveActionLinkStatus,
} from "../src/lib/actionLinkStatus";
import {
  assertActiveCreatorProfile,
  mapCreatePaymentRequestError,
} from "../src/lib/createRequestGuard";
import { formatFileSize } from "../src/lib/format";
import { mapLoginErrorMessage } from "../src/lib/loginErrors";
import {
  buildNotifyInit,
  NOTIFY_TIMEOUT_MS,
  safeAwaitNotify,
} from "../src/lib/notifyClient";
import { filterActiveProfiles, profilesByActiveRole } from "../src/lib/notifyRecipients";
import {
  nullRoleSkipsInequalityGuard,
  nullRoleSkipsNotInGuard,
  resolveActiveRole,
} from "../src/lib/roleOf";
import {
  MAX_POP_ATTACHMENTS,
  validatePopSelection,
} from "../src/lib/uploadLimits";

describe("HIGH-1 safeAwaitNotify", () => {
  it("awaits the notify call and returns ok on 200", async () => {
    let settled = false;
    const result = await safeAwaitNotify(async () => {
      await Promise.resolve();
      settled = true;
      return new Response("{}", { status: 200 });
    });
    expect(settled).toBe(true);
    expect(result).toEqual({ ok: true });
  });

  it("logs and returns error on HTTP failure without throwing", async () => {
    const log = vi.fn();
    const result = await safeAwaitNotify(
      async () => new Response("sendgrid_send_failed", { status: 502 }),
      log,
    );
    expect(result).toEqual({ ok: false, error: "notify_http_502" });
    expect(log).toHaveBeenCalled();
  });

  it("logs and returns error on network failure without throwing", async () => {
    const log = vi.fn();
    const result = await safeAwaitNotify(async () => {
      throw new Error("fetch failed");
    }, log);
    expect(result).toEqual({ ok: false, error: "fetch failed" });
    expect(log).toHaveBeenCalledWith("notify error: fetch failed");
  });

  it("times out and returns notify_timeout without throwing", async () => {
    const log = vi.fn();
    const result = await safeAwaitNotify(
      (signal) =>
        new Promise<Response>((_resolve, reject) => {
          signal.addEventListener("abort", () => {
            const err = new Error("The operation was aborted");
            err.name = "AbortError";
            reject(err);
          });
        }),
      log,
      25,
    );
    expect(result).toEqual({ ok: false, error: "notify_timeout" });
    expect(log).toHaveBeenCalledWith("notify error: notify_timeout");
    expect(NOTIFY_TIMEOUT_MS).toBe(8000);
  });

  it("builds a POST notify init payload with optional signal", () => {
    const controller = new AbortController();
    const init = buildNotifyInit(
      { requestId: "req-1", action: "finance_pay" },
      { "Content-Type": "application/json", "x-kruispad-notify-secret": "secret" },
      controller.signal,
    );
    expect(init.method).toBe("POST");
    expect(init.signal).toBe(controller.signal);
    expect(init.body).toBe(JSON.stringify({ requestId: "req-1", action: "finance_pay" }));
  });
});

describe("MED-1 is_active recipient filtering", () => {
  const rows = [
    {
      id: "1",
      email: "active@example.com",
      full_name: "Active Admin",
      role: "admin",
      is_active: true,
    },
    {
      id: "2",
      email: "church@example.com",
      full_name: "Inactive Admin",
      role: "admin",
      is_active: false,
    },
    {
      id: "3",
      email: "finance@example.com",
      full_name: "Finance",
      role: "finance",
      is_active: true,
    },
  ];

  it("drops inactive profiles", () => {
    expect(filterActiveProfiles(rows).map((r) => r.id)).toEqual(["1", "3"]);
  });

  it("returns only active admins for notify", () => {
    expect(profilesByActiveRole(rows, "admin").map((r) => r.email)).toEqual([
      "active@example.com",
    ]);
  });
});

describe("MED-2 / MUST-FIX _role_of fail-closed", () => {
  it("maps FK / profile errors to forbidden", () => {
    expect(
      mapCreatePaymentRequestError(
        'insert or update on table "payment_requests" violates foreign key constraint "payment_requests_requestor_id_fkey"',
      ).message,
    ).toBe("forbidden");
    expect(mapCreatePaymentRequestError("forbidden").message).toBe("forbidden");
  });

  it("rejects missing or inactive creator profiles in the client guard", () => {
    expect(() => assertActiveCreatorProfile(null)).toThrow(/forbidden/);
    expect(() =>
      assertActiveCreatorProfile({ role: "requestor", is_active: false }),
    ).toThrow(/forbidden/);
    expect(() =>
      assertActiveCreatorProfile({ role: "finance", is_active: true }),
    ).toThrow(/forbidden/);
    expect(() =>
      assertActiveCreatorProfile({ role: "requestor", is_active: true }),
    ).not.toThrow();
  });

  it("resolveActiveRole raises forbidden for missing and deactivated profiles", () => {
    expect(() => resolveActiveRole(null)).toThrow(/forbidden/);
    expect(() => resolveActiveRole(undefined)).toThrow(/forbidden/);
    expect(() =>
      resolveActiveRole({ role: "finance", is_active: false }),
    ).toThrow(/forbidden/);
    expect(() => resolveActiveRole({ role: "", is_active: true })).toThrow(/forbidden/);
    expect(resolveActiveRole({ role: "approver_1", is_active: true })).toBe("approver_1");
  });

  it("documents why NULL from _role_of is unsafe for <> / not in guards", () => {
    expect(nullRoleSkipsInequalityGuard(null, "admin")).toBe(true);
    expect(nullRoleSkipsInequalityGuard("finance", "admin")).toBe(false);
    expect(nullRoleSkipsNotInGuard(null)).toBe(true);
    expect(nullRoleSkipsNotInGuard("requestor")).toBe(false);
  });

  it("migration makes _role_of raise forbidden (not return NULL)", () => {
    const sql = readFileSync(
      path.join(
        process.cwd(),
        "supabase/migrations/20261213140000_ct14_create_request_no_profile_forbidden.sql",
      ),
      "utf8",
    );
    expect(sql).toMatch(/create or replace function kruispad\._role_of/i);
    expect(sql).toMatch(/language plpgsql/i);
    expect(sql).toMatch(/raise exception 'forbidden'/i);
    expect(sql).toMatch(/is_active\s*=\s*true/i);
    // Must not be the fail-open SQL form that only SELECTs and returns NULL.
    expect(sql).not.toMatch(
      /create or replace function kruispad\._role_of[\s\S]*?language sql[\s\S]*?select role from kruispad\.profiles/i,
    );
  });
});

describe("L1 login error copy", () => {
  it("shows credentials error for wrong password — not invite copy", () => {
    expect(mapLoginErrorMessage("Invalid login credentials", "password")).toBe(
      "Incorrect email or password.",
    );
    expect(mapLoginErrorMessage("Invalid email or password", "password")).toBe(
      "Incorrect email or password.",
    );
  });

  it("keeps invite-only copy for magic-link missing users", () => {
    expect(mapLoginErrorMessage("Signups not allowed for otp", "magic")).toMatch(/No invite/);
    expect(mapLoginErrorMessage("User not found", "magic")).toMatch(/No invite/);
  });
});

describe("L3 action link terminal status", () => {
  const future = new Date(Date.now() + 60_000).toISOString();
  const past = new Date(Date.now() - 60_000).toISOString();

  it("marks usable links", () => {
    expect(
      resolveActionLinkStatus({
        usedAt: null,
        expiresAt: future,
        action: "finance_pay",
        requestStatus: "fully_approved",
      }),
    ).toBe("usable");
  });

  it("never says already-used for a never-used revoked sibling", () => {
    // Decline sibling invalidated after approve: used_at set, but status is not drafted.
    const status = resolveActionLinkStatus({
      usedAt: new Date().toISOString(),
      expiresAt: future,
      action: "approver_1_decline",
      requestStatus: "fully_approved",
    });
    expect(status).toBe("revoked");
    expect(actionLinkStatusCopy(status).title).not.toMatch(/already used/i);
    expect(actionLinkStatusCopy(status).body).toMatch(/never used/i);
  });

  it("labels a truly used Mark Paid link as used", () => {
    expect(
      resolveActionLinkStatus({
        usedAt: new Date().toISOString(),
        expiresAt: future,
        action: "finance_pay",
        requestStatus: "paid",
      }),
    ).toBe("used");
  });

  it("labels cancelled requests without claiming already used", () => {
    const status = resolveActionLinkStatus({
      usedAt: null,
      expiresAt: future,
      action: "approver_1_approve",
      requestStatus: "cancelled",
    });
    expect(status).toBe("cancelled");
    expect(actionLinkStatusCopy(status).title).not.toMatch(/already used/i);
  });

  it("labels expired usable-state links as expired", () => {
    expect(
      resolveActionLinkStatus({
        usedAt: null,
        expiresAt: past,
        action: "finance_pay",
        requestStatus: "fully_approved",
      }),
    ).toBe("expired");
  });

  it("helpers agree on applicability / consumption", () => {
    expect(actionStillApplicable("finance_pay", "fully_approved")).toBe(true);
    expect(actionStillApplicable("finance_pay", "paid")).toBe(false);
    expect(actionLooksConsumed("approver_1_decline", "drafted")).toBe(true);
    expect(actionLooksConsumed("approver_1_decline", "fully_approved")).toBe(false);
  });
});

describe("L5 POP multi-select validation", () => {
  it("rejects selecting more than the remaining POP slots before upload", () => {
    const result = validatePopSelection({
      selectedCount: 4,
      existingPopCount: 0,
      maxPop: MAX_POP_ATTACHMENTS,
    });
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.error).toMatch(/only 3 more|At most 3/i);
  });

  it("rejects when existing + selected exceeds the cap", () => {
    const result = validatePopSelection({
      selectedCount: 2,
      existingPopCount: 2,
    });
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.error).toMatch(/only 1 more/);
  });

  it("allows a selection that fits", () => {
    expect(
      validatePopSelection({
        selectedCount: 2,
        existingPopCount: 1,
      }),
    ).toEqual({ ok: true });
  });
});

describe("L6 formatFileSize", () => {
  it("formats tiny non-zero sizes as < 1 KB", () => {
    expect(formatFileSize(12)).toBe("< 1 KB");
    expect(formatFileSize(500)).toBe("< 1 KB");
  });

  it("formats whole kilobytes and megabytes", () => {
    expect(formatFileSize(2048)).toBe("2 KB");
    expect(formatFileSize(0)).toBe("0 KB");
    expect(formatFileSize(2 * 1024 * 1024)).toBe("2.0 MB");
  });
});
