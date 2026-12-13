import { describe, expect, it, vi } from "vitest";
import { runNotify, releaseNotifyClaim } from "../api/notify";
import { validateNotifyDeliveryConfig } from "../api/notifyLogic";

type AuditRow = {
  id: string;
  request_id: string;
  actor_id: string;
  action: string;
  from_status: string | null;
  to_status: string | null;
  created_at: string;
  notified_at: string | null;
};

function makeFakeSupabase(opts: {
  requestId: string;
  audit: AuditRow;
  requestorId?: string;
}) {
  const audit = { ...opts.audit };
  const request = {
    id: opts.requestId,
    requestor_id: opts.requestorId ?? "req-1",
    beneficiary_name: "Supplier",
    amount: 100,
    payment_type: "expense",
    date_requested: "2026-12-13",
    description: "Test",
  };

  const profiles = [
    {
      id: "req-1",
      email: "requestor@example.com",
      full_name: "Requestor",
      role: "requestor",
      is_active: true,
    },
    {
      id: "adm-1",
      email: "admin@example.com",
      full_name: "Admin",
      role: "admin",
      is_active: true,
    },
  ];

  function from(table: string) {
    const state: {
      filters: Record<string, unknown>;
      nullFilters: string[];
      order: { col: string; asc: boolean }[];
      limitN?: number;
      updatePayload?: Record<string, unknown>;
      selectCols?: string;
    } = { filters: {}, nullFilters: [], order: [] };

    const api = {
      select(_cols?: string) {
        state.selectCols = _cols;
        return api;
      },
      update(payload: Record<string, unknown>) {
        state.updatePayload = payload;
        return api;
      },
      eq(col: string, val: unknown) {
        state.filters[col] = val;
        return api;
      },
      is(col: string, val: null) {
        if (val === null) state.nullFilters.push(col);
        return api;
      },
      in() {
        return api;
      },
      order(col: string, opts?: { ascending?: boolean }) {
        state.order.push({ col, asc: opts?.ascending !== false });
        return api;
      },
      limit(n: number) {
        state.limitN = n;
        return api;
      },
      maybeSingle: async () => {
        if (table === "payment_requests") {
          if (state.filters.id === opts.requestId) {
            return { data: request, error: null };
          }
          return { data: null, error: null };
        }
        if (table === "profiles") {
          const id = state.filters.id as string | undefined;
          const row = profiles.find((p) => p.id === id) ?? null;
          return { data: row, error: null };
        }
        return { data: null, error: null };
      },
      then: undefined as unknown,
    };

    // Make awaitable for .select().eq()... chains that end without maybeSingle
    const execute = async () => {
      if (table === "audit_events") {
        if (state.updatePayload) {
          const idMatch = state.filters.id === audit.id;
          const nullOk =
            !state.nullFilters.includes("notified_at") || audit.notified_at === null;
          const claimedMatch =
            state.filters.notified_at === undefined ||
            state.filters.notified_at === audit.notified_at;
          if (idMatch && nullOk && claimedMatch) {
            if ("notified_at" in state.updatePayload) {
              audit.notified_at = state.updatePayload.notified_at as string | null;
            }
            return { data: [{ id: audit.id }], error: null };
          }
          return { data: [], error: null };
        }
        // select latest
        return { data: [audit], error: null };
      }
      if (table === "profiles") {
        return { data: profiles.filter((p) => p.role !== "requestor"), error: null };
      }
      if (table === "request_attachments") {
        return { data: [], error: null };
      }
      return { data: [], error: null };
    };

    // Thenable so `await supabase.from(...).select()...` works
    Object.assign(api, {
      then(
        onFulfilled?: ((value: unknown) => unknown) | null,
        onRejected?: ((reason: unknown) => unknown) | null,
      ) {
        return execute().then(onFulfilled ?? undefined, onRejected ?? undefined);
      },
    });

    return api;
  }

  return {
    client: {
      from,
      rpc: vi.fn(async () => ({ data: "tok", error: null })),
      storage: {
        from: () => ({
          createSignedUrl: async () => ({ data: { signedUrl: null }, error: null }),
        }),
      },
    } as never,
    getAudit: () => audit,
  };
}

