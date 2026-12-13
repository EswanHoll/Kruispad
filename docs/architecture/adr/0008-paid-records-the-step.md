# ADR-0008 — Paid records the step and Proof of Payment, not the payment

**Status:** Accepted · **Date:** 2026-12-11 · **Deciders:** Eswan Holl (owner)
**Linear:** [GST-459](https://linear.app/gekkotech/issue/GST-459/kruispad-payment-request-workflow-app-v1) · [CT-11](https://linear.app/gekkotech/issue/CT-11/kruispad-pay-page-with-required-pop-upload-and-upload-limits)

## Context

Money moves outside the app, through the bank. The app only records that Finance did it. Rethink held proofs of payment and its archive lost them, so evidence matters.

## Decision

1. Paid means Finance recorded the payment. The app never moves, initiates or reconciles money.
2. At least one Proof of Payment (POP) attachment is required before a request can be marked Paid.
3. Paid is one-way. A mistake is corrected with an Admin note in the Audit Trail, not by reversing the state.
4. No bank details are stored. Finance reads them from the invoice.
5. Dashboard totals of Paid amounts are labelled "recorded, not reconciled".
6. Cancelled is a final state before Paid (Requestor while Drafted or Submitted, Admin before Paid).

## Consequences

- (+) Small attack surface, auditable evidence, no accounting integration.
- (−) The total is only as accurate as the people marking Paid. Accounting integration stays out of scope for v1.
