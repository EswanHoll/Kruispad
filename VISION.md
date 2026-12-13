# Kruispad Workflow — Vision

## Why this exists
Kruispad Hazeldean is a church and NPO. It pays suppliers and people through a payment-request approval workflow that currently runs on Rethink Workflow, a paid third-party service that is shutting down. This app replaces it.

## What it is
A small, purpose-built Payment Request Approval Workflow:

1. An initiator submits a payment request, with its attachments.
2. Two approvers, Fred Louw and Anton Prinsloo, approve in parallel.
3. Finance records payment (with Proof of Payment); the request is **auto-filed** in the same step.
4. Admin manages users and cancels pre-Paid requests — Admin does not file.

Approvers and Finance act through **email action links** (signed, single-use tokens) with no login required for those actions. Staff sign in with **email + password**, **magic link**, or **Google sign-in** (domain-restricted); `/forgot-password` recovers access. Admins invite users (auto-provision + set-password email) or approve **self-registration** requests (default role `requestor`; pending sign-in shows onboarding landing only). Every step is written to an **audit trail**.

## Principles
- **Minimal cost.** An NPO should not pay per-seat workflow fees. The app runs on a dedicated Vercel project (`kruispad`) and dedicated Supabase Micro (`Kruispad-DB`, schema `kruispad`), and sends email through the existing SendGrid account. No new Bitwarden project ([ADR-0005](docs/architecture/adr/0005-dedicated-projects.md)).
- **Simple for four people.** The workflow has four users today: Fred, Anton, Frikkie and Elsje, plus an admin. Clarity beats configurability.
- **Audit first.** Who requested, who approved, who paid (and the automatic file), with timestamps, is always recoverable.
- **Least privilege.** Privileged database functions are service-role only. Self-registration creates a pending request only; until admin approval assigns an active role (default `requestor`), the user has zero payment data access. No secrets or real users in git; secrets live in Bitwarden Secrets Manager (GekkoStack).
- **Standalone host.** Production at `https://app.kruispadhazeldean.co.za`. GekkoFlow hub link deferred.

## History migration
Rethink's legacy payment requests are imported so Kruispad keeps one continuous record and an audit report. The basic-field export covers 2,238 requests. The full export (custom fields, history, attachments) has been requested from Rethink's support (Dewey). The import starts only once that data arrives.

## Done means
- All four users plus the admin are invited and can act on a request end to end.
- A real request has gone from submission to payment and filing using only email links and the app.
- Rethink history is imported, or archived and reported, with an audit trail.
- Running cost stays low (Supabase Micro + Vercel usage) with no per-seat SaaS fees.

## Not in scope (v1)
Multi-tenant use, general-purpose workflow building, accounting integration, and payment execution inside the app. Finance still pays through the bank.
