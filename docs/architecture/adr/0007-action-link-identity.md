# ADR-0007 — Action Link alone is identity for approve, pay and file

**Status:** Accepted · **Date:** 2026-12-11 · **Deciders:** Eswan Holl (owner)
**Linear:** [GST-459](https://linear.app/gekkotech/issue/GST-459/kruispad-payment-request-workflow-app-v1) · [CT-11](https://linear.app/gekkotech/issue/CT-11/kruispad-pay-page-with-required-pop-upload-and-upload-limits)

## Context

Approver 1, Approver 2, Finance and Admin act on a Payment Request from an emailed Action Link. A link is a bearer token, so whoever opens it acts as that role holder. A forwarded email or compromised mailbox would work. Adding a login or one-time code would add friction for four to five people at a small church.

## Decision

1. The Action Link alone is accepted as proof of identity for every role action. No login, no code.
2. Links are single-use and expire. Every action records channel, time, IP and user agent in the Audit Trail.
3. Finance's link opens a page with an upload, because Pay requires Proof of Payment (see [ADR-0008](0008-paid-records-the-step.md)).
4. Every person holds a profile with one Role, created by an Admin invite or by approving a Registration Request. Signed-in people (password, magic link or Google) act under their session. The Action Link is the login-free path. Submitting a request always needs a sign-in.

## Consequences

- (+) No password or code for approvers; fastest path to approval.
- (−) A leaked link is a valid approval until used or expired. Mitigation: single use, short expiry, audit data, one holder per role.
- Revisit if the organisation grows or an auditor requires stronger identity.
