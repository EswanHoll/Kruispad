/**
 * Shared notify helper — serverless callers must await this before returning.
 * Notification failures are logged and returned; they must not mask a successful
 * workflow transition.
 */

export type NotifyPayload = {
  requestId: string;
  action: string;
};

export type NotifyResult = { ok: true } | { ok: false; error: string };

export async function safeAwaitNotify(
  run: () => Promise<Response>,
  log: (message: string) => void = console.error,
): Promise<NotifyResult> {
  try {
    const res = await run();
    if (!res.ok) {
      const detail = await res.text().catch(() => "");
      const error = `notify_http_${res.status}`;
      log(`notify failed: ${res.status} ${detail}`.trim());
      return { ok: false, error };
    }
    return { ok: true };
  } catch (err: unknown) {
    const error = err instanceof Error ? err.message : "notify_failed";
    log(`notify error: ${error}`);
    return { ok: false, error };
  }
}

export function buildNotifyInit(
  payload: NotifyPayload,
  headers: Record<string, string>,
): RequestInit {
  return {
    method: "POST",
    headers,
    body: JSON.stringify(payload),
  };
}
