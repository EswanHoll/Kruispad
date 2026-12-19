import { afterEach, describe, expect, it, vi } from "vitest";
import {
  friendlyUpdateUserError,
  isDuplicateEmailError,
  isMissingAdminActionsTable,
  parseUpdateUserBody,
  updateUserDetails,
  type UpdateUserDeps,
} from "../api/admin/updateUserLogic";
import { API } from "../src/lib/paths";

describe("update-user helpers", () => {
  it("exposes update-user API path", () => {
    expect(API.updateUser).toBe("/api/admin/update-user");
  });

  it("parses a valid body", () => {
    expect(
      parseUpdateUserBody({
        userId: " u1 ",
        fullName: "  Michael  ",
        email: "  Michael@Example.com ",
        role: "approver_1",
        isActive: true,
      }),
    ).toEqual({
      userId: "u1",
      fullName: "Michael",
      email: "michael@example.com",
      role: "approver_1",
      isActive: true,
    });
  });

  it("rejects empty full name, bad email, role, status, and user id", () => {
    expect(() =>
      parseUpdateUserBody({
        userId: "u1",
        fullName: "  ",
        email: "a@b.co",
        role: "requestor",
        isActive: true,
      }),
    ).toThrow("full_name_required");
    expect(() =>
      parseUpdateUserBody({
        userId: "u1",
        fullName: "Name",
        email: "not-an-email",
        role: "requestor",
        isActive: true,
      }),
    ).toThrow("invalid_email");
    expect(() =>
      parseUpdateUserBody({
        userId: "u1",
        fullName: "Name",
        email: "a@b.co",
        role: "viewer",
        isActive: true,
      }),
    ).toThrow("invalid_role");
    expect(() =>
      parseUpdateUserBody({
        userId: "u1",
        fullName: "Name",
        email: "a@b.co",
        role: "requestor",
        isActive: "yes",
      }),
    ).toThrow("invalid_status");
    expect(() =>
      parseUpdateUserBody({
        userId: "",
        fullName: "Name",
        email: "a@b.co",
        role: "requestor",
        isActive: true,
      }),
    ).toThrow("invalid_user_id");
  });

  it("detects duplicate-email Auth errors", () => {
    expect(isDuplicateEmailError("A user with this email address has already been registered")).toBe(
      true,
    );
    expect(isDuplicateEmailError("duplicate key value")).toBe(true);
    expect(isDuplicateEmailError("network timeout")).toBe(false);
  });

  it("maps errors to plain English for the UI", () => {
    expect(friendlyUpdateUserError("cannot_lock_out_self", 400)).toMatch(/cannot deactivate yourself/i);
    expect(friendlyUpdateUserError("email_already_in_use", 409)).toMatch(/already in use/i);
    expect(friendlyUpdateUserError("full_name_required", 400)).toMatch(/Full name is required/i);
  });

  it("missing-table guard accepts only 42P01 or 'does not exist' (never CHECK noise)", () => {
    expect(isMissingAdminActionsTable({ code: "42P01", message: "relation does not exist" })).toBe(
      true,
    );
    expect(
      isMissingAdminActionsTable({
        code: null,
        message: 'relation "kruispad.admin_actions" does not exist',
      }),
    ).toBe(true);
    expect(
      isMissingAdminActionsTable({
        code: "23514",
        message:
          'new row for relation "kruispad.admin_actions" violates check constraint "admin_actions_action_check"',
      }),
    ).toBe(false);
  });
});

