export function formatZar(amount: number): string {
  return new Intl.NumberFormat("en-ZA", {
    style: "currency",
    currency: "ZAR",
  }).format(amount);
}

/** Currency only when amount is a finite number; never `RNaN` or coerced zero from null. */
export function formatZarIfFinite(amount: unknown): string | null {
  if (amount === null || amount === undefined || amount === "") return null;
  const n = typeof amount === "number" ? amount : Number(amount);
  if (!Number.isFinite(n)) return null;
  return formatZar(n);
}

/**
 * Join non-empty summary parts with ` · `.
 * Returns null when nothing valid remains (dead/terminal action links).
 */
export function joinSummaryParts(
  ...parts: Array<string | null | undefined>
): string | null {
  const cleaned = parts
    .map((part) => (typeof part === "string" ? part.trim() : ""))
    .filter((part) => part.length > 0);
  return cleaned.length > 0 ? cleaned.join(" · ") : null;
}

export function formatSast(iso: string | null | undefined): string {
  if (!iso) return "Not available";
  return new Intl.DateTimeFormat("en-ZA", {
    timeZone: "Africa/Johannesburg",
    dateStyle: "medium",
    timeStyle: "short",
  }).format(new Date(iso));
}

/** Human file size; tiny non-zero files show as `< 1 KB` (never `(0 KB)`). */
export function formatFileSize(bytes: number): string {
  if (!(bytes > 0)) return "0 KB";
  const kb = bytes / 1024;
  if (kb < 1) return "< 1 KB";
  if (kb < 1024) return `${Math.round(kb)} KB`;
  return `${(kb / 1024).toFixed(1)} MB`;
}
