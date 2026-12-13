import { describe, expect, it, vi } from "vitest";
import {
  assertRegisterRateLimit,
  assertRegisterThrottles,
  normalizeRegisterEmail,
  parseRegisterBody,
  resetRegisterRateLimits,
  submitRegistrationRequest,
  type RegisterDeps,
} from "../api/registerLogic";
import {
  parseRegistrationDecisionBody,
  decideRegistrationRequest,
  type RegistrationDecisionDeps,
} from "../api/admin/registrationLogic";
import { API } from "../src/lib/paths";
import { APP_ROLES } from "../api/admin/inviteLogic";

describe("register helpers", () => {
  it("normalizes email", () => {
    expect(normalizeRegisterEmail("  Person@Example.COM ")).toBe("person@example.com");
  });

  it("parses register body", () => {
    expect(
      parseRegisterBody({
        email: "a@b.co",
        fullName: "Ann",
        note: "Worship",
      }),
    ).toEqual({
      email: "a@b.co",
      fullName: "Ann",
      note: "Worship",
    });
  });

  it("rejects invalid email and name", () => {
    expect(() => parseRegisterBody({ email: "nope", fullName: "Ann" })).toThrow("invalid_email");
    expect(() => parseRegisterBody({ email: "a@b.co", fullName: "A" })).toThrow("invalid_full_name");
  });

  it("rate-limits repeated keys", () => {
    const key = `test-${Math.random()}`;
    for (let i = 0; i < 5; i += 1) assertRegisterRateLimit(key);
    expect(() => assertRegisterRateLimit(key)).toThrow("rate_limited");
  });

  it("throttles per-IP and per-email independently (CT-8)", () => {
    resetRegisterRateLimits();
    const ip = `ip-${Math.random()}`;
    for (let i = 0; i < 5; i += 1) {
      assertRegisterThrottles({ ip, email: `user${i}@example.com` });
    }
    expect(() => assertRegisterThrottles({ ip, email: "other@example.com" })).toThrow("rate_limited");

    resetRegisterRateLimits();
    const email = `shared-${Math.random()}@example.com`;
    for (let i = 0; i < 5; i += 1) {
      assertRegisterThrottles({ ip: `host-${i}`, email });
    }
    expect(() => assertRegisterThrottles({ ip: "fresh-host", email })).toThrow("rate_limited");
  });
});

describe("API paths", () => {
  it("exposes register and admin registrations endpoints", () => {
    expect(API.register).toBe("/api/register");
    expect(API.registrations).toBe("/api/admin/registrations");
  });

  it("includes active roles only (viewer retired)", () => {
    expect(APP_ROLES).not.toContain("viewer");
    expect(APP_ROLES).toContain("requestor");
    expect(APP_ROLES).toContain("approver_1");
    expect(APP_ROLES).toContain("approver_2");
    expect(APP_ROLES).toContain("finance");
    expect(APP_ROLES).toContain("admin");
    expect(APP_ROLES).not.toContain("initiator");
    expect(APP_ROLES).not.toContain("approver_fred");
  });
});

describe("submitRegistrationRequest", () => {
  it("returns already_active when a profile exists", async () => {
    const deps: RegisterDeps = {
      appBaseUrl: "https://app.kruispadhazeldean.co.za",
      clientIp: `unit-${Math.random()}`,
      admin: {
        from: vi.fn((table: string) => {
          if (table === "profiles") {
            return {
              select: () => ({
                eq: () => ({ maybeSingle: vi.fn().mockResolvedValue({ data: { id: "p1" } }) }),
              }),
            };
          }
          return {};
        }),
      } as unknown as RegisterDeps["admin"],
    };

    const result = await submitRegistrationRequest(deps, {
      email: "exists@example.com",
      fullName: "Exists",
      note: "",
    });
    expect(result).toEqual({ ok: true, status: "already_active" });
  });

  it("inserts a pending request when email is new (zero access until admin approves)", async () => {
    const insert = vi.fn().mockResolvedValue({ error: null });
    const maybeSingleNull = vi.fn().mockResolvedValue({ data: null, error: null });
    const deps: RegisterDeps = {
      appBaseUrl: "https://app.kruispadhazeldean.co.za",
      clientIp: `unit-${Math.random()}`,
      admin: {
        from: vi.fn((table: string) => {
          if (table === "profiles" || table === "invites") {
            return {
              select: () => ({
                eq: () => ({
                  maybeSingle: maybeSingleNull,
                  is: () => ({ maybeSingle: maybeSingleNull }),
                }),
              }),
            };
          }
          if (table === "registration_requests") {
            return {
              select: () => ({
                eq: () => ({
                  eq: () => ({ maybeSingle: maybeSingleNull }),
                }),
              }),
              insert,
            };
          }
          return {
            select: () => ({
              eq: () => ({ maybeSingle: maybeSingleNull }),
            }),
          };
        }),
      } as unknown as RegisterDeps["admin"],
    };

    const result = await submitRegistrationRequest(deps, {
      email: "new@example.com",
      fullName: "New Person",
      note: "Choir",
    });

    expect(insert).toHaveBeenCalledWith({
      email: "new@example.com",
      full_name: "New Person",
      note: "Choir",
      status: "pending",
      requested_role: "requestor",
    });
    expect(result).toEqual({ ok: true, status: "pending" });
  });
});

describe("registration decisions", () => {
  it("parses approve body and defaults role to requestor", () => {
    expect(parseRegistrationDecisionBody({ id: "r1", action: "approve" })).toEqual({
      id: "r1",
      action: "approve",
      role: "requestor",
    });
  });

  it("rejects invalid action/role including retired viewer", () => {
    expect(() => parseRegistrationDecisionBody({ id: "r1", action: "maybe" })).toThrow(
      "invalid_action",
    );
    expect(() =>
      parseRegistrationDecisionBody({ id: "r1", action: "approve", role: "superuser" }),
    ).toThrow("invalid_role");
    expect(() =>
      parseRegistrationDecisionBody({ id: "r1", action: "approve", role: "viewer" }),
    ).toThrow("invalid_role");
  });

  it("declines a pending request", async () => {
    const updateEq = vi.fn().mockReturnValue({
      eq: vi.fn().mockResolvedValue({ error: null }),
    });
    const deps: RegistrationDecisionDeps = {
      reviewerId: "admin-1",
      redirectTo: "https://app.kruispadhazeldean.co.za/set-password",
      appBaseUrl: "https://app.kruispadhazeldean.co.za",
      recordInvite: vi.fn(),
      admin: {
        from: vi.fn(() => ({
          select: () => ({
            eq: () => ({
              maybeSingle: vi.fn().mockResolvedValue({
                data: {
                  id: "r1",
                  email: "wait@example.com",
                  full_name: "Wait",
                  note: "",
                  status: "pending",
                },
                error: null,
              }),
            }),
          }),
          update: () => ({ eq: updateEq }),
        })),
      } as unknown as RegistrationDecisionDeps["admin"],
    };

    const result = await decideRegistrationRequest(deps, {
      id: "r1",
      action: "decline",
      role: "requestor",
    });
    expect(result).toEqual({ ok: true, action: "decline", email: "wait@example.com" });
    expect(deps.recordInvite).not.toHaveBeenCalled();
  });
});
