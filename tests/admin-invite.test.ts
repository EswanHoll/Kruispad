import { describe, expect, it, vi } from "vitest";
import {
  isAlreadyRegisteredError,
  normalizeInviteEmail,
  parseInviteBody,
  provisionInvitedAccount,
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

describe("provisionInvitedAccount", () => {
  it("invites a new Auth user after recording the invite", async () => {
    const recordInvite = vi.fn().mockResolvedValue(undefined);
    const inviteUserByEmail = vi.fn().mockResolvedValue({ data: { user: { id: "u1" } }, error: null });
    const deps: InviteDeps = {
      recordInvite,
      redirectTo: "https://app.kruispadhazeldean.co.za/set-password",
      admin: {
        auth: {
          admin: { inviteUserByEmail },
          resetPasswordForEmail: vi.fn(),
        },
      } as unknown as InviteDeps["admin"],
    };

    const result = await provisionInvitedAccount(deps, {
      email: "new@example.com",
      fullName: "New User",
      role: "requestor",
    });

    expect(recordInvite).toHaveBeenCalledWith("new@example.com", "New User", "requestor");
    expect(inviteUserByEmail).toHaveBeenCalledWith("new@example.com", {
      redirectTo: "https://app.kruispadhazeldean.co.za/set-password",
      data: { full_name: "New User" },
    });
    expect(result).toEqual({
      ok: true,
      email: "new@example.com",
      role: "requestor",
      mode: "invite",
      emailSent: true,
    });
  });

  it("falls back to recovery + profile ensure when Auth user already exists", async () => {
    const recordInvite = vi.fn().mockResolvedValue(undefined);
    const inviteUserByEmail = vi
      .fn()
      .mockResolvedValue({ data: null, error: { message: "User already registered" } });
    const generateLink = vi.fn().mockResolvedValue({
      data: { user: { id: "existing-user" } },
      error: null,
    });
    const resetPasswordForEmail = vi.fn().mockResolvedValue({ data: {}, error: null });
    const maybeSingle = vi.fn().mockResolvedValue({ data: null, error: null });
    const insert = vi.fn().mockResolvedValue({ error: null });
    const updateEq = vi.fn().mockReturnValue({ is: vi.fn().mockResolvedValue({ error: null }) });
    const update = vi.fn().mockReturnValue({ eq: updateEq });

    const from = vi.fn((table: string) => {
      if (table === "profiles") {
        return {
          select: () => ({
            eq: () => ({ maybeSingle }),
          }),
          insert,
        };
      }
      return { update };
    });

    const deps: InviteDeps = {
      recordInvite,
      redirectTo: "https://app.kruispadhazeldean.co.za/set-password",
      admin: {
        auth: {
          admin: { inviteUserByEmail, generateLink },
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
    expect(insert).toHaveBeenCalledWith({
      id: "existing-user",
      email: "old@example.com",
      full_name: "Old User",
      role: "finance",
      is_active: true,
    });
    expect(resetPasswordForEmail).toHaveBeenCalledWith("old@example.com", {
      redirectTo: "https://app.kruispadhazeldean.co.za/set-password",
    });
    expect(result.mode).toBe("recovery");
    expect(result.emailSent).toBe(true);
  });

  it("surfaces non-duplicate invite errors", async () => {
    const deps: InviteDeps = {
      recordInvite: vi.fn().mockResolvedValue(undefined),
      redirectTo: "https://app.kruispadhazeldean.co.za/set-password",
      admin: {
        auth: {
          admin: {
            inviteUserByEmail: vi
              .fn()
              .mockResolvedValue({ data: null, error: { message: "smtp_not_configured" } }),
          },
        },
      } as unknown as InviteDeps["admin"],
    };

    await expect(
      provisionInvitedAccount(deps, {
        email: "x@example.com",
        fullName: "X",
        role: "admin",
      }),
    ).rejects.toThrow("smtp_not_configured");
  });
});
