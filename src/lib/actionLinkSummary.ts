import { formatZarIfFinite, joinSummaryParts } from "@/lib/format";
import { PAYMENT_TYPE_LABELS, type PaymentType } from "@/lib/types";

export type ActionLinkRequestSummary = {
  beneficiary_name?: string | null;
  amount?: number | null;
  payment_type?: PaymentType | null;
  date_requested?: string | null;
};

function paymentTypeLabel(
  paymentType: ActionLinkRequestSummary["payment_type"],
): string | null {
  return paymentType ? PAYMENT_TYPE_LABELS[paymentType] : null;
}

/** Dead/terminal links: beneficiary · type · amount (omit missing parts). */
export function terminalRequestSummary(
  request: ActionLinkRequestSummary,
): string | null {
  return joinSummaryParts(
    request.beneficiary_name,
    paymentTypeLabel(request.payment_type),
    formatZarIfFinite(request.amount),
  );
}

/** Usable links: type · amount · date (beneficiary stays in the heading). */
export function usableRequestSummary(
  request: ActionLinkRequestSummary,
): string | null {
  return joinSummaryParts(
    paymentTypeLabel(request.payment_type),
    formatZarIfFinite(request.amount),
    request.date_requested,
  );
}
