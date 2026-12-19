import { describe, expect, it, vi } from "vitest";
import { runNotify, releaseNotifyClaim } from "../api/notify";
import { escapeHtml } from "../src/lib/emailTemplates";
import { validateNotifyDeliveryConfig } from "../api/notifyLogic";

type AuditRow = {
  id: string;
  request_id: string;
  actor_id: string | null;
  action: string;
  from_status: string | null;
  to_status: string | null;
  reason?: string | null;
  created_at: string;
  notified_at: string | null;
};

function makeFakeSupabase(opts: {
  requestId: string;
  audit: AuditRow | AuditRow[];
  requestorId?: string;
  requestExtras?: Record<string, string | null>;
  /** Extra profile rows (e.g. decline actor). Merged after the defaults. */
  extraProfiles?: {
    id: string;
    email: string;
    full_name: string;
    role: string;
    is_active?: boolean;
  }[];
}) {
  const audits = (Array.isArray(opts.audit) ? opts.audit : [opts.audit]).map((a) => ({
    ...a,
  }));
  const request = {
    id: opts.requestId,
    requestor_id: opts.requestorId ?? "req-1",
    beneficiary_name: "Supplier",
    amount: 100,
    payment_type: "expense",
    date_requested: "2026-12-13",
    description: "Test",
    approver_1_decline_reason: null as string | null,
    approver_2_decline_reason: null as string | null,
    finance_decline_reason: null as string | null,
    ...opts.requestExtras,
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
    ...(opts.extraProfiles ?? []).map((p) => ({
      is_active: true,
      ...p,
    })),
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
          const target = audits.find((a) => a.id === state.filters.id);
          if (!target) return { data: [], error: null };
          const nullOk =
            !state.nullFilters.includes("notified_at") || target.notified_at === null;
          const claimedMatch =
            state.filters.notified_at === undefined ||
            state.filters.notified_at === target.notified_at;
          if (nullOk && claimedMatch) {
            if ("notified_at" in state.updatePayload) {
              target.notified_at = state.updatePayload.notified_at as string | null;
            }
            return { data: [{ id: target.id }], error: null };
          }
          return { data: [], error: null };
        }
        // select recent window (caller applies lifecycle pick)
        let rows = [...audits];
        if (state.filters.request_id) {
          rows = rows.filter((a) => a.request_id === state.filters.request_id);
        }
        for (const ord of state.order) {
          rows.sort((a, b) => {
            const av = String((a as Record<string, unknown>)[ord.col] ?? "");
            const bv = String((b as Record<string, unknown>)[ord.col] ?? "");
            return ord.asc ? av.localeCompare(bv) : bv.localeCompare(av);
          });
        }
        if (state.limitN != null) rows = rows.slice(0, state.limitN);
        return { data: rows, error: null };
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
    getAudit: () => audits[0]!,
    getAudits: () => audits,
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

describe("runNotify declined email includes reason (CT-25)", () => {
  const requestId = "22222222-2222-2222-2222-222222222222";
  const actorId = "33333333-3333-3333-3333-333333333333";
  const TS = "2026-12-13T15:00:00.000Z";

  function declineAudit(
    action: "approver_1_decline" | "approver_2_decline" | "finance_decline",
    reason: string | null,
    id = "11111111-1111-1111-1111-111111111111",
  ): AuditRow {
    return {
      id,
      request_id: requestId,
      actor_id: actorId,
      action,
      from_status: action === "finance_decline" ? "fully_approved" : "submitted",
      to_status: "drafted",
      reason,
      created_at: TS,
      notified_at: null,
    };
  }

  it.each([
    "approver_1_decline",
    "approver_2_decline",
    "finance_decline",
  ] as const)("renders plain + escaped HTML reason for %s", async (action) => {
    const dangerous = `Missing <script>alert(1)</script> & "quote"`;
    const { client } = makeFakeSupabase({
      requestId,
      audit: declineAudit(action, dangerous),
    });
    const sent: { text: string; html: string; to: string[] }[] = [];
    const result = await runNotify({
      supabase: client,
      requestId,
      auth: { mode: "secret" },
      delivery: { from: "noreply@example.com", sendgridKey: "sg-key" },
      sendMail: async (msg) => {
        sent.push({ text: msg.text, html: msg.html, to: msg.to });
      },
    });
    expect(result).toEqual({ ok: true, emailed: 1 });
    expect(sent).toHaveLength(1);
    expect(sent[0]!.to).toEqual(["requestor@example.com"]);
    expect(sent[0]!.text).toContain(`Reason: ${dangerous}`);
    expect(sent[0]!.html).toContain(`<strong>Reason:</strong> ${escapeHtml(dangerous)}`);
    expect(sent[0]!.html).not.toContain("<script>");
    expect(sent[0]!.html).toContain("&amp;");
    expect(sent[0]!.html).toContain("&quot;");
  });

  it.each([
    ["approver_1_decline", null],
    ["approver_1_decline", ""],
    ["approver_1_decline", "   "],
    ["approver_2_decline", null],
    ["approver_2_decline", ""],
    ["finance_decline", "   "],
  ] as const)("omits Reason label for %s with reason %j", async (action, reason) => {
    const { client } = makeFakeSupabase({
      requestId,
      audit: declineAudit(action, reason),
    });
    const sent: { text: string; html: string }[] = [];
    const result = await runNotify({
      supabase: client,
      requestId,
      auth: { mode: "secret" },
      delivery: { from: "noreply@example.com", sendgridKey: "sg-key" },
      sendMail: async (msg) => {
        sent.push({ text: msg.text, html: msg.html });
      },
    });
    expect(result.ok).toBe(true);
    expect(sent[0]!.text).not.toMatch(/\nReason:/);
    expect(sent[0]!.html).not.toContain("<strong>Reason:</strong>");
  });

  it("falls back to payment_requests decline column when audit reason is empty", async () => {
    const { client } = makeFakeSupabase({
      requestId,
      audit: declineAudit("approver_2_decline", "   "),
      requestExtras: { approver_2_decline_reason: "Quote expired" },
    });
    const sent: { text: string; html: string }[] = [];
    const result = await runNotify({
      supabase: client,
      requestId,
      auth: { mode: "secret" },
      delivery: { from: "noreply@example.com", sendgridKey: "sg-key" },
      sendMail: async (msg) => {
        sent.push({ text: msg.text, html: msg.html });
      },
    });
    expect(result).toEqual({ ok: true, emailed: 1 });
    expect(sent[0]!.text).toContain("Reason: Quote expired");
    expect(sent[0]!.html).toContain("<strong>Reason:</strong> Quote expired");
  });
});

describe("runNotify declined email includes Declined by (CT-26)", () => {
  const requestId = "22222222-2222-2222-2222-222222222222";
  const actorId = "33333333-3333-3333-3333-333333333333";
  const TS = "2026-12-13T15:30:00.000Z";

  function declineAudit(
    action: "approver_1_decline" | "approver_2_decline" | "finance_decline",
    reason: string | null = "Missing quote",
    over: Partial<AuditRow> = {},
  ): AuditRow {
    return {
      id: "11111111-1111-1111-1111-111111111111",
      request_id: requestId,
      actor_id: actorId,
      action,
      from_status: action === "finance_decline" ? "fully_approved" : "submitted",
      to_status: "drafted",
      reason,
      created_at: TS,
      notified_at: null,
      ...over,
    };
  }

  const roleCases = [
    { action: "approver_1_decline" as const, role: "approver_1", label: "Approver 1" },
    { action: "approver_2_decline" as const, role: "approver_2", label: "Approver 2" },
    { action: "finance_decline" as const, role: "finance", label: "Finance" },
  ];

  it.each(roleCases)(
    "renders plain + HTML Declined by for $action with name",
    async ({ action, role, label }) => {
      const { client } = makeFakeSupabase({
        requestId,
        audit: declineAudit(action),
        extraProfiles: [
          {
            id: actorId,
            email: "decliner@example.com",
            full_name: "Jane Decliner",
            role,
          },
        ],
      });
      const sent: { text: string; html: string }[] = [];
      const result = await runNotify({
        supabase: client,
        requestId,
        auth: { mode: "secret" },
        delivery: { from: "noreply@example.com", sendgridKey: "sg-key" },
        sendMail: async (msg) => {
          sent.push({ text: msg.text, html: msg.html });
        },
      });
      expect(result).toEqual({ ok: true, emailed: 1 });
      expect(sent[0]!.text).toContain(`Declined by: ${label} (Jane Decliner)`);
      expect(sent[0]!.html).toContain(
        `<strong>Declined by:</strong> ${label} (Jane Decliner)`,
      );
      // Declined by before Reason
      const textBy = sent[0]!.text.indexOf("Declined by:");
      const textReason = sent[0]!.text.indexOf("Reason:");
      expect(textBy).toBeGreaterThan(-1);
      expect(textReason).toBeGreaterThan(textBy);
      const htmlBy = sent[0]!.html.indexOf("<strong>Declined by:</strong>");
      const htmlReason = sent[0]!.html.indexOf("<strong>Reason:</strong>");
      expect(htmlBy).toBeGreaterThan(-1);
      expect(htmlReason).toBeGreaterThan(htmlBy);
    },
  );

  it("falls back to email when full_name is blank/whitespace", async () => {
    const { client } = makeFakeSupabase({
      requestId,
      audit: declineAudit("approver_1_decline"),
      extraProfiles: [
        {
          id: actorId,
          email: "blank-name@example.com",
          full_name: "   ",
          role: "approver_1",
        },
      ],
    });
    const sent: { text: string; html: string }[] = [];
    await runNotify({
      supabase: client,
      requestId,
      auth: { mode: "secret" },
      delivery: { from: "noreply@example.com", sendgridKey: "sg-key" },
      sendMail: async (msg) => {
        sent.push({ text: msg.text, html: msg.html });
      },
    });
    expect(sent[0]!.text).toContain("Declined by: Approver 1 (blank-name@example.com)");
    expect(sent[0]!.html).toContain(
      "<strong>Declined by:</strong> Approver 1 (blank-name@example.com)",
    );
  });

  it("HTML-escapes a malicious decliner name", async () => {
    const evil = `<script>alert(1)</script> & "x"`;
    const { client } = makeFakeSupabase({
      requestId,
      audit: declineAudit("approver_2_decline"),
      extraProfiles: [
        {
          id: actorId,
          email: "evil@example.com",
          full_name: evil,
          role: "approver_2",
        },
      ],
    });
    const sent: { text: string; html: string }[] = [];
    await runNotify({
      supabase: client,
      requestId,
      auth: { mode: "secret" },
      delivery: { from: "noreply@example.com", sendgridKey: "sg-key" },
      sendMail: async (msg) => {
        sent.push({ text: msg.text, html: msg.html });
      },
    });
    expect(sent[0]!.text).toContain(`Declined by: Approver 2 (${evil})`);
    expect(sent[0]!.html).toContain(
      `<strong>Declined by:</strong> Approver 2 (${escapeHtml(evil)})`,
    );
    expect(sent[0]!.html).not.toContain("<script>");
    expect(sent[0]!.html).toContain("&amp;");
    expect(sent[0]!.html).toContain("&quot;");
  });

  it("omits Declined by when actor_id is null", async () => {
    const { client } = makeFakeSupabase({
      requestId,
      audit: declineAudit("finance_decline", "No budget", { actor_id: null }),
    });
    const sent: { text: string; html: string }[] = [];
    await runNotify({
      supabase: client,
      requestId,
      auth: { mode: "secret" },
      delivery: { from: "noreply@example.com", sendgridKey: "sg-key" },
      sendMail: async (msg) => {
        sent.push({ text: msg.text, html: msg.html });
      },
    });
    expect(sent[0]!.text).not.toMatch(/Declined by:/);
    expect(sent[0]!.html).not.toContain("<strong>Declined by:</strong>");
    expect(sent[0]!.text).toContain("Reason: No budget");
  });

  it("omits Declined by when actor profile cannot be resolved", async () => {
    const { client } = makeFakeSupabase({
      requestId,
      audit: declineAudit("approver_1_decline"),
      // no extraProfiles → actorId missing from profiles
    });
    const sent: { text: string; html: string }[] = [];
    await runNotify({
      supabase: client,
      requestId,
      auth: { mode: "secret" },
      delivery: { from: "noreply@example.com", sendgridKey: "sg-key" },
      sendMail: async (msg) => {
        sent.push({ text: msg.text, html: msg.html });
      },
    });
    expect(sent[0]!.text).not.toMatch(/Declined by:/);
    expect(sent[0]!.html).not.toContain("<strong>Declined by:</strong>");
  });

  it("labels Admin when the actor profile role is admin", async () => {
    const { client } = makeFakeSupabase({
      requestId,
      audit: declineAudit("approver_1_decline"),
      extraProfiles: [
        {
          id: actorId,
          email: "boss@example.com",
          full_name: "Pat Admin",
          role: "admin",
        },
      ],
    });
    const sent: { text: string; html: string }[] = [];
    await runNotify({
      supabase: client,
      requestId,
      auth: { mode: "secret" },
      delivery: { from: "noreply@example.com", sendgridKey: "sg-key" },
      sendMail: async (msg) => {
        sent.push({ text: msg.text, html: msg.html });
      },
    });
    expect(sent[0]!.text).toContain("Declined by: Admin (Pat Admin)");
    expect(sent[0]!.html).toContain("<strong>Declined by:</strong> Admin (Pat Admin)");
  });
});

describe("runNotify latest-event lifecycle tie-breaker (CT-25)", () => {
  const requestId = "22222222-2222-2222-2222-222222222222";
  const actorId = "33333333-3333-3333-3333-333333333333";
  const TS = "2026-12-13T16:00:00.000Z";

  async function runWithPair(payId: string, fileId: string) {
    const { client, getAudits } = makeFakeSupabase({
      requestId,
      audit: [
        {
          id: payId,
          request_id: requestId,
          actor_id: actorId,
          action: "finance_pay",
          from_status: "fully_approved",
          to_status: "paid",
          reason: null,
          created_at: TS,
          notified_at: null,
        },
        {
          id: fileId,
          request_id: requestId,
          actor_id: actorId,
          action: "file_document",
          from_status: "paid",
          to_status: "filed",
          reason: null,
          created_at: TS,
          notified_at: null,
        },
      ],
    });
    const sent: { subject: string }[] = [];
    const result = await runNotify({
      supabase: client,
      requestId,
      auth: { mode: "secret" },
      delivery: { from: "noreply@example.com", sendgridKey: "sg-key" },
      sendMail: async (msg) => {
        sent.push({ subject: msg.subject });
      },
    });
    return { result, sent, getAudits };
  }

  it("claims file_document (not finance_pay) when pay.id < file.id", async () => {
    const payId = "aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa";
    const fileId = "bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb";
    const { result, sent, getAudits } = await runWithPair(payId, fileId);
    expect(result).toEqual({ ok: true, emailed: 2 });
    expect(sent.some((m) => m.subject.includes("paid and filed"))).toBe(true);
    expect(getAudits().find((a) => a.id === fileId)?.notified_at).not.toBeNull();
    expect(getAudits().find((a) => a.id === payId)?.notified_at).toBeNull();
  });

  it("claims file_document (not finance_pay) when pay.id > file.id", async () => {
    const payId = "ffffffff-ffff-ffff-ffff-ffffffffffff";
    const fileId = "00000000-0000-0000-0000-000000000000";
    const { result, sent, getAudits } = await runWithPair(payId, fileId);
    expect(result).toEqual({ ok: true, emailed: 2 });
    expect(sent.some((m) => m.subject.includes("paid and filed"))).toBe(true);
    expect(getAudits().find((a) => a.id === fileId)?.notified_at).not.toBeNull();
    expect(getAudits().find((a) => a.id === payId)?.notified_at).toBeNull();
  });
});