function buildUpdateDeps(opts: {
  actorId?: string;
  profile: {
    id: string;
    email: string;
    full_name: string;
    role: string;
    is_active: boolean;
    created_at?: string;
    updated_at?: string;
  } | null;
  otherActiveAdmins?: number;
  exclusiveHolders?: Array<{ id: string; email: string; role: string }>;
  emailCollisionId?: string | null;
  authError?: { message: string } | null;
  profileUpdateError?: { message: string } | null;
  adminActionError?: { code?: string; message: string } | null;
}): {
  deps: UpdateUserDeps;
  spies: {
    updateUserById: ReturnType<typeof vi.fn>;
    profileUpdate: ReturnType<typeof vi.fn>;
    adminActionInsert: ReturnType<typeof vi.fn>;
    emailLookup: ReturnType<typeof vi.fn>;
  };
} {
  const updateUserById = vi.fn().mockResolvedValue({
    data: {},
    error: opts.authError ?? null,
  });
  const profileUpdate = vi.fn();
  const adminActionInsert = vi.fn().mockResolvedValue({
    error: opts.adminActionError ?? null,
  });
  const emailLookup = vi.fn();

  const from = vi.fn((table: string) => {
    if (table === "profiles") {
      return {
        select: (_cols: string, maybeOpts?: { count?: string; head?: boolean }) => {
          if (maybeOpts?.count === "exact") {
            return {
              eq: () => ({
                eq: () => ({
                  neq: vi.fn().mockResolvedValue({
                    count: opts.otherActiveAdmins ?? 1,
                    error: null,
                  }),
                }),
              }),
            };
          }
          // Branch by chain: .eq().maybeSingle() (load by id) vs .ilike().neq().maybeSingle()
          // vs exclusive .eq().eq().neq()
          return {
            eq: (col: string) => {
              if (col === "id") {
                return {
                  maybeSingle: vi.fn().mockResolvedValue({
                    data: opts.profile
                      ? {
                          created_at: "2026-01-01T00:00:00Z",
                          updated_at: "2026-01-01T00:00:00Z",
                          ...opts.profile,
                        }
                      : null,
                    error: null,
                  }),
                };
              }
              // exclusive holders: .eq('role').eq('is_active').neq('id')
              return {
                eq: () => ({
                  neq: vi.fn().mockResolvedValue({
                    data: opts.exclusiveHolders ?? [],
                    error: null,
                  }),
                }),
              };
            },
            ilike: (_col: string, email: string) => {
              emailLookup(email);
              return {
                neq: () => ({
                  maybeSingle: vi.fn().mockResolvedValue({
                    data: opts.emailCollisionId ? { id: opts.emailCollisionId } : null,
                    error: null,
                  }),
                }),
              };
            },
          };
        },
        update: (patch: Record<string, unknown>) => {
          profileUpdate(patch);
          return {
            eq: (_col: string, id: string) => {
              const isExclusiveRestoreOrDemote =
                opts.exclusiveHolders?.some((h) => h.id === id) ||
                (typeof patch.role === "string" &&
                  opts.exclusiveHolders?.some((h) => h.role === patch.role && h.id === id));
              // Demote / restore exclusive holders: no .select()
              if (opts.exclusiveHolders?.some((h) => h.id === id)) {
                return Promise.resolve({ error: null });
              }
              void isExclusiveRestoreOrDemote;
              return {
                select: () => ({
                  maybeSingle: vi.fn().mockResolvedValue({
                    data: opts.profileUpdateError
                      ? null
                      : {
                          id: opts.profile!.id,
                          email: (patch.email as string) ?? opts.profile!.email,
                          full_name: (patch.full_name as string) ?? opts.profile!.full_name,
                          role: (patch.role as string) ?? opts.profile!.role,
                          is_active:
                            typeof patch.is_active === "boolean"
                              ? patch.is_active
                              : opts.profile!.is_active,
                          created_at: opts.profile!.created_at ?? "2026-01-01T00:00:00Z",
                          updated_at: (patch.updated_at as string) ?? "2026-01-02T00:00:00Z",
                        },
                    error: opts.profileUpdateError ?? null,
                  }),
                }),
              };
            },
          };
        },
      };
    }
    if (table === "admin_actions") {
      return { insert: adminActionInsert };
    }
    return {};
  });

  return {
    deps: {
      actorId: opts.actorId ?? "admin-actor",
      admin: {
        from,
        auth: { admin: { updateUserById } },
      } as unknown as UpdateUserDeps["admin"],
    },
    spies: { updateUserById, profileUpdate, adminActionInsert, emailLookup },
  };
}

