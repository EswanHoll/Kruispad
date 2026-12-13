import { afterEach, describe, expect, it, vi } from "vitest";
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

function stubOnboardingMailEnv() {
  vi.stubEnv("SENDGRID_API_KEY__GEKKOTECH", "sg-test-key");
  vi.stubEnv("SENDGRID_FROM__KRUISPAD_NOREPLY", "noreply@example.com");
  vi.stubEnv("APP_BASE_URL__KRUISPAD", "https://app.kruispadhazeldean.co.za");
}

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
                  assigned_role: null,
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

  it("returns idempotent success when already approved (no re-provision)", async () => {
    const recordInvite = vi.fn();
    const deps: RegistrationDecisionDeps = {
      reviewerId: "admin-1",
      redirectTo: "https://app.kruispadhazeldean.co.za/set-password",
      appBaseUrl: "https://app.kruispadhazeldean.co.za",
      recordInvite,
      admin: {
        from: vi.fn(() => ({
          select: () => ({
            eq: () => ({
              maybeSingle: vi.fn().mockResolvedValue({
                data: {
                  id: "r1",
                  email: "done@example.com",
                  full_name: "Done",
                  note: "",
                  status: "approved",
                  assigned_role: "requestor",
                },
                error: null,
              }),
            }),
          }),
        })),
        auth: { admin: { createUser: vi.fn(), generateLink: vi.fn(), inviteUserByEmail: vi.fn() } },
      } as unknown as RegistrationDecisionDeps["admin"],
    };

    const result = await decideRegistrationRequest(deps, {
      id: "r1",
      action: "approve",
      role: "requestor",
    });
    expect(result).toMatchObject({
      ok: true,
      action: "approve",
      email: "done@example.com",
      emailSent: false,
      idempotent: true,
    });
    expect(recordInvite).not.toHaveBeenCalled();
  });

  afterEach(() => {
    vi.unstubAllEnvs();
  });

  it("rejects approve when SendGrid/base URL missing — zero claim/provision mutations", async () => {
    vi.stubEnv("SENDGRID_API_KEY__GEKKOTECH", "");
    vi.stubEnv("SENDGRID_FROM__KRUISPAD_NOREPLY", "");
    vi.stubEnv("APP_BASE_URL__KRUISPAD", "");

    const update = vi.fn();
    const createUser = vi.fn();
    const recordInvite = vi.fn();
    const deps: RegistrationDecisionDeps = {
      reviewerId: "admin-1",
      redirectTo: "https://app.kruispadhazeldean.co.za/set-password",
      appBaseUrl: "",
      recordInvite,
      admin: {
        from: vi.fn(() => ({
          select: () => ({
            eq: () => ({
              maybeSingle: vi.fn().mockResolvedValue({
                data: {
                  id: "r-mail",
                  email: "needmail@example.com",
                  full_name: "Need",
                  note: "",
                  status: "pending",
                  assigned_role: null,
                },
                error: null,
              }),
            }),
          }),
          update,
        })),
        auth: { admin: { createUser } },
      } as unknown as RegistrationDecisionDeps["admin"],
    };

    await expect(
      decideRegistrationRequest(deps, {
        id: "r-mail",
        action: "approve",
        role: "requestor",
      }),
    ).rejects.toThrow(/mail_not_configured|Email is not configured/);

    expect(update).not.toHaveBeenCalled();
    expect(createUser).not.toHaveBeenCalled();
    expect(recordInvite).not.toHaveBeenCalled();
  });

  it("approves a brand-new user via createUser + generateLink (no inviteUserByEmail)", async () => {
    stubOnboardingMailEnv();
    const createUser = vi.fn().mockResolvedValue({
      data: { user: { id: "u-new" } },
      error: null,
    });
    const generateLink = vi.fn().mockResolvedValue({
      data: {
        user: { id: "u-new" },
        properties: { action_link: "https://example.com/set#tok" },
      },
      error: null,
    });
    const updateUserById = vi.fn().mockResolvedValue({ data: {}, error: null });
    const inviteUserByEmail = vi.fn();
    const resetPasswordForEmail = vi.fn();
    const recordInvite = vi.fn().mockResolvedValue(undefined);
    const sendMail = vi.fn().mockResolvedValue(true);

    let selectCalls = 0;
    const from = vi.fn((table: string) => {
      if (table === "registration_requests") {
        return {
          select: () => ({
            eq: () => ({
              maybeSingle: vi.fn().mockImplementation(async () => {
                selectCalls += 1;
                return {
                  data: {
                    id: "r-new",
                    email: "fresh@example.com",
                    full_name: "Fresh",
                    note: "",
                    status: "pending",
                    assigned_role: null,
                  },
                  error: null,
                };
              }),
            }),
          }),
          update: () => ({
            eq: () => ({
              eq: () => ({
                select: () => ({
                  maybeSingle: vi.fn().mockResolvedValue({
                    data: {
                      id: "r-new",
                      email: "fresh@example.com",
                      full_name: "Fresh",
                      assigned_role: "requestor",
                    },
                    error: null,
                  }),
                }),
              }),
            }),
          }),
        };
      }
      if (table === "profiles") {
        return {
          select: () => ({
            eq: () => ({
              maybeSingle: vi.fn().mockResolvedValue({ data: null, error: null }),
            }),
          }),
          insert: vi.fn().mockResolvedValue({ error: null }),
        };
      }
      if (table === "invites") {
        return {
          update: () => ({
            eq: () => ({
              is: vi.fn().mockResolvedValue({ error: null }),
            }),
          }),
        };
      }
      return {};
    });

    const deps: RegistrationDecisionDeps = {
      reviewerId: "admin-1",
      redirectTo: "https://app.kruispadhazeldean.co.za/set-password",
      appBaseUrl: "https://app.kruispadhazeldean.co.za",
      recordInvite,
      sendMail,
      admin: {
        from,
        auth: {
          admin: {
            createUser,
            generateLink,
            inviteUserByEmail,
            updateUserById,
            getUserById: vi.fn().mockResolvedValue({ data: { user: { id: "u-new" } }, error: null }),
          },
          resetPasswordForEmail,
        },
      } as unknown as RegistrationDecisionDeps["admin"],
    };

    const result = await decideRegistrationRequest(deps, {
      id: "r-new",
      action: "approve",
      role: "requestor",
    });

    expect(createUser).toHaveBeenCalled();
    expect(generateLink).toHaveBeenCalled();
    expect(inviteUserByEmail).not.toHaveBeenCalled();
    expect(resetPasswordForEmail).not.toHaveBeenCalled();
    expect(recordInvite).toHaveBeenCalledWith("fresh@example.com", "Fresh", "requestor");
    expect(result).toMatchObject({
      ok: true,
      action: "approve",
      email: "fresh@example.com",
      mode: "invite",
      emailSent: true,
    });
    expect(selectCalls).toBeGreaterThanOrEqual(1);
  });

  it("approves when Auth user already exists (recovery path, no SMTP cooldown APIs)", async () => {
    stubOnboardingMailEnv();
    const createUser = vi.fn().mockResolvedValue({
      data: { user: null },
      error: { message: "User already registered" },
    });
    const generateLink = vi.fn().mockResolvedValue({
      data: {
        user: { id: "u-exist" },
        properties: { action_link: "https://example.com/set#tok" },
      },
      error: null,
    });
    const updateUserById = vi.fn().mockResolvedValue({ data: {}, error: null });
    const inviteUserByEmail = vi.fn();
    const resetPasswordForEmail = vi.fn();
    const recordInvite = vi.fn().mockResolvedValue(undefined);
    const sendMail = vi.fn().mockResolvedValue(true);
    const profileUpdateEq = vi.fn().mockResolvedValue({ error: null });

    const from = vi.fn((table: string) => {
      if (table === "registration_requests") {
        return {
          select: () => ({
            eq: () => ({
              maybeSingle: vi.fn().mockResolvedValue({
                data: {
                  id: "r-exist",
                  email: "exist@example.com",
                  full_name: "Exist",
                  note: "",
                  status: "pending",
                  assigned_role: null,
                },
                error: null,
              }),
            }),
          }),
          update: () => ({
            eq: () => ({
              eq: () => ({
                select: () => ({
                  maybeSingle: vi.fn().mockResolvedValue({
                    data: {
                      id: "r-exist",
                      email: "exist@example.com",
                      full_name: "Exist",
                      assigned_role: "finance",
                    },
                    error: null,
                  }),
                }),
              }),
            }),
          }),
        };
      }
      if (table === "profiles") {
        return {
          select: () => ({
            eq: () => ({
              maybeSingle: vi.fn().mockResolvedValue({
                data: {
                  id: "u-exist",
                  email: "exist@example.com",
                  full_name: "Exist",
                  role: "requestor",
                  is_active: true,
                },
                error: null,
              }),
            }),
          }),
          update: () => ({ eq: profileUpdateEq }),
        };
      }
      if (table === "invites") {
        return {
          update: () => ({
            eq: () => ({
              is: vi.fn().mockResolvedValue({ error: null }),
            }),
          }),
        };
      }
      return {};
    });

    const deps: RegistrationDecisionDeps = {
      reviewerId: "admin-1",
      redirectTo: "https://app.kruispadhazeldean.co.za/set-password",
      appBaseUrl: "https://app.kruispadhazeldean.co.za",
      recordInvite,
      sendMail,
      admin: {
        from,
        auth: {
          admin: {
            createUser,
            generateLink,
            inviteUserByEmail,
            updateUserById,
            getUserById: vi.fn().mockResolvedValue({
              data: { user: { id: "u-exist", banned_until: null } },
              error: null,
            }),
          },
          resetPasswordForEmail,
        },
      } as unknown as RegistrationDecisionDeps["admin"],
    };

    const result = await decideRegistrationRequest(deps, {
      id: "r-exist",
      action: "approve",
      role: "finance",
    });

    expect(result).toMatchObject({
      ok: true,
      action: "approve",
      mode: "recovery",
      email: "exist@example.com",
      emailSent: true,
    });
    expect(inviteUserByEmail).not.toHaveBeenCalled();
    expect(resetPasswordForEmail).not.toHaveBeenCalled();
    expect(profileUpdateEq).toHaveBeenCalled();
    expect(updateUserById).toHaveBeenCalledWith("u-exist", { ban_duration: "none" });
  });

  it("rolls back registration + profile + invite + Auth when SendGrid fails after claim", async () => {
    stubOnboardingMailEnv();
    const createUser = vi.fn().mockResolvedValue({
      data: { user: { id: "u-roll" } },
      error: null,
    });
    const generateLink = vi.fn().mockResolvedValue({
      data: {
        user: { id: "u-roll" },
        properties: { action_link: "https://example.com/set#tok" },
      },
      error: null,
    });
    const deleteUser = vi.fn().mockResolvedValue({ data: {}, error: null });
    const updateUserById = vi.fn().mockResolvedValue({ data: {}, error: null });
    const recordInvite = vi.fn().mockResolvedValue(undefined);
    const sendMail = vi.fn().mockResolvedValue(false);

    const registrationRollback = vi.fn().mockResolvedValue({ error: null });
    const profileDelete = vi.fn().mockResolvedValue({ error: null });
    const inviteDelete = vi.fn().mockResolvedValue({ error: null });
    const profileInsert = vi.fn().mockResolvedValue({ error: null });

    const from = vi.fn((table: string) => {
      if (table === "registration_requests") {
        return {
          select: () => ({
            eq: () => ({
              maybeSingle: vi.fn().mockResolvedValue({
                data: {
                  id: "r-roll",
                  email: "roll@example.com",
                  full_name: "Roll",
                  note: "",
                  status: "pending",
                  assigned_role: null,
                },
                error: null,
              }),
            }),
          }),
          update: () => ({
            eq: () => ({
              eq: () => ({
                select: () => ({
                  maybeSingle: vi.fn().mockResolvedValue({
                    data: {
                      id: "r-roll",
                      email: "roll@example.com",
                      full_name: "Roll",
                      assigned_role: "requestor",
                    },
                    error: null,
                  }),
                }),
                // rollback path: .eq(id).eq(status).eq(reviewed_at)
                eq: registrationRollback,
              }),
            }),
          }),
        };
      }
      if (table === "profiles") {
        return {
          select: () => ({
            eq: () => ({
              maybeSingle: vi.fn().mockResolvedValue({ data: null, error: null }),
            }),
          }),
          insert: profileInsert,
          delete: () => ({
            eq: (...args: unknown[]) => {
              profileDelete(...args);
              return Promise.resolve({ error: null });
            },
          }),
        };
      }
      if (table === "invites") {
        return {
          update: () => ({
            eq: () => ({
              is: vi.fn().mockResolvedValue({ error: null }),
            }),
          }),
          delete: () => ({
            eq: (...args: unknown[]) => {
              inviteDelete(...args);
              return Promise.resolve({ error: null });
            },
          }),
        };
      }
      return {};
    });

    const deps: RegistrationDecisionDeps = {
      reviewerId: "admin-1",
      redirectTo: "https://app.kruispadhazeldean.co.za/set-password",
      appBaseUrl: "https://app.kruispadhazeldean.co.za",
      recordInvite,
      sendMail,
      admin: {
        from,
        auth: {
          admin: {
            createUser,
            generateLink,
            deleteUser,
            updateUserById,
            getUserById: vi.fn().mockResolvedValue({
              data: { user: { id: "u-roll" } },
              error: null,
            }),
            inviteUserByEmail: vi.fn(),
          },
        },
      } as unknown as RegistrationDecisionDeps["admin"],
    };

    await expect(
      decideRegistrationRequest(deps, {
        id: "r-roll",
        action: "approve",
        role: "requestor",
      }),
    ).rejects.toThrow(/mail_send_failed|Failed to send/);

    expect(profileInsert).toHaveBeenCalled();
    expect(profileDelete).toHaveBeenCalled();
    expect(deleteUser).toHaveBeenCalledWith("u-roll");
    expect(inviteDelete).toHaveBeenCalled();
    expect(registrationRollback).toHaveBeenCalled();
  });
});
