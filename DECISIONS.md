# Decisions

Short log of locked product decisions (see also `docs/architecture/adr/`).

- **2026-12-13 — Auto-filing on Paid (CT-19):** Finance marking Paid also sets `filed` in the same transaction; Admin no longer files; Paid is transient and one-way.
- **2026-12-13 — Google OAuth domains (CT-19 / ADR-0005):** Provider `google` only for `@kruispadhazeldean.co.za` and `@gekkotech.co.za` (DB trigger + client guard).
- **2026-12-13 — Sender (CT-19):** `noreply@kruispadhazeldean.co.za` is the SendGrid from-address; missing sender → HTTP 503 `sender_not_configured` (no `gekkoflow.com` fallback).
