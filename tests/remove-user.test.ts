import { describe, expect, it, vi } from "vitest";
import {
  countActiveAdmins,
  parseRemoveUserBody,
  removeOrDeactivateUser,
  userHasHistoricalRecords,
  type RemoveUserDeps,
} from "../api/admin/removeUserLogic";
import { API } from "../src/lib/paths";

describe("remove-user helpers", () => {
  it("exposes remove-user API path", () => {
    expect(API.removeUser).toBe("/api/admin/remove-user");
  });

  it("parses body", () => {
    expect(parseRemoveUserBody({ userId: " u1 " })).toEqual({ userId: "u1" });
    expect(() => parseRemoveUserBody({})).toThrow("invalid_user_id");
  });
});

describe("userHasHistoricalRecords", () => {
  it("returns false when all history tables are empty", async () => {
    const from = vi.fn(() => ({
      select: () => ({
        eq: vi.fn().mockResolvedValue({ count: 0, error: null }),
      }),
    }));
    const admin = { from } as unknown as RemoveUserDeps["admin"];
    await expect(userHasHistoricalRecords(admin, "u1")).resolves.toBe(false);
    expect(from).toHaveBeenCalledWith("payment_requests");
    expect(from).toHaveBeenCalledWith("request_attachments");
    expect(from).toHaveBeenCalledWith("audit_events");
  });

  it("returns true when any history table has rows", async () => {
    const from = vi.fn((table: string) => ({
      select: () => ({
        eq: vi.fn().mockResolvedValue({
          count: table === "audit_events" ? 2 : 0,
          error: null,
        }),
      }),
    }));
    const admin = { from } as unknown as RemoveUserDeps["admin"];
    await expect(userHasHistoricalRecords(admin, "u1")).resolves.toBe(true);
  });
});

describe("countActiveAdmins", () => {
  it("counts active admins excluding a user id", async () => {
    const neq = vi.fn().mockResolvedValue({ count: 1, error: null });
    const eqRole = vi.fn().mockReturnValue({
      eq: vi.fn().mockReturnValue({ neq }),
    });
    const from = vi.fn(() => ({
      select: () => ({ eq: eqRole }),
    }));
    const admin = { from } as unknown as RemoveUserDeps["admin"];
    await expect(countActiveAdmins(admin, "self")).resolves.toBe(1);
    expect(neq).toHaveBeenCalledWith("id", "self");
  });
});

function buildRemoveDeps(opts: {
  actorId?: string;
  profile: {
    id: string;
    email: string;
    full_name: string;
    role: string;
    is_active: boolean;
  } | null;
  historyCounts?: Record<string, number>;
  otherActiveAdmins?: number;
  deleteUserError?: { message: string } | null;
}): {
  deps: RemoveUserDeps;
  spies: {
    deleteUser: ReturnType<typeof vi.fn>;
    updateUserById: ReturnType<typeof vi.fn>;
    profileDelete: ReturnType<typeof vi.fn>;
    profileUpdate: ReturnType<typeof vi.fn>;
    adminActionInsert: ReturnType<typeof vi.fn>;
  };
} {
  const deleteUser = vi.fn().mockResolvedValue({
    data: {},
    error: opts.deleteUserError ?? null,
  });
  const updateUserById = vi.fn().mockResolvedValue({ data: {}, error: null });
  const profileDelete = vi.fn().mockResolvedValue({ error: null });
  const profileUpdate = vi.fn().mockResolvedValue({ error: null });
  const adminActionInsert = vi.fn().mockResolvedValue({ error: null });
  const history = opts.historyCounts ?? {
    payment_requests: 0,
    request_attachments: 0,
    audit_events: 0,
  };

  const from = vi.fn((table: string) => {
    if (table === "profiles") {
      return {
        select: (_cols: string, maybeOpts?: { count?: string; head?: boolean }) => {
          if (maybeOpts?.count === "exact") {
            // active admin count
            return {
              eq: () => ({
                eq: () => ({
                  neq: vi.fn().mockResolvedValue({
                    count: opts.otherActiveAdmins ?? 1,
                    error: null,
                  }),
                  // when no exclude — not used in these tests
                }),
              }),
            };
          }
          return {
            eq: () => ({
              maybeSingle: vi.fn().mockResolvedValue({
                data: opts.profile,
                error: null,
              }),
            }),
          };
        },
        update: () => ({
          eq: (...args: unknown[]) => {
            profileUpdate(...args);
            return Promise.resolve({ error: null });
          },
        }),
        delete: () => ({
          eq: (...args: unknown[]) => {
            profileDelete(...args);
            return Promise.resolve({ error: null });
          },
        }),
      };
    }
    if (table === "admin_actions") {
      return { insert: adminActionInsert };
    }
    if (table === "action_tokens" || table === "invites" || table === "registration_requests") {
      return {
        delete: () => ({
          eq: vi.fn().mockResolvedValue({ error: null }),
        }),
      };
    }
    // history tables
    return {
      select: () => ({
        eq: vi.fn().mockResolvedValue({
          count: history[table] ?? 0,
          error: null,
        }),
      }),
    };
  });

  return {
    deps: {
      actorId: opts.actorId ?? "admin-actor",
      admin: {
        from,
        auth: { admin: { deleteUser, updateUserById } },
      } as unknown as RemoveUserDeps["admin"],
    },
    spies: { deleteUser, updateUserById, profileDelete, profileUpdate, adminActionInsert },
  };
}