describe("updateUserDetails", () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("updates auth.users then profiles (email_confirm true, no confirmation mail)", async () => {
    const { deps, spies } = buildUpdateDeps({
      profile: {
        id: "u-target",
        email: "old@example.com",
        full_name: "michael",
        role: "requestor",
        is_active: true,
      },
    });

    const result = await updateUserDetails(deps, {
      userId: "u-target",
      fullName: "Michael",
      email: "new@example.com",
      role: "requestor",
      isActive: true,
    });

    expect(spies.emailLookup).toHaveBeenCalledWith("new@example.com");
    expect(spies.updateUserById).toHaveBeenCalledWith("u-target", {
      email: "new@example.com",
      email_confirm: true,
      user_metadata: { full_name: "Michael" },
    });
    expect(spies.profileUpdate).toHaveBeenCalledWith(
      expect.objectContaining({
        email: "new@example.com",
        full_name: "Michael",
        role: "requestor",
        is_active: true,
      }),
    );
    expect(result.profile.full_name).toBe("Michael");
    expect(result.profile.email).toBe("new@example.com");
    expect(spies.adminActionInsert).toHaveBeenCalledWith(
      expect.objectContaining({ action: "user_updated" }),
    );
  });

  it("returns 409 path (email_already_in_use) on case-variant profiles collision before Auth", async () => {
    const { deps, spies } = buildUpdateDeps({
      profile: {
        id: "u-target",
        email: "old@example.com",
        full_name: "Old",
        role: "requestor",
        is_active: true,
      },
      emailCollisionId: "u-other",
    });

    await expect(
      updateUserDetails(deps, {
        userId: "u-target",
        fullName: "Old",
        email: "Taken@Example.com",
        role: "requestor",
        isActive: true,
      }),
    ).rejects.toThrow("email_already_in_use");
    expect(spies.emailLookup).toHaveBeenCalledWith("taken@example.com");
    expect(spies.updateUserById).not.toHaveBeenCalled();
    expect(spies.profileUpdate).not.toHaveBeenCalled();
  });

  it("does not touch profiles when Auth rejects a duplicate email", async () => {
    const { deps, spies } = buildUpdateDeps({
      profile: {
        id: "u-target",
        email: "old@example.com",
        full_name: "Old",
        role: "requestor",
        is_active: true,
      },
      authError: { message: "A user with this email address has already been registered" },
    });

    await expect(
      updateUserDetails(deps, {
        userId: "u-target",
        fullName: "Old",
        email: "taken@example.com",
        role: "requestor",
        isActive: true,
      }),
    ).rejects.toThrow("email_already_in_use");
    expect(spies.profileUpdate).not.toHaveBeenCalled();
  });

  it("blocks self lock-out (deactivate self)", async () => {
    const { deps, spies } = buildUpdateDeps({
      actorId: "me",
      profile: {
        id: "me",
        email: "me@example.com",
        full_name: "Me",
        role: "admin",
        is_active: true,
      },
      otherActiveAdmins: 2,
    });

    await expect(
      updateUserDetails(deps, {
        userId: "me",
        fullName: "Me",
        email: "me@example.com",
        role: "admin",
        isActive: false,
      }),
    ).rejects.toThrow("cannot_lock_out_self");
    expect(spies.updateUserById).not.toHaveBeenCalled();
  });

  it("blocks self lock-out (remove own admin role)", async () => {
    const { deps } = buildUpdateDeps({
      actorId: "me",
      profile: {
        id: "me",
        email: "me@example.com",
        full_name: "Me",
        role: "admin",
        is_active: true,
      },
      otherActiveAdmins: 2,
    });

    await expect(
      updateUserDetails(deps, {
        userId: "me",
        fullName: "Me",
        email: "me@example.com",
        role: "requestor",
        isActive: true,
      }),
    ).rejects.toThrow("cannot_lock_out_self");
  });

  it("blocks demoting the last active admin", async () => {
    const { deps } = buildUpdateDeps({
      actorId: "other-admin",
      profile: {
        id: "sole-admin",
        email: "sole@example.com",
        full_name: "Sole",
        role: "admin",
        is_active: true,
      },
      otherActiveAdmins: 0,
    });

    await expect(
      updateUserDetails(deps, {
        userId: "sole-admin",
        fullName: "Sole",
        email: "sole@example.com",
        role: "requestor",
        isActive: true,
      }),
    ).rejects.toThrow("cannot_demote_last_admin");
  });

  it("bans Auth user when deactivating", async () => {
    const { deps, spies } = buildUpdateDeps({
      profile: {
        id: "u1",
        email: "u1@example.com",
        full_name: "User One",
        role: "requestor",
        is_active: true,
      },
    });

    await updateUserDetails(deps, {
      userId: "u1",
      fullName: "User One",
      email: "u1@example.com",
      role: "requestor",
      isActive: false,
    });

    expect(spies.updateUserById).toHaveBeenCalledWith("u1", {
      ban_duration: "876600h",
    });
  });

  it("demotes previous exclusive role holder when assigning Approver 1", async () => {
    const { deps, spies } = buildUpdateDeps({
      profile: {
        id: "u-new",
        email: "new@example.com",
        full_name: "New Approver",
        role: "requestor",
        is_active: true,
      },
      exclusiveHolders: [{ id: "u-old", email: "old@example.com", role: "approver_1" }],
    });

    await updateUserDetails(deps, {
      userId: "u-new",
      fullName: "New Approver",
      email: "new@example.com",
      role: "approver_1",
      isActive: true,
    });

    expect(spies.profileUpdate).toHaveBeenCalledWith(
      expect.objectContaining({ role: "requestor" }),
    );
    expect(spies.adminActionInsert).toHaveBeenCalledWith(
      expect.objectContaining({ action: "user_role_demoted" }),
    );
  });

  it("restores demoted exclusive holders when target profile update fails", async () => {
    const { deps, spies } = buildUpdateDeps({
      profile: {
        id: "u-new",
        email: "new@example.com",
        full_name: "New Approver",
        role: "requestor",
        is_active: true,
      },
      exclusiveHolders: [{ id: "u-old", email: "old@example.com", role: "approver_1" }],
      profileUpdateError: { message: "db_write_failed" },
    });

    await expect(
      updateUserDetails(deps, {
        userId: "u-new",
        fullName: "New Approver",
        email: "new@example.com",
        role: "approver_1",
        isActive: true,
      }),
    ).rejects.toThrow("db_write_failed");

    // Demote to requestor, then restore to approver_1
    expect(spies.profileUpdate).toHaveBeenCalledWith(
      expect.objectContaining({ role: "requestor" }),
    );
    expect(spies.profileUpdate).toHaveBeenCalledWith(
      expect.objectContaining({ role: "approver_1" }),
    );
  });

  it("returns not_found for missing profile", async () => {
    const { deps } = buildUpdateDeps({ profile: null });
    await expect(
      updateUserDetails(deps, {
        userId: "missing",
        fullName: "X",
        email: "x@example.com",
        role: "requestor",
        isActive: true,
      }),
    ).rejects.toThrow("not_found");
  });

  it("rolls back Auth when profile update fails after email change", async () => {
    const { deps, spies } = buildUpdateDeps({
      profile: {
        id: "u-target",
        email: "old@example.com",
        full_name: "Old",
        role: "requestor",
        is_active: true,
      },
      profileUpdateError: { message: "db_write_failed" },
    });

    await expect(
      updateUserDetails(deps, {
        userId: "u-target",
        fullName: "New",
        email: "new@example.com",
        role: "requestor",
        isActive: true,
      }),
    ).rejects.toThrow("db_write_failed");

    expect(spies.updateUserById).toHaveBeenCalledTimes(2);
    expect(spies.updateUserById.mock.calls[1]).toEqual([
      "u-target",
      {
        email: "old@example.com",
        email_confirm: true,
        user_metadata: { full_name: "Old" },
      },
    ]);
  });

  it("keeps success when post-commit audit insert fails (logs, does not throw)", async () => {
    const logSpy = vi.spyOn(console, "error").mockImplementation(() => {});
    const { deps, spies } = buildUpdateDeps({
      profile: {
        id: "u-target",
        email: "old@example.com",
        full_name: "Old",
        role: "requestor",
        is_active: true,
      },
      adminActionError: {
        code: "23514",
        message:
          'new row for relation "kruispad.admin_actions" violates check constraint "admin_actions_action_check"',
      },
    });

    const result = await updateUserDetails(deps, {
      userId: "u-target",
      fullName: "New Name",
      email: "old@example.com",
      role: "requestor",
      isActive: true,
    });

    expect(result.ok).toBe(true);
    expect(result.profile.full_name).toBe("New Name");
    expect(spies.adminActionInsert).toHaveBeenCalled();
    expect(logSpy).toHaveBeenCalledWith(
      "admin_actions insert failed",
      expect.objectContaining({
        action: "user_updated",
        code: "23514",
      }),
    );
  });
});

describe("update-user authz contract", () => {
  it("documents handler status mapping", () => {
    const statusFor = (message: string) => {
      if (message === "forbidden") return 403;
      if (message === "unauthorized") return 401;
      if (message === "not_found") return 404;
      if (message === "email_already_in_use") return 409;
      if (
        message === "cannot_lock_out_self" ||
        message === "cannot_demote_last_admin" ||
        message === "full_name_required"
      ) {
        return 400;
      }
      return 400;
    };
    expect(statusFor("forbidden")).toBe(403);
    expect(statusFor("email_already_in_use")).toBe(409);
    expect(statusFor("cannot_lock_out_self")).toBe(400);
  });
});