describe("validateNotifyDeliveryConfig", () => {
  it("rejects missing sender before any claim", () => {
    expect(
      validateNotifyDeliveryConfig({ from: undefined, sendgridKey: "sg" }),
    ).toEqual({ ok: false, error: "sender_not_configured" });
  });

  it("rejects missing SendGrid key before any claim", () => {
    expect(
      validateNotifyDeliveryConfig({ from: "noreply@example.com", sendgridKey: undefined }),
    ).toEqual({ ok: false, error: "sendgrid_not_configured" });
  });
});

describe("runNotify notified_at claim / rollback (MUST-FIX)", () => {
  const requestId = "22222222-2222-2222-2222-222222222222";
  const eventId = "11111111-1111-1111-1111-111111111111";
  const actorId = "33333333-3333-3333-3333-333333333333";

  function filedAudit(): AuditRow {
    return {
      id: eventId,
      request_id: requestId,
      actor_id: actorId,
      action: "file_document",
      from_status: "paid",
      to_status: "filed",
      created_at: new Date().toISOString(),
      notified_at: null,
    };
  }

  it("does not stamp notified_at when sender is missing", async () => {
    const { client, getAudit } = makeFakeSupabase({ requestId, audit: filedAudit() });
    const result = await runNotify({
      supabase: client,
      requestId,
      auth: { mode: "secret" },
      delivery: { from: undefined, sendgridKey: "sg-key" },
    });
    expect(result).toEqual({ ok: false, status: 503, error: "sender_not_configured" });
    expect(getAudit().notified_at).toBeNull();
  });

  it("does not stamp notified_at when SendGrid key is missing", async () => {
    const { client, getAudit } = makeFakeSupabase({ requestId, audit: filedAudit() });
    const result = await runNotify({
      supabase: client,
      requestId,
      auth: { mode: "secret" },
      delivery: { from: "noreply@example.com", sendgridKey: undefined },
    });
    expect(result).toEqual({ ok: false, status: 503, error: "sendgrid_not_configured" });
    expect(getAudit().notified_at).toBeNull();
  });

  it("rolls back notified_at on SendGrid failure so a retry can send", async () => {
    const { client, getAudit } = makeFakeSupabase({ requestId, audit: filedAudit() });
    const fail = await runNotify({
      supabase: client,
      requestId,
      auth: { mode: "secret" },
      delivery: { from: "noreply@example.com", sendgridKey: "sg-key" },
      sendMail: async () => {
        throw new Error("sendgrid_down");
      },
    });
    expect(fail.ok).toBe(false);
    if (!fail.ok) {
      expect(fail.status).toBe(502);
      expect(fail.error).toBe("sendgrid_send_failed");
    }
    expect(getAudit().notified_at).toBeNull();

    let sent = 0;
    const retry = await runNotify({
      supabase: client,
      requestId,
      auth: { mode: "secret" },
      delivery: { from: "noreply@example.com", sendgridKey: "sg-key" },
      sendMail: async () => {
        sent += 1;
      },
    });
    expect(retry).toEqual({ ok: true, emailed: 2 }); // admin + requestor for paid_and_filed
    expect(sent).toBe(2);
    expect(getAudit().notified_at).not.toBeNull();
  });

  it("releaseNotifyClaim clears only the matching claim timestamp", async () => {
    const { client, getAudit } = makeFakeSupabase({ requestId, audit: filedAudit() });
    const claimedAt = "2026-12-13T12:00:00.000Z";
    getAudit().notified_at = claimedAt;
    await releaseNotifyClaim(client, eventId, claimedAt);
    expect(getAudit().notified_at).toBeNull();
  });
});