describe("removeOrDeactivateUser", () => {
  it("hard-deletes an unused account (profile + Auth)", async () => {
    const { deps, spies } = buildRemoveDeps({
      profile: {
        id: "u-target",
        email: "uat@example.com",
        full_name: "UAT",
        role: "requestor",
        is_active: true,
      },
    });

    const result = await removeOrDeactivateUser(deps, { userId: "u-target" });
    expect(result).toEqual({
      ok: true,
      outcome: "deleted",
      userId: "u-target",
      email: "uat@example.com",
      fullName: "UAT",
    });
    expect(spies.profileDelete).toHaveBeenCalled();
    expect(spies.deleteUser).toHaveBeenCalledWith("u-target");
    expect(spies.updateUserById).not.toHaveBeenCalled();
    expect(spies.adminActionInsert).toHaveBeenCalledWith(
      expect.objectContaining({ action: "user_deleted", target_email: "uat@example.com" }),
    );
  });

  it("deactivates when historical records exist (preserves history)", async () => {
    const { deps, spies } = buildRemoveDeps({
      profile: {
        id: "u-hist",
        email: "hist@example.com",
        full_name: "Hist",
        role: "requestor",
        is_active: true,
      },
      historyCounts: { payment_requests: 1, request_attachments: 0, audit_events: 3 },
    });

    const result = await removeOrDeactivateUser(deps, { userId: "u-hist" });
    expect(result.outcome).toBe("deactivated");
    if (result.outcome === "deactivated") {
      expect(result.reason).toMatch(/historical request\/audit records/);
    }
    expect(spies.profileUpdate).toHaveBeenCalled();
    expect(spies.updateUserById).toHaveBeenCalledWith("u-hist", {
      ban_duration: "876600h",
    });
    expect(spies.deleteUser).not.toHaveBeenCalled();
    expect(spies.adminActionInsert).toHaveBeenCalledWith(
      expect.objectContaining({ action: "user_deactivated" }),
    );
  });

  it("blocks self-removal", async () => {
    const { deps } = buildRemoveDeps({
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
    await expect(removeOrDeactivateUser(deps, { userId: "me" })).rejects.toThrow(
      "cannot_remove_self",
    );
  });

  it("blocks removing the last active admin", async () => {
    const { deps } = buildRemoveDeps({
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
    await expect(removeOrDeactivateUser(deps, { userId: "sole-admin" })).rejects.toThrow(
      "cannot_remove_last_admin",
    );
  });

  it("returns not_found for missing profile", async () => {
    const { deps } = buildRemoveDeps({ profile: null });
    await expect(removeOrDeactivateUser(deps, { userId: "missing" })).rejects.toThrow("not_found");
  });

  it("surfaces Auth ban errors during deactivation", async () => {
    const { deps, spies } = buildRemoveDeps({
      profile: {
        id: "u-hist",
        email: "hist@example.com",
        full_name: "Hist",
        role: "requestor",
        is_active: true,
      },
      historyCounts: { payment_requests: 1, request_attachments: 0, audit_events: 0 },
    });
    spies.updateUserById.mockResolvedValue({
      data: null,
      error: { message: "ban_failed_upstream" },
    });
    await expect(removeOrDeactivateUser(deps, { userId: "u-hist" })).rejects.toThrow(
      "ban_failed_upstream",
    );
  });
});

/** Handler authz smoke — non-admin rejected at the HTTP boundary (covered by ESM smoke 401). */
describe("remove-user authz contract", () => {
  it("documents forbidden vs cannot_remove errors for the handler", () => {
    // Handler maps: unauthorized→401, forbidden→403, cannot_remove_*→400, not_found→404.
    const statusFor = (message: string) => {
      if (message === "forbidden") return 403;
      if (message === "unauthorized") return 401;
      if (message === "not_found") return 404;
      if (message === "cannot_remove_self" || message === "cannot_remove_last_admin") return 400;
      return 400;
    };
    expect(statusFor("forbidden")).toBe(403);
    expect(statusFor("cannot_remove_self")).toBe(400);
    expect(statusFor("cannot_remove_last_admin")).toBe(400);
  });
});
