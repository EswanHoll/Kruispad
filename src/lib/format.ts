export function formatZar(amount: number): string {
  return new Intl.NumberFormat("en-ZA", {
    style: "currency",
    currency: "ZAR",
  }).format(amount);
}

export function formatSast(iso: string | null | undefined): string {
  if (!iso) return "—";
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
