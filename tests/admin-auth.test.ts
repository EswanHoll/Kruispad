import { beforeEach, describe, expect, it, vi } from "vitest";
import { assertActiveAdminProfile } from "../api/_adminAuth";

describe("assertActiveAdminProfile", () => {
  it("allows active admin", () => {
    expect(() =>
      assertActiveAdminProfile({ role: "admin", is_active: true }),
    ).not.toThrow();
  });

  it("rejects deactivated admin (role admin, is_active false)", () => {
    expect(() =>
      assertActiveAdminProfile({ role: "admin", is_active: false }),
    ).toThrow("forbidden");
  });

  it("rejects non-admin and missing profile", () => {
    expect(() =>
      assertActiveAdminProfile({ role: "requestor", is_active: true }),
    ).toThrow("forbidden");
    expect(() => assertActiveAdminProfile(null)).toThrow("forbidden");
    expect(() => assertActiveAdminProfile(undefined)).toThrow("forbidden");
  });
});

/**
 * Endpoint gate: both admin mutating handlers must reject deactivated admins with 403.
 * Mocks createAdminClient so assertAdminCaller sees role=admin, is_active=false.
 */
describe("deactivated admin rejected on admin endpoints", () => {
  beforeEach(() => {
    vi.resetModules();
    vi.unstubAllEnvs();
    process.env.SUPABASE_URL__KRUISPAD = "https://example.supabase.co";
    process.env.SUPABASE_SERVICE_ROLE_KEY__KRUISPAD = "service-role-key";
    process.env.SUPABASE_ANON_KEY__KRUISPAD = "anon-key";
    process.env.APP_BASE_URL__KRUISPAD = "https://app.kruispadhazeldean.co.za";
    process.env.SENDGRID_API_KEY__GEKKOTECH = "sg-key";
    process.env.SENDGRID_FROM__KRUISPAD_NOREPLY = "noreply@example.com";
  });

  async function loadHandlersWithDeactivatedAdmin() {
    vi.doMock("../api/_supabaseAdmin.js", async () => {
      const actual = await vi.importActual<typeof import("../api/_supabaseAdmin")>(
        "../api/_supabaseAdmin.js",
      );
      return {
        ...actual,
        createAdminClient: () => ({
          auth: {
            getUser: vi.fn().mockResolvedValue({
              data: { user: { id: "deactivated-admin", email: "old-admin@example.com" } },
              error: null,
            }),
            admin: {
              createUser: vi.fn(),
              generateLink: vi.fn(),
              deleteUser: vi.fn(),
              updateUserById: vi.fn(),
            },
          },
          from: vi.fn((table: string) => {
            if (table === "profiles") {
              return {
                select: () => ({
                  eq: () => ({
                    maybeSingle: vi.fn().mockResolvedValue({
                      data: { role: "admin", is_active: false },
                      error: null,
                    }),
                  }),
                }),
              };
            }
            return {};
          }),
        }),
      };
    });

    const registrations = await import("../api/admin/registrations");
    const removeUser = await import("../api/admin/remove-user");
    const updateUser = await import("../api/admin/update-user");
    return { registrations, removeUser, updateUser };
  }

  function mockRes() {
    return {
      statusCode: 200,
      body: undefined as unknown,
      status(code: number) {
        this.statusCode = code;
        return this;
      },
      json(payload: unknown) {
        this.body = payload;
        return this;
      },
    };
  }

  it("POST /api/admin/registrations → 403 for deactivated admin", async () => {
    const { registrations } = await loadHandlersWithDeactivatedAdmin();
    const res = mockRes();
    await registrations.default(
      {
        method: "POST",
        headers: { authorization: "Bearer fake-jwt" },
        body: { id: "r1", action: "approve", role: "requestor" },
      } as never,
      res as never,
    );
    expect(res.statusCode).toBe(403);
    expect(res.body).toEqual({ error: "forbidden" });
  });

  it("POST /api/admin/remove-user → 403 for deactivated admin", async () => {
    const { removeUser } = await loadHandlersWithDeactivatedAdmin();
    const res = mockRes();
    await removeUser.default(
      {
        method: "POST",
        headers: { authorization: "Bearer fake-jwt" },
        body: { userId: "someone" },
      } as never,
      res as never,
    );
    expect(res.statusCode).toBe(403);
    expect(res.body).toEqual({ error: "forbidden" });
  });

  it("POST /api/admin/update-user → 403 for deactivated admin", async () => {
    const { updateUser } = await loadHandlersWithDeactivatedAdmin();
    const res = mockRes();
    await updateUser.default(
      {
        method: "POST",
        headers: { authorization: "Bearer fake-jwt" },
        body: {
          userId: "someone",
          fullName: "Someone",
          email: "someone@example.com",
          role: "requestor",
          isActive: true,
        },
      } as never,
      res as never,
    );
    expect(res.statusCode).toBe(403);
    expect(res.body).toEqual({ error: "forbidden" });
  });
});
