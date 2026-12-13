/**
 * Shared notify helper — serverless callers must await this before returning.
 * Notification failures are logged and returned; they must not mask a successful
 * workflow transition. An 8s timeout prevents a slow mail provider from hanging
 * the function after the DB write already committed.
 */

export type NotifyPayload = {
  requestId: string;
  /** Deprecated — server derives dispatch from latest audit event (CT-19). */
  action?: string;
};

export type NotifyResult = { ok: true } | { ok: false; error: string };

/** Default notify fetch timeout (ms). */
export const NOTIFY_TIMEOUT_MS = 8000;

function isAbortOrTimeout(err: unknown): boolean {
  if (!(err instanceof Error)) return false;
  return (
    err.name === "AbortError" ||
    err.name === "TimeoutError" ||
    /aborted|timeout/i.test(err.message)
  );
}

/**
 * Await a notify fetch with an AbortSignal timeout.
 * `run` receives the timeout signal so the underlying fetch is cancelled.
 */
export async function safeAwaitNotify(
  run: (signal: AbortSignal) => Promise<Response>,
  log: (message: string) => void = console.error,
  timeoutMs: number = NOTIFY_TIMEOUT_MS,
): Promise<NotifyResult> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await run(controller.signal);
    if (!res.ok) {
      const detail = await res.text().catch(() => "");
      const error = `notify_http_${res.status}`;
      log(`notify failed: ${res.status} ${detail}`.trim());
      return { ok: false, error };
    }
    return { ok: true };
  } catch (err: unknown) {
    if (isAbortOrTimeout(err) && controller.signal.aborted) {
      log(`notify error: notify_timeout`);
      return { ok: false, error: "notify_timeout" };
    }
    const error = err instanceof Error ? err.message : "notify_failed";
    log(`notify error: ${error}`);
    return { ok: false, error };
  } finally {
    clearTimeout(timer);
  }
}

export function buildNotifyInit(
  payload: NotifyPayload,
  headers: Record<string, string>,
  signal?: AbortSignal,
): RequestInit {
  return {
    method: "POST",
    headers,
    body: JSON.stringify(payload),
    ...(signal ? { signal } : {}),
  };
}
