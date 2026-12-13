import { afterEach, describe, expect, it, vi } from "vitest";
import {
  AUTH_EMAIL_RATE_LIMIT_MESSAGE,
  assertOnboardingMailReady,
  friendlyProvisionError,
  isAlreadyRegisteredError,
  isAuthEmailRateLimitError,
  normalizeInviteEmail,
  parseInviteBody,
  provisionInvitedAccount,
  requireAppBaseUrl,
  type InviteDeps,
} from "../api/admin/inviteLogic";
import { MIN_PASSWORD_LENGTH, validatePassword } from "../src/lib/password";
import { API } from "../src/lib/paths";

describe("invite helpers", () => {
  it("normalizes email", () => {
    expect(normalizeInviteEmail("  Admin@Example.COM ")).toBe("admin@example.com");
  });

  it("parses invite body and defaults role/name", () => {
    expect(parseInviteBody({ email: "person@example.com" })).toEqual({
      email: "person@example.com",
      fullName: "person",
      role: "requestor",
    });
    expect(parseInviteBody({ email: "a@b.co", fullName: "Ann", role: "finance" })).toEqual({
      email: "a@b.co",
      fullName: "Ann",
      role: "finance",
    });
  });

  it("rejects invalid email and role", () => {
    expect(() => parseInviteBody({ email: "nope" })).toThrow("invalid_email");
    expect(() => parseInviteBody({ email: "a@b.co", role: "superuser" })).toThrow("invalid_role");
  });

  it("detects already-registered Auth errors", () => {
    expect(isAlreadyRegisteredError("User already registered")).toBe(true);
    expect(isAlreadyRegisteredError("email_exists")).toBe(true);
    expect(isAlreadyRegisteredError("rate limited")).toBe(false);
  });

  it("maps Supabase Auth email cooldown to a friendly message", () => {
    expect(
      isAuthEmailRateLimitError(
        "For security purposes, you can only request this after 59 seconds.",
      ),
    ).toBe(true);
    expect(
      friendlyProvisionError("For security purposes, you can only request this after 59 seconds."),
    ).toBe(AUTH_EMAIL_RATE_LIMIT_MESSAGE);
    expect(friendlyProvisionError("smtp_not_configured")).toBe("smtp_not_configured");
  });
});

describe("onboarding mail readiness", () => {
  afterEach(() => {
    vi.unstubAllEnvs();
  });

  it("requires SendGrid key, from, and app base URL (no localhost invent)", () => {
    vi.stubEnv("SENDGRID_API_KEY__GEKKOTECH", "");
    vi.stubEnv("SENDGRID_FROM__KRUISPAD_NOREPLY", "");
    vi.stubEnv("APP_BASE_URL__KRUISPAD", "");
    expect(() => assertOnboardingMailReady()).toThrow("mail_not_configured");

    vi.stubEnv("SENDGRID_API_KEY__GEKKOTECH", "sg");
    vi.stubEnv("SENDGRID_FROM__KRUISPAD_NOREPLY", "from@example.com");
    expect(() => assertOnboardingMailReady()).toThrow("app_base_url_missing");
    expect(() => requireAppBaseUrl()).toThrow("app_base_url_missing");

    vi.stubEnv("APP_BASE_URL__KRUISPAD", "https://app.kruispadhazeldean.co.za");
    expect(() => assertOnboardingMailReady()).not.toThrow();
    expect(requireAppBaseUrl()).toBe("https://app.kruispadhazeldean.co.za");
  });
});

describe("password rules", () => {
  it(`requires at least ${MIN_PASSWORD_LENGTH} characters`, () => {
    expect(validatePassword("short")).toMatch(/at least/);
    expect(validatePassword("abcdefghij")).toBeNull();
  });
});

describe("API paths", () => {
  it("exposes admin invite under /api/admin/invite", () => {
    expect(API.invite).toBe("/api/admin/invite");
  });
});

