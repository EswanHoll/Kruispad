/** Pure email body builders for Kruispad notify (HTML + plain text). */

export type EmailAttachment = {
  /** Original upload name from `request_attachments.file_name`. */
  fileName?: string | null;
  /** Signed Supabase storage URL; omit when signing failed. */
  signedUrl?: string | null;
};

export type EmailSummaryInput = {
  beneficiary: string;
  amount: number;
  paymentType: string;
  dateRequested: string;
  description: string;
  attachments: EmailAttachment[];
  link: string;
};

export type EmailButton = {
  label: string;
  url: string;
  primary?: boolean;
};

/** Escape text for HTML element / attribute content. */
export function escapeHtml(value: string): string {
  return value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

/**
 * Visible attachment label. Falls back to `Attachment N` (1-based) when the
 * stored file name is missing or blank.
 */
export function attachmentDisplayName(
  fileName: string | null | undefined,
  index: number,
): string {
  const trimmed = typeof fileName === "string" ? fileName.trim() : "";
  if (trimmed) return trimmed;
  return `Attachment ${index + 1}`;
}

/** Plain-text attachment line: `name: url` (URL required in text; cannot hide it). */
export function formatAttachmentPlainLine(
  attachment: EmailAttachment,
  index: number,
): string {
  const name = attachmentDisplayName(attachment.fileName, index);
  const url = attachment.signedUrl?.trim();
  if (!url) return `- ${name}`;
  return `- ${name}: ${url}`;
}

/**
 * HTML attachment item: clickable file name; signed URL only as href.
 * File name is HTML-escaped. No raw URL in visible text.
 */
export function formatAttachmentHtmlItem(
  attachment: EmailAttachment,
  index: number,
): string {
  const name = escapeHtml(attachmentDisplayName(attachment.fileName, index));
  const url = attachment.signedUrl?.trim();
  if (!url) return `<li>${name}</li>`;
  return `<li><a href="${escapeHtml(url)}">${name}</a></li>`;
}

function stripHtmlToPlain(description: string): string {
  return description.replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").trim();
}

export function buildPlainSummary(opts: EmailSummaryInput): string {
  const attachmentLines = opts.attachments.length
    ? opts.attachments.map((a, i) => formatAttachmentPlainLine(a, i))
    : ["- (none)"];
  return [
    `Beneficiary: ${opts.beneficiary}`,
    `Amount: ZAR ${Number(opts.amount).toFixed(2)}`,
    `Type: ${opts.paymentType}`,
    `Date requested: ${opts.dateRequested}`,
    `Description: ${stripHtmlToPlain(opts.description)}`,
    "",
    "Attachments:",
    ...attachmentLines,
    "",
    `View in app: ${opts.link}`,
  ].join("\n");
}

export function buildHtmlSummary(opts: EmailSummaryInput): string {
  const attachmentsHtml = opts.attachments.length
    ? `<ul style="margin:0;padding-left:1.25rem;">${opts.attachments
        .map((a, i) => formatAttachmentHtmlItem(a, i))
        .join("")}</ul>`
    : `<p style="margin:0;">(none)</p>`;

  return `<div style="white-space:normal;background:#fafaf7;padding:12px;border-radius:8px;border:1px solid #e5d3b3;">
  <p style="margin:0 0 6px;"><strong>Beneficiary:</strong> ${escapeHtml(opts.beneficiary)}</p>
  <p style="margin:0 0 6px;"><strong>Amount:</strong> ZAR ${Number(opts.amount).toFixed(2)}</p>
  <p style="margin:0 0 6px;"><strong>Type:</strong> ${escapeHtml(opts.paymentType)}</p>
  <p style="margin:0 0 6px;"><strong>Date requested:</strong> ${escapeHtml(opts.dateRequested)}</p>
  <p style="margin:0 0 6px;"><strong>Description:</strong> ${escapeHtml(stripHtmlToPlain(opts.description))}</p>
  <p style="margin:12px 0 6px;"><strong>Attachments:</strong></p>
  ${attachmentsHtml}
  <p style="margin:12px 0 0;"><a href="${escapeHtml(opts.link)}">View in app</a></p>
</div>`;
}

export function buildHtmlEmail(opts: {
  title: string;
  intro: string;
  summaryHtml: string;
  buttons: EmailButton[];
  /** Already-escaped HTML inserted after the intro (e.g. decline reason). */
  afterIntroHtml?: string;
}): string {
  const buttonHtml = opts.buttons
    .map((b) => {
      const bg = b.primary === false ? "#9b1c1c" : "#1d3557";
      return `<a href="${escapeHtml(b.url)}" style="display:inline-block;margin:0 8px 8px 0;padding:12px 18px;background:${bg};color:#ffffff;text-decoration:none;border-radius:6px;font-weight:700;">${escapeHtml(b.label)}</a>`;
    })
    .join("");
  const afterIntro = opts.afterIntroHtml?.trim() ? `\n  ${opts.afterIntroHtml.trim()}` : "";
  return `<!doctype html><html><body style="font-family:Montserrat,Arial,sans-serif;color:#212121;line-height:1.5;">
  <h1 style="font-family:Baskervville,Georgia,serif;color:#1d3557;">${escapeHtml(opts.title)}</h1>
  <p>${escapeHtml(opts.intro)}</p>${afterIntro}
  ${opts.summaryHtml}
  <p>${buttonHtml}</p>
  <p style="font-size:12px;color:#4f8fad;">Buttons open a secure one-time page. No password required. Links expire and can be used once.</p>
  </body></html>`;
}

/** HTML block for a declined-email reason (caller supplies already-trimmed text). */
export function buildDeclineReasonHtml(reason: string): string {
  return `<p style="margin:0 0 12px;"><strong>Reason:</strong> ${escapeHtml(reason)}</p>`;
}

/**
 * HTML block for who declined (role + display name already resolved by caller).
 * Both parts are HTML-escaped.
 */
export function buildDeclineByHtml(roleLabel: string, displayName: string): string {
  return `<p style="margin:0 0 12px;"><strong>Declined by:</strong> ${escapeHtml(roleLabel)} (${escapeHtml(displayName)})</p>`;
}
