/** Upload limits — CT-11 / ADR-0008. Shared by UI, API, and tests. */

export const ALLOWED_UPLOAD_MIME_TYPES = [
  "application/pdf",
  "image/jpeg",
  "image/png",
] as const;

export type AllowedUploadMime = (typeof ALLOWED_UPLOAD_MIME_TYPES)[number];

export type AttachmentKind = "request" | "pop";

/** 10 MiB per file (tightened from 20 MiB). */
export const MAX_UPLOAD_BYTES = 10 * 1024 * 1024;

/** Max invoice/request attachments per payment request. */
export const MAX_REQUEST_ATTACHMENTS = 5;

/** Max Proof of Payment files per payment request (separate from request attachments). */
export const MAX_POP_ATTACHMENTS = 3;

export function isAllowedUploadMime(type: string): type is AllowedUploadMime {
  return (ALLOWED_UPLOAD_MIME_TYPES as readonly string[]).includes(type);
}

export function validateUploadFile(input: {
  contentType: string;
  byteSize: number;
  kind: AttachmentKind;
  existingRequestCount: number;
  existingPopCount: number;
}): { ok: true } | { ok: false; error: string } {
  if (!isAllowedUploadMime(input.contentType)) {
    return { ok: false, error: "Only PDF, JPG, and PNG files are accepted" };
  }
  if (!(input.byteSize > 0)) {
    return { ok: false, error: "File is empty" };
  }
  if (input.byteSize > MAX_UPLOAD_BYTES) {
    return {
      ok: false,
      error: `File exceeds the ${MAX_UPLOAD_BYTES / (1024 * 1024)} MB limit`,
    };
  }
  if (input.kind === "request" && input.existingRequestCount >= MAX_REQUEST_ATTACHMENTS) {
    return {
      ok: false,
      error: `At most ${MAX_REQUEST_ATTACHMENTS} request attachments are allowed`,
    };
  }
  if (input.kind === "pop" && input.existingPopCount >= MAX_POP_ATTACHMENTS) {
    return {
      ok: false,
      error: `At most ${MAX_POP_ATTACHMENTS} Proof of Payment files are allowed`,
    };
  }
  return { ok: true };
}

export function countByKind(
  attachments: { kind?: AttachmentKind | null; attachment_kind?: AttachmentKind | null }[],
): { request: number; pop: number } {
  let request = 0;
  let pop = 0;
  for (const a of attachments) {
    const kind = a.kind ?? a.attachment_kind ?? "request";
    if (kind === "pop") pop += 1;
    else request += 1;
  }
  return { request, pop };
}

/**
 * Validate a multi-file POP selection before any upload starts.
 * Rejects the whole selection when existing + selected would exceed the cap
 * (avoids silently uploading the first N files).
 */
export function validatePopSelection(opts: {
  selectedCount: number;
  existingPopCount: number;
  maxPop?: number;
}): { ok: true } | { ok: false; error: string } {
  const max = opts.maxPop ?? MAX_POP_ATTACHMENTS;
  if (opts.selectedCount <= 0) {
    return { ok: false, error: "Select at least one Proof of Payment file" };
  }
  if (opts.existingPopCount >= max) {
    return {
      ok: false,
      error: `At most ${max} Proof of Payment files are allowed`,
    };
  }
  if (opts.existingPopCount + opts.selectedCount > max) {
    const remaining = Math.max(0, max - opts.existingPopCount);
    return {
      ok: false,
      error:
        remaining === 0
          ? `At most ${max} Proof of Payment files are allowed`
          : `You selected ${opts.selectedCount} files but only ${remaining} more Proof of Payment ${remaining === 1 ? "file is" : "files are"} allowed (max ${max}).`,
    };
  }
  return { ok: true };
}