function mockAdminFrom(handlers: {
  profilesSelect?: unknown;
  profilesInsert?: { error: null | { message: string } };
  profilesUpdate?: { error: null | { message: string } };
}) {
  return vi.fn((table: string) => {
    if (table === "profiles") {
      return {
        select: () => ({
          eq: () => ({
            maybeSingle: vi.fn().mockResolvedValue({
              data: handlers.profilesSelect ?? null,
              error: null,
            }),
          }),
        }),
        insert: vi.fn().mockResolvedValue(handlers.profilesInsert ?? { error: null }),
        update: () => ({
          eq: vi.fn().mockResolvedValue(handlers.profilesUpdate ?? { error: null }),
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
          eq: vi.fn().mockResolvedValue({ error: null }),
        }),
      };
    }
    return {};
  });
}

describe("provisionInvitedAccount", () => {
  it("creates a new Auth user and sends SendGrid via generateLink (no inviteUserByEmail)", async () => {
    const recordInvite = vi.fn().mockResolvedValue(undefined);
    const createUser = vi.fn().mockResolvedValue({
      data: { user: { id: "u-new" } },
      error: null,
    });
    const generateLink = vi.fn().mockResolvedValue({
      data: {
        user: { id: "u-new" },
        properties: { action_link: "https://example.com/set-password#token=abc" },
      },
      error: null,
    });
    const updateUserById = vi.fn().mockResolvedValue({ data: {}, error: null });
    const inviteUserByEmail = vi.fn();
    const resetPasswordForEmail = vi.fn();
    const sendMail = vi.fn().mockResolvedValue(true);

    const deps: InviteDeps = {
      recordInvite,
      redirectTo: "https://app.kruispadhazeldean.co.za/set-password",
      sendMail,
      skipMailReadyAssert: true,
      admin: {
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
        from: mockAdminFrom({ profilesSelect: null }),
      } as unknown as InviteDeps["admin"],
    };

    const result = await provisionInvitedAccount(deps, {
      email: "new@example.com",
      fullName: "New User",
      role: "requestor",
    });

    expect(recordInvite).toHaveBeenCalledWith("new@example.com", "New User", "requestor");
    expect(createUser).toHaveBeenCalledWith({
      email: "new@example.com",
      email_confirm: true,
      user_metadata: { full_name: "New User" },
    });
    expect(generateLink).toHaveBeenCalledWith({
      type: "recovery",
      email: "new@example.com",
      options: { redirectTo: "https://app.kruispadhazeldean.co.za/set-password" },
    });
    expect(inviteUserByEmail).not.toHaveBeenCalled();
    expect(resetPasswordForEmail).not.toHaveBeenCalled();
    expect(updateUserById).toHaveBeenCalledWith("u-new", { ban_duration: "none" });
    expect(sendMail).toHaveBeenCalledWith(
      expect.objectContaining({
        to: "new@example.com",
        subject: expect.stringContaining("invited"),
      }),
    );
    expect(result).toMatchObject({
      ok: true,
      email: "new@example.com",
      role: "requestor",
      mode: "invite",
      emailSent: true,
      userId: "u-new",
      createdAuthUser: true,
      profileExisted: false,
    });
  });

  it("reuses existing Auth user, activates profile, lifts ban, SendGrid recovery", async () => {
    const recordInvite = vi.fn().mockResolvedValue(undefined);
    const createUser = vi
      .fn()
      .mockResolvedValue({ data: { user: null }, error: { message: "User already registered" } });
    const generateLink = vi.fn().mockResolvedValue({
      data: {
        user: { id: "existing-user" },
        properties: { action_link: "https://example.com/set-password#token=xyz" },
      },
      error: null,
    });
    const updateUserById = vi.fn().mockResolvedValue({ data: {}, error: null });
    const inviteUserByEmail = vi.fn();
    const resetPasswordForEmail = vi.fn();
    const sendMail = vi.fn().mockResolvedValue(true);
    const updateEq = vi.fn().mockResolvedValue({ error: null });

    const from = vi.fn((table: string) => {
      if (table === "profiles") {
        return {
          select: () => ({
            eq: () => ({
              maybeSingle: vi.fn().mockResolvedValue({
                data: {
                  id: "existing-user",
                  email: "old@example.com",
                  full_name: "Old User",
                  role: "requestor",
                  is_active: true,
                },
                error: null,
              }),
            }),
          }),
          update: () => ({ eq: updateEq }),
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

    const deps: InviteDeps = {
      recordInvite,
      redirectTo: "https://app.kruispadhazeldean.co.za/set-password",
      sendMail,
      skipMailReadyAssert: true,
      admin: {
        auth: {
          admin: {
            createUser,
            generateLink,
            inviteUserByEmail,
            updateUserById,
            getUserById: vi.fn().mockResolvedValue({
              data: { user: { id: "existing-user", banned_until: null } },
              error: null,
            }),
          },
          resetPasswordForEmail,
        },
        from,
      } as unknown as InviteDeps["admin"],
    };

    const result = await provisionInvitedAccount(deps, {
      email: "old@example.com",
      fullName: "Old User",
      role: "finance",
    });

    expect(generateLink).toHaveBeenCalled();
    expect(updateEq).toHaveBeenCalledWith("id", "existing-user");
    expect(updateUserById).toHaveBeenCalledWith("existing-user", { ban_duration: "none" });
    expect(inviteUserByEmail).not.toHaveBeenCalled();
    expect(resetPasswordForEmail).not.toHaveBeenCalled();
    expect(result.mode).toBe("recovery");
    expect(result.emailSent).toBe(true);
    expect(result.createdAuthUser).toBe(false);
    expect(result.profileExisted).toBe(true);
  });

  it("fails when SendGrid returns false (does not silently succeed)", async () => {
    const deps: InviteDeps = {
      recordInvite: vi.fn().mockResolvedValue(undefined),
      redirectTo: "https://app.kruispadhazeldean.co.za/set-password",
      sendMail: vi.fn().mockResolvedValue(false),
      skipMailReadyAssert: true,
      admin: {
        auth: {
          admin: {
            createUser: vi.fn().mockResolvedValue({
              data: { user: { id: "u1" } },
              error: null,
            }),
            generateLink: vi.fn().mockResolvedValue({
              data: {
                user: { id: "u1" },
                properties: { action_link: "https://example.com/x" },
              },
              error: null,
            }),
            updateUserById: vi.fn().mockResolvedValue({ data: {}, error: null }),
            getUserById: vi.fn().mockResolvedValue({ data: { user: { id: "u1" } }, error: null }),
            inviteUserByEmail: vi.fn(),
          },
          resetPasswordForEmail: vi.fn(),
        },
        from: mockAdminFrom({ profilesSelect: null }),
      } as unknown as InviteDeps["admin"],
    };

    await expect(
      provisionInvitedAccount(deps, {
        email: "x@example.com",
        fullName: "X",
        role: "admin",
      }),
    ).rejects.toThrow("mail_send_failed");
  });

  it("surfaces non-duplicate createUser errors (friendly rate-limit mapping)", async () => {
    const deps: InviteDeps = {
      recordInvite: vi.fn().mockResolvedValue(undefined),
      redirectTo: "https://app.kruispadhazeldean.co.za/set-password",
      skipMailReadyAssert: true,
      admin: {
        auth: {
          admin: {
            createUser: vi.fn().mockResolvedValue({
              data: { user: null },
              error: {
                message: "For security purposes, you can only request this after 59 seconds.",
              },
            }),
            inviteUserByEmail: vi.fn(),
          },
          resetPasswordForEmail: vi.fn(),
        },
      } as unknown as InviteDeps["admin"],
    };

    await expect(
      provisionInvitedAccount(deps, {
        email: "x@example.com",
        fullName: "X",
        role: "admin",
      }),
    ).rejects.toThrow(AUTH_EMAIL_RATE_LIMIT_MESSAGE);
  });
});
