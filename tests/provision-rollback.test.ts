import { describe, expect, it, vi } from "vitest";
import type { AdminClient } from "../api/_supabaseAdmin";
import {
  emptyProvisionProgress,
  ensureActiveProfile,
  isAuthUserCurrentlyBanned,
  rollbackProvisionedAccount,
  type ProfileSnapshot,
  type ProvisionProgress,
} from "../api/admin/inviteLogic";

describe("isAuthUserCurrentlyBanned", () => {
  it("detects future banned_until", () => {
    const future = new Date(Date.now() + 60_000).toISOString();
    expect(isAuthUserCurrentlyBanned({ banned_until: future })).toBe(true);
    expect(isAuthUserCurrentlyBanned({ banned_until: null })).toBe(false);
    expect(isAuthUserCurrentlyBanned({ banned_until: "2000-01-01T00:00:00.000Z" })).toBe(false);
  });
});

describe("R2-1 profile rollback restore", () => {
  it("restores existing-active profile (is_active true, original role + name)", async () => {
    const snapshot: ProfileSnapshot = {
      email: "active@example.com",
      full_name: "Active Original",
      role: "finance",
      is_active: true,
    };
    const profileUpdate = vi.fn().mockResolvedValue({ error: null });
    const profileDelete = vi.fn().mockResolvedValue({ error: null });
    const updateUserById = vi.fn().mockResolvedValue({ data: {}, error: null });

    const admin = {
      from: vi.fn((table: string) => {
        if (table === "profiles") {
          return {
            update: (payload: unknown) => ({
              eq: (...args: unknown[]) => {
                profileUpdate(payload, ...args);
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
        if (table === "invites") {
          return { delete: () => ({ eq: vi.fn().mockResolvedValue({ error: null }) }) };
        }
        return {};
      }),
      auth: { admin: { updateUserById, deleteUser: vi.fn() } },
    } as unknown as AdminClient;

    await rollbackProvisionedAccount(admin, {
      email: "active@example.com",
      userId: "u-active",
      createdAuthUser: false,
      profileExisted: true,
      profileSnapshot: snapshot,
      wasBanned: false,
      banLifted: true,
    });

    expect(profileDelete).not.toHaveBeenCalled();
    expect(profileUpdate).toHaveBeenCalledWith(
      expect.objectContaining({
        email: "active@example.com",
        full_name: "Active Original",
        role: "finance",
        is_active: true,
      }),
      "id",
      "u-active",
    );
    expect(updateUserById).not.toHaveBeenCalled();
  });

  it("restores existing-inactive profile and re-applies prior Auth ban", async () => {
    const snapshot: ProfileSnapshot = {
      email: "inactive@example.com",
      full_name: "Inactive Original",
      role: "requestor",
      is_active: false,
    };
    const profileUpdate = vi.fn().mockResolvedValue({ error: null });
    const updateUserById = vi.fn().mockResolvedValue({ data: {}, error: null });

    const admin = {
      from: vi.fn((table: string) => {
        if (table === "profiles") {
          return {
            update: (payload: unknown) => ({
              eq: (...args: unknown[]) => {
                profileUpdate(payload, ...args);
                return Promise.resolve({ error: null });
              },
            }),
            delete: () => ({
              eq: vi.fn().mockResolvedValue({ error: null }),
            }),
          };
        }
        if (table === "invites") {
          return { delete: () => ({ eq: vi.fn().mockResolvedValue({ error: null }) }) };
        }
        return {};
      }),
      auth: { admin: { updateUserById, deleteUser: vi.fn() } },
    } as unknown as AdminClient;

    await rollbackProvisionedAccount(admin, {
      email: "inactive@example.com",
      userId: "u-inactive",
      createdAuthUser: false,
      profileExisted: true,
      profileSnapshot: snapshot,
      wasBanned: true,
      banLifted: true,
    });

    expect(profileUpdate).toHaveBeenCalledWith(
      expect.objectContaining({
        full_name: "Inactive Original",
        role: "requestor",
        is_active: false,
      }),
      "id",
      "u-inactive",
    );
    expect(updateUserById).toHaveBeenCalledWith("u-inactive", {
      ban_duration: "876600h",
    });
  });

  it("mid-ensureActiveProfile failure on pre-existing profile does not delete; restores snapshot", async () => {
    const progress: ProvisionProgress = emptyProvisionProgress();
    progress.userId = "u-mid";

    const profileUpdateEq = vi.fn().mockResolvedValue({
      error: { message: "profile_update_boom" },
    });
    const profileDelete = vi.fn();
    const getUserById = vi.fn().mockResolvedValue({
      data: {
        user: {
          id: "u-mid",
          banned_until: new Date(Date.now() + 3_600_000).toISOString(),
        },
      },
      error: null,
    });

    const admin = {
      from: vi.fn((table: string) => {
        if (table === "profiles") {
          return {
            select: () => ({
              eq: () => ({
                maybeSingle: vi.fn().mockResolvedValue({
                  data: {
                    id: "u-mid",
                    email: "mid@example.com",
                    full_name: "Mid Original",
                    role: "approver_1",
                    is_active: true,
                  },
                  error: null,
                }),
              }),
            }),
            update: () => ({ eq: profileUpdateEq }),
            delete: () => ({
              eq: (...args: unknown[]) => {
                profileDelete(...args);
                return Promise.resolve({ error: null });
              },
            }),
          };
        }
        return {};
      }),
      auth: {
        admin: {
          getUserById,
          updateUserById: vi.fn(),
        },
      },
    } as unknown as AdminClient;

    await expect(
      ensureActiveProfile(admin, {
        userId: "u-mid",
        email: "mid@example.com",
        fullName: "Changed Name",
        role: "admin",
        progress,
      }),
    ).rejects.toThrow("profile_update_boom");

    // Snapshot recorded before the failing write.
    expect(progress.profileExisted).toBe(true);
    expect(progress.profileSnapshot).toEqual({
      email: "mid@example.com",
      full_name: "Mid Original",
      role: "approver_1",
      is_active: true,
    });
    expect(progress.wasBanned).toBe(true);
    expect(progress.banLifted).toBe(false);

    const restoreUpdate = vi.fn().mockResolvedValue({ error: null });
    const restoreAdmin = {
      from: vi.fn((table: string) => {
        if (table === "profiles") {
          return {
            update: (payload: unknown) => ({
              eq: (...args: unknown[]) => {
                restoreUpdate(payload, ...args);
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
        if (table === "invites") {
          return { delete: () => ({ eq: vi.fn().mockResolvedValue({ error: null }) }) };
        }
        return {};
      }),
      auth: {
        admin: {
          updateUserById: vi.fn().mockResolvedValue({ data: {}, error: null }),
          deleteUser: vi.fn(),
        },
      },
    } as unknown as AdminClient;

    await rollbackProvisionedAccount(restoreAdmin, {
      email: "mid@example.com",
      userId: progress.userId,
      createdAuthUser: false,
      profileExisted: progress.profileExisted,
      profileSnapshot: progress.profileSnapshot,
      wasBanned: progress.wasBanned,
      banLifted: progress.banLifted,
    });

    expect(profileDelete).not.toHaveBeenCalled();
    expect(restoreUpdate).toHaveBeenCalledWith(
      expect.objectContaining({
        full_name: "Mid Original",
        role: "approver_1",
        is_active: true,
      }),
      "id",
      "u-mid",
    );
  });
});
